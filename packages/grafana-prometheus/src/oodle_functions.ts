import { t } from '@grafana/i18n';

import { functionNames } from './lezer-promql/functionNames.gen';

/**
 * The functions that Oodle's query engine runs on top of PromQL: its extended functions and the
 * functions of VictoriaMetrics' MetricsQL. Keep the names equal to the `condFn` names under
 * "Oodle functions" in lezer-promql/promql.grammar.
 */
export const OODLE_FUNCTION_NAMES = [
  'xrate',
  'xincrease',
  'xdelta',
  'prate',
  'pincrease',
  'pdelta',
  'fill_zeros',
  'increase_pure',
  'tlast_change_over_time',
  'tlast_over_time',
  'label_set',
  'label_match',
  'label_value',
  'count_gt_over_time',
  'count_eq_over_time',
  'histogram_over_time',
  'histogram_share',
  'histogram_quantiles',
] as const;

/** The modifier of MetricsQL that keeps the metric names of a function's result. */
export const KEEP_METRIC_NAMES = 'keep_metric_names';

/** Whether the parser knows the function, as a PromQL function or an Oodle function. */
export function isKnownFunction(name: string): boolean {
  return functionNames.has(name);
}

/** Completion items, with the same fields as the PromQL functions in promql.ts. */
export const getOodleFunctions = () => [
  {
    insertText: 'xrate',
    label: 'xrate',
    detail: 'xrate(v range-vector)',
    documentation: t(
      'grafana-prometheus.oodle-functions.documentation-xrate',
      'Calculates the per-second rate of increase of a counter in the range vector, like `rate`. It also uses the last sample before the range and does not extrapolate, so short ranges and slow counters give exact results.'
    ),
  },
  {
    insertText: 'xincrease',
    label: 'xincrease',
    detail: 'xincrease(v range-vector)',
    documentation: t(
      'grafana-prometheus.oodle-functions.documentation-xincrease',
      'Calculates the increase of a counter in the range vector, like `increase`. It also uses the last sample before the range and does not extrapolate, so the result is the exact increase between samples.'
    ),
  },
  {
    insertText: 'xdelta',
    label: 'xdelta',
    detail: 'xdelta(v range-vector)',
    documentation: t(
      'grafana-prometheus.oodle-functions.documentation-xdelta',
      'Calculates the difference of a gauge in the range vector, like `delta`. It also uses the last sample before the range and does not extrapolate.'
    ),
  },
  {
    insertText: 'prate',
    label: 'prate',
    detail: 'prate(v range-vector)',
    documentation: t(
      'grafana-prometheus.oodle-functions.documentation-prate',
      "Calculates the per-second rate of increase of a counter in the range vector with Prometheus' `rate`, including its extrapolation to the edges of the range."
    ),
  },
  {
    insertText: 'pincrease',
    label: 'pincrease',
    detail: 'pincrease(v range-vector)',
    documentation: t(
      'grafana-prometheus.oodle-functions.documentation-pincrease',
      "Calculates the increase of a counter in the range vector with Prometheus' `increase`, including its extrapolation to the edges of the range."
    ),
  },
  {
    insertText: 'pdelta',
    label: 'pdelta',
    detail: 'pdelta(v range-vector)',
    documentation: t(
      'grafana-prometheus.oodle-functions.documentation-pdelta',
      "Calculates the difference of a gauge in the range vector with Prometheus' `delta`, including its extrapolation to the edges of the range."
    ),
  },
  {
    insertText: 'fill_zeros',
    label: 'fill_zeros',
    detail: 'fill_zeros(v instant-vector)',
    documentation: t(
      'grafana-prometheus.oodle-functions.documentation-fill-zeros',
      'Returns 0 at each step where a series of `v` has no sample, instead of a gap.'
    ),
  },
  {
    insertText: 'increase_pure',
    label: 'increase_pure',
    detail: 'increase_pure(v range-vector)',
    documentation: t(
      'grafana-prometheus.oodle-functions.documentation-increase-pure',
      'Calculates the increase of a counter in the range vector, like `increase` in MetricsQL, but assumes that every counter starts from 0. A new series counts its first value as an increase.'
    ),
  },
  {
    insertText: 'tlast_change_over_time',
    label: 'tlast_change_over_time',
    detail: 'tlast_change_over_time(v range-vector)',
    documentation: t(
      'grafana-prometheus.oodle-functions.documentation-tlast-change-over-time',
      'Returns the time in seconds of the last change of the value of each series in the range vector.'
    ),
  },
  {
    insertText: 'tlast_over_time',
    label: 'tlast_over_time',
    detail: 'tlast_over_time(v range-vector)',
    documentation: t(
      'grafana-prometheus.oodle-functions.documentation-tlast-over-time',
      'Returns the time in seconds of the last sample of each series in the range vector.'
    ),
  },
  {
    insertText: 'label_set',
    label: 'label_set',
    detail: 'label_set(v instant-vector, label1 string, value1 string, ...)',
    documentation: t(
      'grafana-prometheus.oodle-functions.documentation-label-set',
      'Sets the given labels to the given values on each series of `v`. An empty value removes the label.'
    ),
  },
  {
    insertText: 'label_match',
    label: 'label_match',
    detail: 'label_match(v instant-vector, label string, regex string)',
    documentation: t(
      'grafana-prometheus.oodle-functions.documentation-label-match',
      'Keeps the series of `v` whose `label` value matches the regular expression `regex`. The expression must match the whole value.'
    ),
  },
  {
    insertText: 'label_value',
    label: 'label_value',
    detail: 'label_value(v instant-vector, label string)',
    documentation: t(
      'grafana-prometheus.oodle-functions.documentation-label-value',
      'Returns the number in the `label` value of each series of `v` as its value.'
    ),
  },
  {
    insertText: 'count_gt_over_time',
    label: 'count_gt_over_time',
    detail: 'count_gt_over_time(v range-vector, gt scalar)',
    documentation: t(
      'grafana-prometheus.oodle-functions.documentation-count-gt-over-time',
      'Returns the number of samples of each series in the range vector that are greater than `gt`.'
    ),
  },
  {
    insertText: 'count_eq_over_time',
    label: 'count_eq_over_time',
    detail: 'count_eq_over_time(v range-vector, eq scalar)',
    documentation: t(
      'grafana-prometheus.oodle-functions.documentation-count-eq-over-time',
      'Returns the number of samples of each series in the range vector that are equal to `eq`.'
    ),
  },
  {
    insertText: 'histogram_over_time',
    label: 'histogram_over_time',
    detail: 'histogram_over_time(v range-vector)',
    documentation: t(
      'grafana-prometheus.oodle-functions.documentation-histogram-over-time',
      'Counts the samples of each series in the range vector in the buckets of VictoriaMetrics histograms. It returns a series for each bucket, with the bucket in the `vmrange` label.'
    ),
  },
  {
    insertText: 'histogram_share',
    label: 'histogram_share',
    detail: 'histogram_share(le scalar, buckets instant-vector[, bounds_label string])',
    documentation: t(
      'grafana-prometheus.oodle-functions.documentation-histogram-share',
      'Returns the share (from 0 to 1) of the observations of each histogram in `buckets` that are at most `le`. Useful for SLIs, for example the share of requests faster than a threshold.'
    ),
  },
  {
    insertText: 'histogram_quantiles',
    label: 'histogram_quantiles',
    detail: 'histogram_quantiles(b instant-vector, quantile_label string, φ1 scalar[, φ2 scalar, ...])',
    documentation: t(
      'grafana-prometheus.oodle-functions.documentation-histogram-quantiles',
      'Calculates up to ten φ-quantiles (0 ≤ φ ≤ 1) of each histogram in `b` in one query. Each result has its quantile in the label `quantile_label`. It is faster than a `histogram_quantile` query for each quantile, because it reads the histograms once.'
    ),
  },
];

/**
 * Oodle range functions that the query builder shows as range functions. Counter functions get
 * `$__rate_interval` as their default range, like `rate`, and the others `$__interval`.
 */
export const OODLE_COUNTER_RANGE_FUNCTIONS = ['xrate', 'xincrease', 'prate', 'pincrease', 'increase_pure'];
export const OODLE_GAUGE_RANGE_FUNCTIONS = ['xdelta', 'pdelta', 'tlast_change_over_time', 'tlast_over_time'];

/** Oodle functions that take an instant vector and that the query builder shows as functions. */
export const OODLE_VECTOR_FUNCTIONS = ['fill_zeros'];

const builderFunctions = new Set([
  ...OODLE_COUNTER_RANGE_FUNCTIONS,
  ...OODLE_GAUGE_RANGE_FUNCTIONS,
  ...OODLE_VECTOR_FUNCTIONS,
]);
const oodleFunctionNames: ReadonlySet<string> = new Set(OODLE_FUNCTION_NAMES);

/**
 * Whether the query builder cannot show a call of the function: an Oodle function it has no
 * operation for, or a function that is not known at all. The builder would drop such a call when it
 * renders the query again, so the query must stay in the code editor.
 */
export function isFunctionUnsupportedByBuilder(name: string): boolean {
  if (!isKnownFunction(name)) {
    return true;
  }
  return oodleFunctionNames.has(name) && !builderFunctions.has(name);
}
