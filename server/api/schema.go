package api

import (
	"encoding/json/jsontext"
	"errors"
	"fmt"
	"go/token"
	"maps"
	"path"
	"reflect"
	"slices"
	"strconv"
	"strings"

	"github.com/google/jsonschema-go/jsonschema"
)

// A type that implements scalar writes its own schema, because the generated
// one would describe its Go fields and not how it looks on the wire.
type scalar interface {
	JSONSchema() *jsonschema.Schema
}

// Cursor is a monotonic position issued by a watcher. It travels as decimal
// digits so JavaScript clients never lose precision past 2^53.
type Cursor uint64

func (c Cursor) MarshalText() ([]byte, error) {
	return strconv.AppendUint(nil, uint64(c), 10), nil
}

func (c *Cursor) UnmarshalText(text []byte) error {
	value, err := strconv.ParseUint(string(text), 10, 64)
	if err != nil {
		return fmt.Errorf("%q isn't a cursor; it should be decimal digits from an earlier event", text)
	}

	*c = Cursor(value)

	return nil
}

func (Cursor) JSONSchema() *jsonschema.Schema {
	return &jsonschema.Schema{Type: "string", Pattern: "^[0-9]+$"}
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

// The schema says outright that any field is allowed. Left unsaid it means
// the same, but a generated client would type the object as having none.
func (JSONObject) JSONSchema() *jsonschema.Schema {
	return &jsonschema.Schema{Type: "object", AdditionalProperties: &jsonschema.Schema{}}
}

// structCheck validates a decoded Go struct against its JSON Schema without
// allocating a map[string]any tree. Returning false asks the caller to fall
// back to the full jsonschema validator.
type structCheck struct {
	fields []fieldCheck
}

type fieldCheck struct {
	index      []int
	required   bool
	jsonObject bool
	enums      map[string]struct{}
	nested     *structCheck
	elem       *structCheck
	elemEnums  map[string]struct{}
	mapVal     *structCheck
}

var jsonObjectType = reflect.TypeFor[JSONObject]()

func compileCheck(t reflect.Type, s *jsonschema.Schema) *structCheck {
	if s == nil || t.Kind() != reflect.Struct || hasComplexConstraint(s) {
		return nil
	}

	required := make(map[string]bool, len(s.Required))
	for _, r := range s.Required {
		required[r] = true
	}

	var check structCheck

	var walk func(reflect.Type, []int) bool
	walk = func(st reflect.Type, prefix []int) bool {
		for i := range st.NumField() {
			f := st.Field(i)
			if !f.IsExported() {
				continue
			}

			tag := f.Tag.Get("json")
			if tag == "-" {
				continue
			}

			idx := append(slices.Clone(prefix), i)

			if f.Anonymous && f.Type.Kind() == reflect.Struct {
				if !walk(f.Type, idx) {
					return false
				}

				continue
			}

			name, _, _ := strings.Cut(tag, ",")
			if name == "" {
				name = f.Name
			}

			prop := s.Properties[name]
			if prop == nil || hasComplexConstraint(prop) {
				return false
			}

			fc := fieldCheck{index: idx, required: required[name]}
			ft := f.Type
			if ft.Kind() == reflect.Pointer {
				ft = ft.Elem()
			}

			switch {
			case ft == jsonObjectType:
				fc.jsonObject = true
			case len(prop.Enum) > 0:
				enums := make(map[string]struct{}, len(prop.Enum))
				for _, v := range prop.Enum {
					str, ok := stringEnumValue(v)
					if !ok {
						return false
					}

					enums[str] = struct{}{}
				}

				fc.enums = enums
			default:
				switch ft.Kind() {
				case reflect.Struct:
					if len(prop.Properties) > 0 {
						nested := compileCheck(ft, prop)
						if nested == nil {
							return false
						}

						fc.nested = nested
					}
				case reflect.Slice:
					et := ft.Elem()
					if et.Kind() == reflect.Pointer {
						et = et.Elem()
					}

					if prop.Items != nil {
						if hasComplexConstraint(prop.Items) {
							return false
						}

						if len(prop.Items.Enum) > 0 {
							enums := make(map[string]struct{}, len(prop.Items.Enum))
							for _, v := range prop.Items.Enum {
								str, ok := stringEnumValue(v)
								if !ok {
									return false
								}

								enums[str] = struct{}{}
							}

							fc.elemEnums = enums
						} else if et.Kind() == reflect.Struct && len(prop.Items.Properties) > 0 {
							elem := compileCheck(et, prop.Items)
							if elem == nil {
								return false
							}

							fc.elem = elem
						}
					}
				case reflect.Map:
					vt := ft.Elem()
					if vt.Kind() == reflect.Pointer {
						vt = vt.Elem()
					}

					if prop.AdditionalProperties != nil && prop.AdditionalProperties.Not == nil && vt.Kind() == reflect.Struct && len(prop.AdditionalProperties.Properties) > 0 {
						mv := compileCheck(vt, prop.AdditionalProperties)
						if mv == nil {
							return false
						}

						fc.mapVal = mv
					}
				}
			}

			if fc.required || fc.jsonObject || fc.enums != nil || fc.nested != nil || fc.elem != nil || fc.elemEnums != nil || fc.mapVal != nil {
				check.fields = append(check.fields, fc)
			}
		}

		return true
	}

	if !walk(t, nil) {
		return nil
	}

	return &check
}

func stringEnumValue(v any) (string, bool) {
	rv := reflect.ValueOf(v)
	if rv.Kind() != reflect.String {
		return "", false
	}

	return rv.String(), true
}

func hasComplexConstraint(s *jsonschema.Schema) bool {
	return s.Pattern != "" ||
		s.MinLength != nil || s.MaxLength != nil ||
		s.Minimum != nil || s.Maximum != nil ||
		s.ExclusiveMinimum != nil || s.ExclusiveMaximum != nil ||
		s.MultipleOf != nil ||
		s.MinItems != nil || s.MaxItems != nil || s.UniqueItems ||
		s.MinProperties != nil || s.MaxProperties != nil ||
		len(s.OneOf) > 0 || len(s.AnyOf) > 0 || len(s.AllOf) > 0 ||
		s.Not != nil || s.Const != nil
}

func (c *structCheck) ok(v reflect.Value) bool {
	for i := range c.fields {
		f := &c.fields[i]
		fv := v.FieldByIndex(f.index)

		if f.required && fv.IsZero() {
			return false
		}

		if fv.Kind() == reflect.Pointer {
			if fv.IsNil() {
				continue
			}

			fv = fv.Elem()
		}

		if f.jsonObject {
			raw := fv.Bytes()
			if len(raw) > 0 && !isJSONObject(raw) {
				return false
			}

			continue
		}

		if f.enums != nil {
			if fv.Kind() != reflect.String {
				return false
			}

			if s := fv.String(); s != "" || f.required {
				if _, ok := f.enums[s]; !ok {
					return false
				}
			}

			continue
		}

		if f.nested != nil {
			if !f.nested.ok(fv) {
				return false
			}

			continue
		}

		if f.elem != nil {
			for j := range fv.Len() {
				ev := fv.Index(j)
				if ev.Kind() == reflect.Pointer {
					if ev.IsNil() {
						return false
					}

					ev = ev.Elem()
				}

				if !f.elem.ok(ev) {
					return false
				}
			}

			continue
		}

		if f.elemEnums != nil {
			for j := range fv.Len() {
				ev := fv.Index(j)
				if ev.Kind() != reflect.String {
					return false
				}

				if _, ok := f.elemEnums[ev.String()]; !ok {
					return false
				}
			}

			continue
		}

		if f.mapVal != nil {
			iter := fv.MapRange()
			for iter.Next() {
				mv := iter.Value()
				if mv.Kind() == reflect.Pointer {
					if mv.IsNil() {
						return false
					}

					mv = mv.Elem()
				}

				if !f.mapVal.ok(mv) {
					return false
				}
			}
		}
	}

	return true
}

// shape is one type two ways. whole has every type written out where it is
// used, which is what a request is checked against. listed is what the
// manifest prints: a type with a name of its own is a $ref to defs, so a
// client generated from the manifest gets one type per Go type and not one per
// place it is used.
type shape struct {
	whole  *jsonschema.Schema
	listed *jsonschema.Schema
	defs   map[string]*jsonschema.Schema
}

// shapeFor describes T as it travels, letting each type that writes its own
// schema do so.
func shapeFor[T any]() (shape, error) {
	scalars := map[reflect.Type]*jsonschema.Schema{}
	refs := map[reflect.Type]*jsonschema.Schema{}
	names := map[reflect.Type]string{}
	visited := map[reflect.Type]bool{}

	var problems []error

	var visit func(reflect.Type)

	// visitFields reports whether t sends a field of its own. The fields of a
	// struct t embeds are t's own in JSON, so the embedded struct is passed
	// through, and gets no definition from being embedded.
	var visitFields func(reflect.Type) bool

	visitFields = func(t reflect.Type) bool {
		sent := false

		for field := range t.Fields() {
			if !field.IsExported() || field.Tag.Get("json") == "-" {
				continue
			}

			if field.Anonymous && field.Type.Kind() == reflect.Struct {
				sent = visitFields(field.Type) || sent

				continue
			}

			// A nil pointer would travel as null, which the API never
			// sends: an absent value is left out. Refusing the field here
			// means the mistake can't be defined, let alone shipped.
			if field.Type.Kind() == reflect.Pointer && !slices.Contains(strings.Split(field.Tag.Get("json"), ","), "omitzero") {
				problems = append(problems, fmt.Errorf("%s.%s is a pointer without omitzero, so it could be sent as null", t.Name(), field.Name))
			}

			sent = true

			visit(field.Type)
		}

		return sent
	}

	visit = func(t reflect.Type) {
		if visited[t] {
			return
		}

		visited[t] = true

		if t.Kind() == reflect.Pointer {
			visit(t.Elem())

			return
		}

		var name string
		var named bool

		if aliased, ok := reflect.TypeAssert[interface{ SchemaName() string }](reflect.Zero(t)); ok {
			name, named = aliased.SchemaName(), true
		} else if token.IsExported(t.Name()) && !strings.Contains(t.Name(), "[") {
			name, named = path.Base(t.PkgPath())+"."+t.Name(), true
		}

		if s, ok := reflect.TypeAssert[scalar](reflect.Zero(t)); ok {
			scalars[t] = s.JSONSchema()
			refs[t] = scalars[t]

			if named {
				names[t], refs[t] = name, &jsonschema.Schema{Ref: "#/$defs/" + name}
			}

			return
		}

		switch t.Kind() {
		case reflect.Slice, reflect.Array, reflect.Map:
			visit(t.Elem())
		case reflect.Struct:
			// A struct with nothing to send, such as time.Time, travels as
			// something other than its fields, and the generator knows what.
			if visitFields(t) && named {
				names[t], refs[t] = name, &jsonschema.Schema{Ref: "#/$defs/" + name}
			}
		}
	}

	root := reflect.TypeFor[T]()
	visit(root)

	if err := errors.Join(problems...); err != nil {
		return shape{}, err
	}

	whole, err := jsonschema.ForType(root, &jsonschema.ForOptions{TypeSchemas: scalars})
	if err != nil {
		return shape{}, err
	}

	withoutNull(whole)

	// listedAs describes t itself with every other named type as a $ref.
	listedAs := func(t reflect.Type) (*jsonschema.Schema, error) {
		if s, ok := scalars[t]; ok {
			return s, nil
		}

		others := maps.Clone(refs)
		delete(others, t)

		s, failed := jsonschema.ForType(t, &jsonschema.ForOptions{TypeSchemas: others})
		if failed != nil {
			return nil, failed
		}

		withoutNull(s)

		return s, nil
	}

	described := shape{whole: whole, listed: refs[root], defs: make(map[string]*jsonschema.Schema, len(names))}

	if described.listed == nil {
		if described.listed, err = listedAs(root); err != nil {
			return shape{}, err
		}
	}

	for t, name := range names {
		s, failed := listedAs(t)
		if failed != nil {
			return shape{}, failed
		}

		// A definition is shared by the params and the results that use it,
		// and a result must stay open to fields added later. So it is listed
		// open, and it is whole that refuses a param nobody declared.
		allowMoreFields(s)

		described.defs[name] = s
	}

	return described, nil
}

// withoutNull drops "null" from the types the generator gives a pointer or an
// optional field. The API never sends null: an absent value is left out.
func withoutNull(schema *jsonschema.Schema) {
	eachSchema(schema, func(s *jsonschema.Schema) {
		if !slices.Contains(s.Types, "null") {
			return
		}

		s.Types = slices.DeleteFunc(slices.Clone(s.Types), func(name string) bool { return name == "null" })

		switch len(s.Types) {
		case 0:
			s.Types = nil
		case 1:
			s.Type, s.Types = s.Types[0], nil
		}
	})
}

// allowMoreFields drops the rule that an object has no fields but those
// listed. Results and events get it, so a client built against today's
// manifest keeps working when a field is added. Params keep the rule, so a
// param the method doesn't know is refused.
func allowMoreFields(schema *jsonschema.Schema) {
	eachSchema(schema, func(s *jsonschema.Schema) {
		if s.AdditionalProperties != nil && s.AdditionalProperties.Not != nil {
			s.AdditionalProperties = nil
		}
	})
}

func eachSchema(schema *jsonschema.Schema, visit func(*jsonschema.Schema)) {
	if schema == nil {
		return
	}

	visit(schema)

	for _, property := range schema.Properties {
		eachSchema(property, visit)
	}

	eachSchema(schema.Items, visit)
	eachSchema(schema.AdditionalProperties, visit)
}
