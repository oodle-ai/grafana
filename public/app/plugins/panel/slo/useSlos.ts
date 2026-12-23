import { useEffect, useMemo, useState } from 'react';

import { CoreApp, LoadingState, PanelData, TimeRange } from '@grafana/data';
import { createQueryRunner, getDataSourceSrv } from '@grafana/runtime';
import { DataQuery } from '@grafana/schema';

import { Slo, SloQuery, toSlos } from './slos';

/** The data source that has the metrics of the instance. */
function oodleDataSource() {
  const sources = getDataSourceSrv().getList({ type: 'prometheus' });
  return sources.find((ds) => ds.name.toLowerCase() === 'oodle') ?? sources.find((ds) => ds.isDefault) ?? sources[0];
}

export interface SlosResult {
  /** Not set until the first answer. */
  slos?: Slo[];
  error?: string;
}

/** Runs the queries at the end of the time range, and again when it moves. */
export function useSlos(queries: SloQuery[], timeRange: TimeRange, timezone = 'browser'): SlosResult {
  const [data, setData] = useState<PanelData>();
  const [setupError, setSetupError] = useState<string>();
  const runner = useMemo(() => createQueryRunner(), []);

  useEffect(() => {
    const subscription = runner.get().subscribe(setData);
    return () => {
      subscription.unsubscribe();
      runner.destroy();
    };
  }, [runner]);

  const key = JSON.stringify(queries);
  const from = timeRange.from.valueOf();
  const to = timeRange.to.valueOf();
  useEffect(() => {
    if (queries.length === 0) {
      setData(undefined);
      return;
    }
    const source = oodleDataSource();
    if (!source) {
      setSetupError('Oodle data source not found');
      return;
    }
    setSetupError(undefined);
    const datasource = { type: source.type, uid: source.uid };
    runner.run({
      datasource,
      queries: queries.map(({ refId, expr }): DataQuery & { expr: string; instant: boolean; range: boolean } => ({
        refId,
        expr,
        datasource,
        instant: true,
        range: false,
      })),
      timeRange,
      timezone,
      maxDataPoints: 1,
      minInterval: null,
      app: CoreApp.Dashboard,
    });
    // The key and the times say when the queries and the range change. Their
    // objects can be new in each render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [runner, key, from, to, timezone]);

  return useMemo(() => {
    const failed = data?.state === LoadingState.Error;
    const isReady = data && (data.state === LoadingState.Done || data.series.length > 0);
    return {
      slos: isReady && !failed ? toSlos(data.series) : undefined,
      error: setupError ?? (failed ? (data.errors?.[0]?.message ?? 'Could not load the SLOs') : undefined),
    };
  }, [data, setupError]);
}
