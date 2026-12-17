package models

import (
	"github.com/prometheus/prometheus/promql/parser"
)

// oodleFunctions are the functions that Oodle's query engine runs on top of
// PromQL: its extended functions and the functions of VictoriaMetrics'
// MetricsQL. The Prometheus parser rejects a query with a function it does not
// know, so without them adding ad hoc filters or scopes to such a query, or
// reading its selectors for label suggestions, fails. Keep the list equal to
// OODLE_FUNCTION_NAMES in packages/grafana-prometheus/src/oodle_functions.ts.
//
// The parser does not read MetricsQL's keep_metric_names modifier, so a query
// with it still fails in those paths.
var oodleFunctions = []*parser.Function{
	rangeFunction("xrate"),
	rangeFunction("xincrease"),
	rangeFunction("xdelta"),
	rangeFunction("prate"),
	rangeFunction("pincrease"),
	rangeFunction("pdelta"),
	{
		Name:       "fill_zeros",
		ArgTypes:   []parser.ValueType{parser.ValueTypeVector},
		ReturnType: parser.ValueTypeVector,
	},
	rangeFunction("increase_pure"),
	rangeFunction("tlast_change_over_time"),
	rangeFunction("tlast_over_time"),
	{
		// label_set(q, "label1", "value1", ...)
		Name:       "label_set",
		ArgTypes:   []parser.ValueType{parser.ValueTypeVector, parser.ValueTypeString},
		Variadic:   -1,
		ReturnType: parser.ValueTypeVector,
	},
	{
		Name:       "label_match",
		ArgTypes:   []parser.ValueType{parser.ValueTypeVector, parser.ValueTypeString, parser.ValueTypeString},
		ReturnType: parser.ValueTypeVector,
	},
	{
		Name:       "label_value",
		ArgTypes:   []parser.ValueType{parser.ValueTypeVector, parser.ValueTypeString},
		ReturnType: parser.ValueTypeVector,
	},
	{
		Name:       "count_gt_over_time",
		ArgTypes:   []parser.ValueType{parser.ValueTypeMatrix, parser.ValueTypeScalar},
		ReturnType: parser.ValueTypeVector,
	},
	{
		Name:       "count_eq_over_time",
		ArgTypes:   []parser.ValueType{parser.ValueTypeMatrix, parser.ValueTypeScalar},
		ReturnType: parser.ValueTypeVector,
	},
	rangeFunction("histogram_over_time"),
	{
		// histogram_quantiles(buckets, "label", q1, q2, ...), with up to
		// ten quantiles, as in a later Prometheus than this parser's.
		Name:       "histogram_quantiles",
		ArgTypes:   []parser.ValueType{parser.ValueTypeVector, parser.ValueTypeString, parser.ValueTypeScalar, parser.ValueTypeScalar},
		Variadic:   9,
		ReturnType: parser.ValueTypeVector,
	},
	{
		// histogram_share(le, buckets[, "bounds_label"])
		Name:       "histogram_share",
		ArgTypes:   []parser.ValueType{parser.ValueTypeScalar, parser.ValueTypeVector, parser.ValueTypeString},
		Variadic:   1,
		ReturnType: parser.ValueTypeVector,
	},
}

func rangeFunction(name string) *parser.Function {
	return &parser.Function{
		Name:       name,
		ArgTypes:   []parser.ValueType{parser.ValueTypeMatrix},
		ReturnType: parser.ValueTypeVector,
	}
}

func init() {
	for _, f := range oodleFunctions {
		if _, ok := parser.Functions[f.Name]; !ok {
			parser.Functions[f.Name] = f
		}
	}
}
