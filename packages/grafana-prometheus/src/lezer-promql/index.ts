/**
 * The PromQL parser of the Prometheus editor: the grammar of @prometheus-io/lezer-promql with the
 * functions of Oodle's query engine, a catch-all for function names it does not know, and the
 * keep_metric_names modifier. It exports the same names as @prometheus-io/lezer-promql.
 * Refer to promql.grammar for the changes and build.sh to regenerate it.
 */
export { parser } from './parser.gen';
export * from './parser.terms.gen';
