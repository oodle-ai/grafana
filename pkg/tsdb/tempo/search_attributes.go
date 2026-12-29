package tempo

import (
	"encoding/base64"
	"encoding/json"
	"math"
	"strconv"

	"github.com/grafana/grafana-plugin-sdk-go/data"
	v1 "github.com/grafana/tempo/pkg/tempopb/common/v1"
)

// addAttributeColumns adds a column for each attribute, and widens the type of
// a column that already exists when the new value does not fit in it.
//
// A column of a data frame holds one type only, and the frame panics on a value
// of another type. Tempo gives no such promise: two services can send one
// attribute with different types. So the type must come from all the values,
// not from the last one.
func addAttributeColumns(columns map[string]*DataFrameField, attributes []*v1.KeyValue) {
	for _, attribute := range attributes {
		column, ok := columns[attribute.Key]
		if !ok {
			column = &DataFrameField{
				Name:   attribute.Key,
				Type:   data.FieldTypeUnknown,
				Config: data.FieldConfig{DisplayNameFromDS: attribute.Key},
			}
			columns[attribute.Key] = column
		}
		column.Type = widerColumnType(column.Type, columnTypeForValue(attribute.Value))
	}
}

// columnTypeForValue returns the unknown type for an attribute without a value,
// because such an attribute fits in a column of any type.
func columnTypeForValue(value *v1.AnyValue) data.FieldType {
	switch value.GetValue().(type) {
	case nil:
		return data.FieldTypeUnknown
	case *v1.AnyValue_IntValue:
		return data.FieldTypeNullableInt64
	case *v1.AnyValue_DoubleValue:
		return data.FieldTypeNullableFloat64
	case *v1.AnyValue_BoolValue:
		return data.FieldTypeNullableBool
	default:
		// A frame has no column type for bytes, arrays and maps.
		return data.FieldTypeNullableString
	}
}

func widerColumnType(a, b data.FieldType) data.FieldType {
	switch {
	case a == b || b == data.FieldTypeUnknown:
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
	default:
		text, err := json.Marshal(attributeJSON(value))
		if err != nil {
			return ""
		}
		return string(text)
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
