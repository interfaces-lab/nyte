package proto

import (
	"encoding/json"
	"reflect"
	"strings"
	"time"
)

type MethodSchema struct {
	Name        string          `json:"name"`
	Description string          `json:"description,omitempty"`
	Ordered     bool            `json:"ordered,omitempty"`
	Kind        string          `json:"kind,omitempty"`
	Params      json.RawMessage `json:"params,omitempty"`
	Result      json.RawMessage `json:"result,omitempty"`
	Frame       json.RawMessage `json:"frame,omitempty"`
}

type EventSchema struct {
	Name        string          `json:"name"`
	Description string          `json:"description,omitempty"`
	Data        json.RawMessage `json:"data,omitempty"`
}

type CreatorSchema struct {
	Creator       string          `json:"creator"`
	Version       int             `json:"version"`
	Description   string          `json:"description,omitempty"`
	Flavors       []string        `json:"flavors,omitempty"`
	Options       json.RawMessage `json:"options,omitempty"`
	Methods       []MethodSchema  `json:"methods,omitempty"`
	Inputs        []EventSchema   `json:"inputs,omitempty"`
	Events        []EventSchema   `json:"events,omitempty"`
	DataProtocols []string        `json:"data_protocols,omitempty"`
}

func (s CreatorSchema) FindMethod(name string) (MethodSchema, bool) {
	for _, m := range s.Methods {
		if m.Name == name {
			return m, true
		}
	}
	return MethodSchema{}, false
}

func SchemaFor[T any]() json.RawMessage {
	b, err := json.Marshal(schemaFor(reflect.TypeFor[T](), map[reflect.Type]bool{}))
	if err != nil {
		panic(err)
	}
	return b
}

var (
	rawMessageType = reflect.TypeFor[json.RawMessage]()
	timeType       = reflect.TypeFor[time.Time]()
)

func schemaFor(t reflect.Type, visiting map[reflect.Type]bool) map[string]any {
	switch t {
	case rawMessageType:
		return map[string]any{}
	case timeType:
		return map[string]any{"type": "string", "format": "date-time"}
	}
	switch t.Kind() {
	case reflect.Pointer:
		return schemaFor(t.Elem(), visiting)
	case reflect.Bool:
		return map[string]any{"type": "boolean"}
	case reflect.Int, reflect.Int8, reflect.Int16, reflect.Int32, reflect.Int64:
		return map[string]any{"type": "integer"}
	case reflect.Uint, reflect.Uint8, reflect.Uint16, reflect.Uint32, reflect.Uint64:
		return map[string]any{"type": "integer", "minimum": 0}
	case reflect.Float32, reflect.Float64:
		return map[string]any{"type": "number"}
	case reflect.String:
		return map[string]any{"type": "string"}
	case reflect.Slice, reflect.Array:
		if t.Elem().Kind() == reflect.Uint8 {
			return map[string]any{"type": "string", "contentEncoding": "base64"}
		}
		return map[string]any{"type": "array", "items": schemaFor(t.Elem(), visiting)}
	case reflect.Map:
		return map[string]any{"type": "object", "additionalProperties": schemaFor(t.Elem(), visiting)}
	case reflect.Struct:
		return structSchema(t, visiting)
	default:
		return map[string]any{}
	}
}

func structSchema(t reflect.Type, visiting map[reflect.Type]bool) map[string]any {
	if visiting[t] {
		return map[string]any{"description": "recursive " + t.Name()}
	}
	visiting[t] = true
	defer delete(visiting, t)

	properties := map[string]any{}
	required := []string{}
	for field := range t.Fields() {
		if !field.IsExported() {
			continue
		}
		name, options, _ := strings.Cut(field.Tag.Get("json"), ",")
		if name == "-" {
			continue
		}
		if name == "" {
			name = field.Name
		}
		properties[name] = schemaFor(field.Type, visiting)
		if !strings.Contains(options, "omitempty") {
			required = append(required, name)
		}
	}
	schema := map[string]any{"type": "object", "properties": properties, "additionalProperties": false}
	if len(required) > 0 {
		schema["required"] = required
	}
	return schema
}
