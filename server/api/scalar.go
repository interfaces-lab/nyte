package api

import (
	"encoding/json/jsontext"
	"errors"
	"fmt"
	"reflect"
	"strings"

	"github.com/google/jsonschema-go/jsonschema"
)

// A type that implements scalar writes its own schema, because the generated
// one would describe its Go fields and not how it looks on the wire.
type scalar interface {
	JSONSchema() *jsonschema.Schema
}

// JSONObject is a JSON object kept exactly as it was sent, such as a tool
// call's input. The server stores and returns it without reading it, so key
// order and large numbers survive.
type JSONObject jsontext.Value

func (o JSONObject) MarshalJSONTo(enc *jsontext.Encoder) error {
	return enc.WriteValue(jsontext.Value(o))
}

func (o *JSONObject) UnmarshalJSONFrom(dec *jsontext.Decoder) error {
	value, err := dec.ReadValue()
	*o = JSONObject(value.Clone())

	return err
}

func (JSONObject) JSONSchema() *jsonschema.Schema {
	return &jsonschema.Schema{Type: "object"}
}

// openSchemaFor is schemaFor for what the server sends: a result or an event,
// which may gain fields later.
func openSchemaFor[T any]() (*jsonschema.Schema, error) {
	schema, err := schemaFor[T]()
	if err != nil {
		return nil, err
	}

	allowMoreFields(schema)

	return schema, nil
}

// schemaFor generates the schema of T as it travels, letting each type that
// writes its own schema do so.
func schemaFor[T any]() (*jsonschema.Schema, error) {
	schemas := map[reflect.Type]*jsonschema.Schema{}
	visited := map[reflect.Type]bool{}

	var problems []error

	var visit func(reflect.Type)

	visit = func(t reflect.Type) {
		if visited[t] {
			return
		}

		visited[t] = true

		if t.Kind() == reflect.Pointer {
			visit(t.Elem())

			return
		}

		if s, ok := reflect.TypeAssert[scalar](reflect.Zero(t)); ok {
			schemas[t] = s.JSONSchema()

			return
		}

		switch t.Kind() {
		case reflect.Slice, reflect.Array, reflect.Map:
			visit(t.Elem())
		case reflect.Struct:
			for field := range t.Fields() {
				// A nil pointer would travel as null, which the API never
				// sends: an absent value is left out. Refusing the field here
				// means the mistake can't be defined, let alone shipped.
				if field.IsExported() && field.Type.Kind() == reflect.Pointer && !strings.Contains(field.Tag.Get("json"), ",omitzero") {
					problems = append(problems, fmt.Errorf("%s.%s is a pointer without omitzero, so it could be sent as null", t.Name(), field.Name))
				}

				visit(field.Type)
			}
		}
	}

	visit(reflect.TypeFor[T]())

	if err := errors.Join(problems...); err != nil {
		return nil, err
	}

	schema, err := jsonschema.For[T](&jsonschema.ForOptions{TypeSchemas: schemas})
	if err != nil {
		return nil, err
	}

	withoutNull(schema)

	return schema, nil
}
