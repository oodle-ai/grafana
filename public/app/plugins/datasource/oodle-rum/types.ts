import { DataQuery, DataSourceJsonData } from '@grafana/data';

/** How a query returns its values. */
export type RumResultType = 'timeseries' | 'value';

export interface RumGroupBy {
  /** A RUM field, such as `view_url_path_group`. */
  facet: string;
  limit?: number;
  order?: 'desc' | 'asc';
}

export interface RumQuery extends DataQuery {
  /** `query` reads RUM events; `formula` combines the other queries of the panel. */
  kind?: 'query' | 'formula';
  /** A search in the syntax of the RUM page's Code filter, such as `event_type = view AND service = web`. */
  query?: string;
  /** count, unique_count, sum, min, max, avg, p50, p75, p90, p95, p98 or p99. */
  aggregation?: string;
  /** The field that the aggregation reads. A count needs none. */
  metric?: string;
  groupBy?: RumGroupBy[];
  resultType?: RumResultType;
  /** For a formula: an expression over the ref IDs, such as `A / B * 100`. */
  expression?: string;
  /** The name of the value field. */
  alias?: string;
}

export const DEFAULT_QUERY: Partial<RumQuery> = {
  kind: 'query',
  query: 'event_type = view',
  aggregation: 'count',
  resultType: 'timeseries',
};

export type RumOptions = DataSourceJsonData;

/** The answer of api-server's `rum/analytics` route. */
export interface AnalyticsResponse {
  series: Array<{
    group?: Record<string, string>;
    points: Array<{ t: number; v: number | null }>;
  }>;
  notices?: string[];
}
