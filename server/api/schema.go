package api

import (
	"encoding"
	"encoding/json/jsontext"
	"encoding/json/v2"
	"errors"
	"fmt"
	"go/token"
	"log/slog"
	"maps"
	"math/big"
	"path"
	"reflect"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/google/jsonschema-go/jsonschema"
)

type scalar interface {
	JSONSchema() *jsonschema.Schema
}

// Cursor marks a place in a stream of events, written as a decimal string.
type Cursor uint64

// MarshalText writes c in decimal.
func (c Cursor) MarshalText() ([]byte, error) {
	return strconv.AppendUint(nil, uint64(c), 10), nil
}

// UnmarshalText reads c in decimal.
func (c *Cursor) UnmarshalText(text []byte) error {
	value, err := strconv.ParseUint(string(text), 10, 64)
	if err != nil {
		return fmt.Errorf("%q isn't a cursor; it should be decimal digits from an earlier event", text)
	}
	*c = Cursor(value)
	return nil
}

// JSONSchema returns the schema of a Cursor: a string of digits.
func (Cursor) JSONSchema() *jsonschema.Schema {
	return &jsonschema.Schema{Type: "string", Pattern: "^[0-9]+$"}
}

// JSONObject is any JSON object, kept as it was written.
type JSONObject jsontext.Value

// MarshalJSONTo writes o as it is.
func (o JSONObject) MarshalJSONTo(enc *jsontext.Encoder) error {
	return enc.WriteValue(jsontext.Value(o))
}

// UnmarshalJSONFrom keeps a copy of the value read.
func (o *JSONObject) UnmarshalJSONFrom(dec *jsontext.Decoder) error {
	value, err := dec.ReadValue()
	*o = JSONObject(value.Clone())
	return err
}

// JSONSchema returns the schema of a JSONObject: any object.
func (JSONObject) JSONSchema() *jsonschema.Schema {
	return &jsonschema.Schema{Type: "object", AdditionalProperties: &jsonschema.Schema{}}
}

// JSON is any JSON value, kept as it was written.
type JSON jsontext.Value

// MarshalJSONTo writes j as it is.
func (j JSON) MarshalJSONTo(enc *jsontext.Encoder) error {
	return enc.WriteValue(jsontext.Value(j))
}

// UnmarshalJSONFrom keeps a copy of the value read.
func (j *JSON) UnmarshalJSONFrom(dec *jsontext.Decoder) error {
	value, err := dec.ReadValue()
	*j = JSON(value.Clone())
	return err
}

// JSONSchema returns the schema of a JSON: any value.
func (JSON) JSONSchema() *jsonschema.Schema {
	return &jsonschema.Schema{}
}

type typeInfo struct {
	scalars map[reflect.Type]*jsonschema.Schema
	refs    map[reflect.Type]*jsonschema.Schema
	names   map[reflect.Type]string
	err     error
}

var (
	disallowedTagPrefix = regexp.MustCompile(`^[^ \t\n]*=`)
	textMarshalerType   = reflect.TypeFor[encoding.TextMarshaler]()
	stdStringTypes      = map[reflect.Type]bool{
		reflect.TypeFor[time.Time]():  true,
		reflect.TypeFor[slog.Level](): true,
		reflect.TypeFor[big.Int]():    true,
		reflect.TypeFor[big.Rat]():    true,
		reflect.TypeFor[big.Float]():  true,
	}
)

func checkType(root reflect.Type) error { return inspectType(root).err }

func inspectType(root reflect.Type) typeInfo {
	scalars := map[reflect.Type]*jsonschema.Schema{}
	refs := map[reflect.Type]*jsonschema.Schema{}
	names := map[reflect.Type]string{}
	visited := map[reflect.Type]bool{}
	active := map[reflect.Type]bool{}
	var problems []error

	var visit func(reflect.Type)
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
			if field.Type.Kind() == reflect.Pointer && !slices.Contains(strings.Split(field.Tag.Get("json"), ","), "omitzero") {
				problems = append(problems, fmt.Errorf("%s.%s is a pointer without omitzero, so it could be sent as null", t.Name(), field.Name))
			}
			if tag, ok := field.Tag.Lookup("jsonschema"); ok {
				if tag == "" {
					problems = append(problems, fmt.Errorf("empty jsonschema tag on struct field %s.%s", t, field.Name))
				} else if disallowedTagPrefix.MatchString(tag) {
					problems = append(problems, fmt.Errorf("tag must not begin with 'WORD=': %q", tag))
				}
			}
			sent = true
			visit(field.Type)
		}
		return sent
	}

	visit = func(t reflect.Type) {
		if t.Kind() == reflect.Pointer {
			visit(t.Elem())
			return
		}
		if t.Name() != "" {
			if active[t] {
				problems = append(problems, fmt.Errorf("cycle detected for type %v", t))
				return
			}
			if visited[t] {
				return
			}
			active[t] = true
			defer delete(active, t)
		} else if visited[t] {
			return
		}
		visited[t] = true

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
		if stdStringTypes[t] {
			return
		}

		switch t.Kind() {
		case reflect.Bool, reflect.String, reflect.Interface,
			reflect.Int, reflect.Int8, reflect.Int16, reflect.Int32, reflect.Int64,
			reflect.Uint, reflect.Uint8, reflect.Uint16, reflect.Uint32, reflect.Uint64, reflect.Uintptr,
			reflect.Float32, reflect.Float64:
		case reflect.Slice, reflect.Array:
			visit(t.Elem())
		case reflect.Map:
			if t.Key().Kind() != reflect.String && !t.Key().Implements(textMarshalerType) {
				problems = append(problems, fmt.Errorf("unsupported map key type %v", t.Key().Kind()))
				return
			}
			visit(t.Elem())
		case reflect.Struct:
			if visitFields(t) && named {
				names[t], refs[t] = name, &jsonschema.Schema{Ref: "#/$defs/" + name}
			}
		default:
			problems = append(problems, fmt.Errorf("type %v is unsupported by jsonschema", t))
		}
	}

	visit(root)
	return typeInfo{scalars: scalars, refs: refs, names: names, err: errors.Join(problems...)}
}

func buildListed(t reflect.Type, info typeInfo) (*jsonschema.Schema, error) {
	if s, ok := info.scalars[t]; ok {
		return s, nil
	}
	others := maps.Clone(info.refs)
	delete(others, t)
	s, err := jsonschema.ForType(t, &jsonschema.ForOptions{TypeSchemas: others})
	if err != nil {
		return nil, err
	}
	withoutNull(s)
	return s, nil
}

func closedShapeFor(root reflect.Type, defs map[string]*jsonschema.Schema) (*jsonschema.Schema, error) {
	info := inspectType(root)
	if info.err != nil {
		return nil, info.err
	}
	listed := info.refs[root]
	if listed == nil {
		var err error
		if listed, err = buildListed(root, info); err != nil {
			return nil, err
		}
	}
	for t, name := range info.names {
		if defs[name] != nil {
			continue
		}
		s, err := buildListed(t, info)
		if err != nil {
			return nil, err
		}
		allowMoreFields(s)
		defs[name] = s
	}
	return listed, nil
}

func openShapeFor(root reflect.Type, defs map[string]*jsonschema.Schema) (*jsonschema.Schema, error) {
	listed, err := closedShapeFor(root, defs)
	if err != nil {
		return nil, err
	}
	listed = listed.CloneSchemas()
	allowMoreFields(listed)
	return listed, nil
}

// A validator checks JSON against a type's whole schema, resolved the first time it's needed.
type validator struct {
	t    reflect.Type
	open bool

	once    sync.Once
	schema  *jsonschema.Schema
	accepts *jsonschema.Resolved
}

func (v *validator) resolve() (*jsonschema.Schema, *jsonschema.Resolved) {
	v.once.Do(func() {
		info := inspectType(v.t)
		whole, err := jsonschema.ForType(v.t, &jsonschema.ForOptions{TypeSchemas: info.scalars})
		if err == nil {
			// A named scalar's schema may refer to itself by its name, as a tree's does.
			for t, name := range info.names {
				if s, ok := info.scalars[t]; ok {
					if whole.Defs == nil {
						whole.Defs = map[string]*jsonschema.Schema{}
					}
					whole.Defs[name] = s.CloneSchemas()
				}
			}
			withoutNull(whole)
			if v.open {
				allowMoreFields(whole)
			}
			v.accepts, err = whole.Resolve(nil)
		}
		if err != nil {
			panic(fmt.Sprintf("api: %v: %v", v.t, err))
		}
		v.schema = whole
	})
	return v.schema, v.accepts
}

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

func decodeParams(name string, v *validator, raw jsontext.Value, dst any) error {
	params, accepts := v.resolve()

	var instance any
	if err := json.Unmarshal(raw, &instance); err != nil {
		return &Error{Code: CodeBadRequest, Message: fmt.Sprintf("%s: params aren't JSON: %v", name, err)}
	}

	if given, ok := instance.(map[string]any); ok {
		unknown := slices.DeleteFunc(slices.Collect(maps.Keys(given)), func(field string) bool {
			_, known := params.Properties[field]
			return known
		})
		if len(unknown) > 0 {
			slices.Sort(unknown)
			quoted := make([]string, len(unknown))
			for i, field := range unknown {
				quoted[i] = fmt.Sprintf("%q", field)
			}
			takes := "it takes none"
			if len(params.Properties) > 0 {
				takes = "it takes " + strings.Join(slices.Sorted(maps.Keys(params.Properties)), ", ")
			}
			return &Error{Code: CodeBadRequest, Message: fmt.Sprintf("%s takes no param %s; %s", name, strings.Join(quoted, ", "), takes)}
		}
	}

	if err := accepts.Validate(instance); err != nil {
		return &Error{Code: CodeBadRequest, Message: fmt.Sprintf("%s: %v", name, err)}
	}

	if err := json.Unmarshal(raw, dst); err != nil {
		if semantic, ok := errors.AsType[*json.SemanticError](err); ok && semantic.Err != nil {
			return &Error{Code: CodeBadRequest, Message: fmt.Sprintf("%s: %s: %v", name, semantic.JSONPointer, semantic.Err)}
		}
		return &Error{Code: CodeBadRequest, Message: fmt.Sprintf("%s: %v", name, err)}
	}
	return nil
}

func decodeAnswer(what string, v *validator, raw jsontext.Value, dst any) error {
	_, accepts := v.resolve()
	var instance any
	if err := json.Unmarshal(raw, &instance); err != nil {
		return &Error{Code: CodeBadRequest, Message: fmt.Sprintf("%s isn't JSON: %v", what, err)}
	}
	if err := accepts.Validate(instance); err != nil {
		return &Error{Code: CodeBadRequest, Message: fmt.Sprintf("%s doesn't fit its schema: %v", what, err)}
	}
	if err := json.Unmarshal(raw, dst); err != nil {
		return &Error{Code: CodeBadRequest, Message: fmt.Sprintf("%s doesn't fit its schema: %v", what, err)}
	}
	return nil
}
