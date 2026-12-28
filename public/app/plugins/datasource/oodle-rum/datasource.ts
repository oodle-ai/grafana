import { Observable } from 'rxjs';

import {
  DataFrame,
  DataQueryRequest,
  DataQueryResponse,
  DataSourceApi,
  DataSourceInstanceSettings,
  FieldType,
  MutableDataFrame,
  QueryResultMetaNotice,
  ScopedVars,
  TestDataSourceResponse,
} from '@grafana/data';
import { getTemplateSrv } from '@grafana/runtime';

import { applyFormula, parseFormula, Series } from './formula';
import { AnalyticsResponse, DEFAULT_QUERY, RumOptions, RumQuery } from './types';

/**
 * Reads RUM events from api-server's `rum/analytics` route. The search
 * has the syntax of the RUM page's Code filter, so a filter copied from
 * that page works here.
 *
 * It runs in the browser and calls the route as the signed-in user:
 * Grafana is a frame on the Oodle app's origin, so api-server checks the
 * user's own access to the instance. Grafana's server never sends these
 * requests, so alert rules cannot read this data source.
 */
const STEPS_PER_RANGE = 100;

/**
 * The group limit of a query that a grouped formula reads: the most the
 * API returns. Each query has its own top groups, so with the limit of
 * the panel a group can be in the top of one query and not of the other.
 */
const FORMULA_GROUP_LIMIT = 1000;
const DEFAULT_GROUP_LIMIT = 10;

export class RumDatasource extends DataSourceApi<RumQuery, RumOptions> {
  private instance?: Promise<string>;

  constructor(settings: DataSourceInstanceSettings<RumOptions>) {
    super(settings);
  }

  getDefaultQuery(): Partial<RumQuery> {
    return DEFAULT_QUERY;
  }

  filterQuery(query: RumQuery): boolean {
    return query.kind === 'formula' ? Boolean(query.expression) : true;
  }

  /**
   * The instance the Oodle app is signed in to. It is never a setting:
   * a data source must not name an instance for its viewers.
   */
  private instanceId(): Promise<string> {
    if (!this.instance) {
      this.instance = fetch('/api/org', { credentials: 'same-origin' })
        .then((r) => {
          if (!r.ok) {
            throw new Error(`Could not find the Oodle instance (HTTP ${r.status})`);
          }
          return r.json();
        })
        .then((org: { instances?: Array<{ id?: string }> }) => {
          const id = org.instances?.find((i) => i.id)?.id;
          if (!id) {
            throw new Error('Could not find the Oodle instance');
          }
          return id;
        });
      this.instance.catch(() => (this.instance = undefined));
    }
    return this.instance;
  }

  private async analytics(body: object, signal?: AbortSignal): Promise<AnalyticsResponse> {
    const instance = await this.instanceId();
    // Plain fetch, not Grafana's backend service: a 401 from api-server
    // must not sign the user out of Grafana.
    const resp = await fetch(`/v1/api/instance/${encodeURIComponent(instance)}/rum/analytics`, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal,
    });
    const text = await resp.text();
    if (!resp.ok) {
      throw new Error(errorText(text) || `RUM query failed (HTTP ${resp.status})`);
    }
    return JSON.parse(text);
  }

  /**
   * The query with the dashboard variables in it, each value quoted as
   * the search needs. A variable with many values becomes `"a", "b"`,
   * for a clause such as `service in ($service)`.
   */
  private interpolate(text: string | undefined, scopedVars: ScopedVars): string {
    return getTemplateSrv().replace(text ?? '', scopedVars, (value: string | string[]) =>
      Array.isArray(value) ? (value.length ? value.map(quoteValue).join(', ') : '""') : quoteValue(value)
    );
  }

  /** Explore and alert rules made from a panel get the values of the dashboard variables. */
  interpolateVariablesInQueries(queries: RumQuery[], scopedVars: ScopedVars): RumQuery[] {
    return queries.map((q) => ({
      ...q,
      query: this.interpolate(q.query, scopedVars),
      metric: q.metric && this.interpolate(q.metric, scopedVars),
      groupBy: q.groupBy?.map((g) => ({ ...g, facet: this.interpolate(g.facet, scopedVars) })),
    }));
  }

  /** A new request of the panel cancels the reads of the old one. */
  query(request: DataQueryRequest<RumQuery>): Observable<DataQueryResponse> {
    return new Observable((subscriber) => {
      const abort = new AbortController();
      this.run(request, abort.signal).then(
        (response) => {
          subscriber.next(response);
          subscriber.complete();
        },
        (err) => {
          if (!abort.signal.aborted) {
            subscriber.error(err);
          }
        }
      );
      return () => abort.abort();
    });
  }

  private async run(request: DataQueryRequest<RumQuery>, signal: AbortSignal): Promise<DataQueryResponse> {
    const from = request.range.from.valueOf();
    const to = request.range.to.valueOf();
    const queries = request.targets.filter((t) => t.kind !== 'formula');
    const formulas = request.targets.filter((t) => t.kind === 'formula' && t.expression);

    // Grafana asks for about one point for each pixel. Events per second
    // are few, so such a step draws thin spikes: a range is drawn in about
    // 100 buckets. A panel's min interval can still make it larger.
    const step = Math.max(request.intervalMs, Math.ceil((to - from) / STEPS_PER_RANGE), 1000);

    // The queries that a formula reads with groups: see FORMULA_GROUP_LIMIT.
    const formulaRefs = new Set(formulas.flatMap((f) => parseFormula(f.expression!).refs));
    const widened = (q: RumQuery) => formulaRefs.has(q.refId) && (q.groupBy ?? []).filter((g) => g.facet).length === 1;

    const results = await Promise.all(
      queries.map(async (q) => {
        const resultType = q.resultType ?? 'timeseries';
        const resp = await this.analytics(
          {
            start_time_ms: from,
            end_time_ms: to,
            step_ms: resultType === 'timeseries' ? step : 0,
            query: this.interpolate(q.query, request.scopedVars),
            compute: {
              aggregation: q.aggregation || 'count',
              metric: this.interpolate(q.metric, request.scopedVars) || undefined,
            },
            group_by: (q.groupBy ?? [])
              .filter((g) => g.facet)
              .map((g) => ({
                facet: this.interpolate(g.facet, request.scopedVars),
                limit: widened(q) ? FORMULA_GROUP_LIMIT : g.limit,
                order: g.order,
              })),
          },
          signal
        );
        // The labels in the order of the group-by facets: the API sorts them.
        const facets = (q.groupBy ?? [])
          .filter((g) => g.facet)
          .map((g) => this.interpolate(g.facet, request.scopedVars));
        const series: Series[] = resp.series.map((s) => {
          const group = s.group ?? {};
          const names = [...facets.filter((f) => f in group), ...Object.keys(group).filter((f) => !facets.includes(f))];
          return {
            labels: Object.fromEntries(names.map((f) => [f, group[f]])),
            points: new Map(s.points.map((p) => [p.t, p.v])),
          };
        });
        return { q, series, notices: resp.notices ?? [] };
      })
    );

    const byRef: Record<string, Series[]> = {};
    const noticesByRef: Record<string, string[]> = {};
    const data: DataFrame[] = [];
    const zeroRefs = new Set<string>();
    for (const { q, series, notices } of results) {
      byRef[q.refId] = series;
      noticesByRef[q.refId] = notices;
      // A count or a unique count of a group with no events is 0, but only
      // when the answer has every group: else the group can be past the limit.
      const counted = ['count', 'unique_count'].includes(q.aggregation || 'count');
      const groups = (q.groupBy ?? []).filter((g) => g.facet).length;
      if (counted && (groups === 0 || (widened(q) && series.length < FORMULA_GROUP_LIMIT))) {
        zeroRefs.add(q.refId);
      }
      // A widened query still shows only its own top groups.
      const own = widened(q) ? series.slice(0, q.groupBy!.find((g) => g.facet)!.limit || DEFAULT_GROUP_LIMIT) : series;
      data.push(...toFrames(q, own, q.resultType ?? 'timeseries', notices));
    }
    for (const f of formulas) {
      const formula = parseFormula(f.expression!);
      const types = new Set(formula.refs.map((r) => queries.find((q) => q.refId === r)?.resultType ?? 'timeseries'));
      if (types.size > 1) {
        throw new Error(`The queries of the formula ${formula.refs.join(', ')} must give the same result type`);
      }
      // Grafana hides the frames of the queries a formula reads, and their notices with them.
      const notices = [...new Set(formula.refs.flatMap((r) => noticesByRef[r] ?? []))];
      // The formula shows the top groups of its own values, as many as the
      // first grouped query it reads asks for.
      const first = queries.find((q) => formula.refs.includes(q.refId) && (q.groupBy ?? []).some((g) => g.facet));
      const limit = first?.groupBy?.find((g) => g.facet)?.limit || DEFAULT_GROUP_LIMIT;
      const out = topSeries(applyFormula(formula, byRef, zeroRefs), first ? limit : Infinity);
      data.push(...toFrames(f, out, [...types][0], notices));
    }
    return { data };
  }

  async testDatasource(): Promise<TestDataSourceResponse> {
    const now = Date.now();
    try {
      const resp = await this.analytics({
        start_time_ms: now - 24 * 3600 * 1000,
        end_time_ms: now,
        query: '',
        compute: { aggregation: 'count' },
      });
      const count = resp.series[0]?.points[0]?.v ?? 0;
      return { status: 'success', message: `Found ${count} RUM events in the last 24 hours` };
    } catch (err) {
      return { status: 'error', message: errorMessage(err) };
    }
  }
}

/** The series with the largest totals, largest first. */
function topSeries(series: Series[], limit: number): Series[] {
  if (series.length <= limit) {
    return series;
  }
  const total = (s: Series) => [...s.points.values()].reduce<number>((sum, v) => sum + (v ?? 0), 0);
  return [...series].sort((a, b) => total(b) - total(a)).slice(0, limit);
}

/**
 * A value as the search writes it: a bare word, or quoted when the
 * parser would read part of it as syntax. The empty value is `""`.
 */
export function quoteValue(v: string): string {
  return /^[^\s"'(),=!<>~\\]+$/.test(v) && !/^(and|or|in|not)$/i.test(v) ? v : `"${v.replace(/(["\\])/g, '\\$1')}"`;
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/** The message of an api-server error body (`{"errors":[{"message":..}]}`), or the body as text. */
function errorText(body: string): string {
  try {
    const parsed = JSON.parse(body);
    return parsed?.errors?.[0]?.message ?? parsed?.message ?? body;
  } catch {
    return body.trim();
  }
}

/** The name of a series: its group values, or the query's alias. */
function seriesName(q: RumQuery, labels: Record<string, string>): string {
  const values = Object.values(labels);
  if (values.length > 0) {
    // The alias tells apart the same group of two queries.
    return q.alias ? `${q.alias}: ${values.join(', ')}` : values.join(', ');
  }
  return q.alias || q.refId;
}

/**
 * A time series query gives one frame for each group. A value query gives
 * one table: a text column for each group-by facet and a number column,
 * which the stat, bar gauge, pie chart and table panels show as they are.
 */
export function toFrames(q: RumQuery, series: Series[], resultType: string, notices: string[]): DataFrame[] {
  const meta = notices.length
    ? { notices: notices.map((text): QueryResultMetaNotice => ({ severity: 'info', text })) }
    : undefined;
  if (series.length === 0) {
    // An empty frame keeps the notices: they tell why the panel is empty.
    return meta ? [new MutableDataFrame({ refId: q.refId, meta, fields: [] })] : [];
  }
  if (resultType === 'value') {
    const facets = Object.keys(series[0]?.labels ?? {});
    const frame = new MutableDataFrame({
      refId: q.refId,
      meta,
      fields: [
        ...facets.map((name) => ({ name, type: FieldType.string, values: series.map((s) => s.labels[name]) })),
        {
          name: q.alias || q.refId,
          type: FieldType.number,
          values: series.map((s) => [...s.points.values()][0] ?? null),
        },
      ],
    });
    return [frame];
  }
  return series.map((s, i) => {
    const times = [...s.points.keys()];
    return new MutableDataFrame({
      refId: q.refId,
      name: seriesName(q, s.labels),
      meta: i === 0 ? meta : undefined,
      fields: [
        { name: 'Time', type: FieldType.time, values: times },
        {
          name: q.alias || 'Value',
          type: FieldType.number,
          labels: s.labels,
          config: { displayNameFromDS: seriesName(q, s.labels) },
          values: times.map((t) => s.points.get(t) ?? null),
        },
      ],
    });
  });
}
