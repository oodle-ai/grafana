package tempo

import (
	"encoding/json"
	"math"
	"testing"

	"github.com/grafana/grafana-plugin-sdk-go/backend"
	"github.com/grafana/grafana-plugin-sdk-go/data"
	"github.com/grafana/tempo/pkg/tempopb"
	v1 "github.com/grafana/tempo/pkg/tempopb/common/v1"
	"github.com/stretchr/testify/require"
)

func stringValue(s string) *v1.AnyValue {
	return &v1.AnyValue{Value: &v1.AnyValue_StringValue{StringValue: s}}
}

func intValue(i int64) *v1.AnyValue {
	return &v1.AnyValue{Value: &v1.AnyValue_IntValue{IntValue: i}}
}

// Spans of one search result do not all have the same attributes, and two
// services can send one attribute with different types.
func TestSearchResponseWithUnevenAttributes(t *testing.T) {
	kv := func(k string, v *v1.AnyValue) []*v1.KeyValue { return []*v1.KeyValue{{Key: k, Value: v}} }
	bytesValue := &v1.AnyValue{Value: &v1.AnyValue_BytesValue{BytesValue: []byte("raw")}}

	double := func(f float64) *v1.AnyValue { return &v1.AnyValue{Value: &v1.AnyValue_DoubleValue{DoubleValue: f}} }
	boolean := &v1.AnyValue{Value: &v1.AnyValue_BoolValue{BoolValue: true}}
	list := func(v ...*v1.AnyValue) *v1.AnyValue {
		return &v1.AnyValue{Value: &v1.AnyValue_ArrayValue{ArrayValue: &v1.ArrayValue{Values: v}}}
	}

	object := &v1.AnyValue{Value: &v1.AnyValue_KvlistValue{KvlistValue: &v1.KeyValueList{
		Values: kv("items", list(bytesValue, intValue(2))),
	}}}

	tests := []struct {
		name                  string
		shared, first, second []*v1.KeyValue
		want                  [2]any
	}{
		{"string missing on one span", nil, kv("k", stringValue("GET")), nil, [2]any{"GET", nil}},
		{"int missing on one span", nil, nil, kv("k", intValue(200)), [2]any{nil, int64(200)}},
		{"overridden on both spans", kv("k", stringValue("unknown")), kv("k", intValue(200)), kv("k", intValue(404)), [2]any{int64(200), int64(404)}},
		{"inherited on one span", kv("k", stringValue("unknown")), kv("k", intValue(200)), nil, [2]any{"200", "unknown"}},
		{"same type", nil, kv("k", intValue(200)), kv("k", intValue(404)), [2]any{int64(200), int64(404)}},
		{"int then string", nil, kv("k", intValue(200)), kv("k", stringValue("OK")), [2]any{"200", "OK"}},
		{"string then int", nil, kv("k", stringValue("OK")), kv("k", intValue(200)), [2]any{"OK", "200"}},
		{"int then double", nil, kv("k", intValue(2)), kv("k", double(1.5)), [2]any{2.0, 1.5}},
		{"exact large int then double", nil, kv("k", intValue(1<<54)), kv("k", double(1.5)), [2]any{float64(1 << 54), 1.5}},
		{"large int then double", nil, kv("k", intValue(1<<53+1)), kv("k", double(1.5)), [2]any{"9007199254740993", "1.5"}},
		{"double then large int", nil, kv("k", double(1.5)), kv("k", intValue(math.MaxInt64)), [2]any{"1.5", "9223372036854775807"}},
		{"large int only", nil, kv("k", intValue(1<<53+1)), nil, [2]any{int64(1<<53 + 1), nil}},
		{"bool then double", nil, kv("k", boolean), kv("k", double(1.5)), [2]any{"true", "1.5"}},
		{"array with NaN", nil, kv("k", list(double(1.5), double(math.NaN()))), nil, [2]any{`[1.5,"NaN"]`, nil}},
		{"array", nil, kv("k", list(stringValue("a"), intValue(2))), nil, [2]any{`["a",2]`, nil}},
		{"nested map", nil, kv("k", object), nil, [2]any{`{"items":["cmF3",2]}`, nil}},
		{"bytes", nil, kv("k", bytesValue), nil, [2]any{"cmF3", nil}},
		{"all null", nil, kv("k", nil), kv("k", &v1.AnyValue{}), [2]any{nil, nil}},
		{"no value", nil, kv("k", nil), kv("k", intValue(1)), [2]any{nil, int64(1)}},
	}

	pCtx := backend.PluginContext{DataSourceInstanceSettings: &backend.DataSourceInstanceSettings{UID: "u", Name: "n"}}
	values := func(t *testing.T, frame *data.Frame) [2]any {
		t.Helper()
		field, _ := frame.FieldByName("k")
		require.NotNil(t, field)
		require.Equal(t, 2, field.Len())
		var got [2]any
		for i := range got {
			if v, ok := field.ConcreteAt(i); ok {
				got[i] = v
			}
		}
		return got
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			set := &tempopb.SpanSet{Attributes: tt.shared, Spans: []*tempopb.Span{
				{SpanID: "s1", Attributes: tt.first},
				{SpanID: "s2", Attributes: tt.second},
			}}
			trace := &tempopb.TraceSearchMetadata{TraceID: "t1", SpanSets: []*tempopb.SpanSet{set}}
			resp := &tempopb.SearchResponse{Traces: []*tempopb.TraceSearchMetadata{trace}}

			t.Run("traces table", func(t *testing.T) {
				frames, err := transformTraceSearchResponse(pCtx, resp)
				require.NoError(t, err)
				var nested []*data.Frame
				require.NoError(t, json.Unmarshal(frames[0].Fields[5].At(0).(json.RawMessage), &nested))
				require.Len(t, nested, 1)
				require.Equal(t, tt.want, values(t, nested[0]))
			})
			t.Run("spans table", func(t *testing.T) {
				frames, err := transformSpanSearchResponse(pCtx, resp)
				require.NoError(t, err)
				require.Equal(t, tt.want, values(t, frames[0]))
			})
		})
	}
}
