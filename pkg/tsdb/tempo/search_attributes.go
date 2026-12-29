package tempo

import (
	"encoding/base64"
	"encoding/json"
	"math"
	"strconv"

	"github.com/grafana/grafana-plugin-sdk-go/data"
	"github.com/grafana/tempo/pkg/tempopb"
	v1 "github.com/grafana/tempo/pkg/tempopb/common/v1"
)

type spanTableSchema struct {
	columns map[string]*DataFrameField
	hasName bool
}

// Span attributes override span-set attributes. Use the same values when
// inferring column types and when filling the rows.
func collectSpanAttributes(dst map[string]*v1.AnyValue, set *tempopb.SpanSet, span *tempopb.Span) {
	clear(dst)
	for _, attr := range set.Attributes {
		dst[attr.Key] = attr.Value
	}
	for _, attr := range span.Attributes {
		dst[attr.Key] = attr.Value
	}
}

func (s *spanTableSchema) addSpanSet(set *tempopb.SpanSet) {
	attributes := make(map[string]*v1.AnyValue)
	for _, span := range set.Spans {
		s.hasName = s.hasName || span.Name != ""
		collectSpanAttributes(attributes, set, span)
		for key, value := range attributes {
			column := s.columns[key]
			if column == nil {
				column = &DataFrameField{
					Name:   key,
					Type:   data.FieldTypeUnknown,
					Config: data.FieldConfig{DisplayNameFromDS: key},
				}
				s.columns[key] = column
			}
			column.widen(value)
		}
	}
}

// A data frame requires one type per column, even when services report
// different types for the same attribute.
func (column *DataFrameField) widen(value *v1.AnyValue) {
	var fieldType data.FieldType
	switch v := value.GetValue().(type) {
	case nil:
		return
	case *v1.AnyValue_IntValue:
		fieldType = data.FieldTypeNullableInt64
		// A float64 may round up to 2^63, outside the int64 range.
		f := float64(v.IntValue)
		if f >= 1<<63 || int64(f) != v.IntValue {
			column.hasInexactInt = true
		}
	case *v1.AnyValue_DoubleValue:
		fieldType = data.FieldTypeNullableFloat64
	case *v1.AnyValue_BoolValue:
		fieldType = data.FieldTypeNullableBool
	default:
		// A frame has no column type for bytes, arrays and maps.
		fieldType = data.FieldTypeNullableString
	}

	column.Type = widerColumnType(column.Type, fieldType)
	// Keep integer-only columns as int64. For mixed numbers, use text if
	// converting any integer to float64 would change its value.
	if column.Type == data.FieldTypeNullableFloat64 && column.hasInexactInt {
		column.Type = data.FieldTypeNullableString
	}
}

func widerColumnType(a, b data.FieldType) data.FieldType {
	switch {
	case a == b:
		return a
	case a == data.FieldTypeUnknown:
		return b
	case a.Numeric() && b.Numeric():
		return data.FieldTypeNullableFloat64
	default:
		return data.FieldTypeNullableString
	}
}

// newAttributeField returns an empty field for a column.
func newAttributeField(column *DataFrameField) *data.Field {
	fieldType := column.Type
	if fieldType == data.FieldTypeUnknown {
		fieldType = data.FieldTypeNullableString
	}
	field := data.NewFieldFromFieldType(fieldType, 0).SetConfig(&column.Config)
	field.Name = column.Name
	return field
}

// appendAttribute adds a value in the type of the column. A span without the
// attribute gets an empty cell.
func appendAttribute(field *data.Field, value *v1.AnyValue) {
	if value.GetValue() == nil {
		field.Append(nil)
		return
	}

	switch field.Type() {
	case data.FieldTypeNullableInt64:
		v := value.GetIntValue()
		field.Append(&v)
	case data.FieldTypeNullableFloat64:
		v := value.GetDoubleValue()
		if i, ok := value.GetValue().(*v1.AnyValue_IntValue); ok {
			v = float64(i.IntValue)
		}
		field.Append(&v)
	case data.FieldTypeNullableBool:
		v := value.GetBoolValue()
		field.Append(&v)
	default:
		v := attributeText(value)
		field.Append(&v)
	}
}

func attributeText(value *v1.AnyValue) string {
	switch v := value.GetValue().(type) {
	case *v1.AnyValue_StringValue:
		return v.StringValue
	case *v1.AnyValue_IntValue:
		return strconv.FormatInt(v.IntValue, 10)
	case *v1.AnyValue_DoubleValue:
		return strconv.FormatFloat(v.DoubleValue, 'g', -1, 64)
	case *v1.AnyValue_BoolValue:
		return strconv.FormatBool(v.BoolValue)
	case *v1.AnyValue_BytesValue:
		return base64.StdEncoding.EncodeToString(v.BytesValue)
	case *v1.AnyValue_ArrayValue, *v1.AnyValue_KvlistValue:
		text, err := json.Marshal(attributeJSON(value))
		if err != nil {
			return ""
		}
		return string(text)
	default:
		return ""
	}
}

func attributeJSON(value *v1.AnyValue) interface{} {
	switch v := value.GetValue().(type) {
	case nil:
		return nil
	case *v1.AnyValue_IntValue:
		return v.IntValue
	case *v1.AnyValue_DoubleValue:
		// JSON has no NaN and no infinity, and the marshal of them fails.
		if math.IsNaN(v.DoubleValue) || math.IsInf(v.DoubleValue, 0) {
			return attributeText(value)
		}
		return v.DoubleValue
	case *v1.AnyValue_BoolValue:
		return v.BoolValue
	case *v1.AnyValue_ArrayValue:
		items := make([]interface{}, 0, len(v.ArrayValue.GetValues()))
		for _, item := range v.ArrayValue.GetValues() {
			items = append(items, attributeJSON(item))
		}
		return items
	case *v1.AnyValue_KvlistValue:
		items := make(map[string]interface{}, len(v.KvlistValue.GetValues()))
		for _, item := range v.KvlistValue.GetValues() {
			items[item.Key] = attributeJSON(item.Value)
		}
		return items
	default:
		return attributeText(value)
	}
}
