package api

import (
	"bytes"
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
	return &jsonschema.Schema{Type: "object", AdditionalProperties: &jsonschema.Schema{}}
}

type JSON jsontext.Value

func (j JSON) MarshalJSONTo(enc *jsontext.Encoder) error {
	return enc.WriteValue(jsontext.Value(j))
}

func (j *JSON) UnmarshalJSONFrom(dec *jsontext.Decoder) error {
	value, err := dec.ReadValue()
	*j = JSON(value.Clone())
	return err
}

func (JSON) JSONSchema() *jsonschema.Schema {
	return &jsonschema.Schema{}
}

type shape struct {
	listed *jsonschema.Schema
	defs   map[string]*jsonschema.Schema
}

type typeInfo struct {
	scalars map[reflect.Type]*jsonschema.Schema
	refs    map[reflect.Type]*jsonschema.Schema
	names   map[reflect.Type]string
	err     error
}

type typeEntry struct {
	infoOnce sync.Once
	info     typeInfo

	closedOnce  sync.Once
	closedShape shape
	closedErr   error

	openOnce  sync.Once
	openShape shape
	openErr   error

	wholeClosedOnce sync.Once
	wholeClosed     *jsonschema.Schema
	resolvedClosed  *jsonschema.Resolved
	wholeClosedErr  error

	wholeOpenOnce sync.Once
	resolvedOpen  *jsonschema.Resolved
	wholeOpenErr  error

	checkOnce sync.Once
	checker   *valueCheck
}

var (
	typeCache sync.Map // reflect.Type -> *typeEntry
	defCache  sync.Map // reflect.Type -> *jsonschema.Schema

	nullToken           = []byte("null")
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

func entryFor(t reflect.Type) *typeEntry {
	if cached, ok := typeCache.Load(t); ok {
		return cached.(*typeEntry)
	}
	actual, _ := typeCache.LoadOrStore(t, &typeEntry{})
	return actual.(*typeEntry)
}

func infoFor(root reflect.Type) typeInfo {
	e := entryFor(root)
	e.infoOnce.Do(func() { e.info = inspectType(root) })
	return e.info
}

func checkType(root reflect.Type) error { return infoFor(root).err }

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

func closedShapeFor(root reflect.Type) (shape, error) {
	e := entryFor(root)
	e.closedOnce.Do(func() {
		info := infoFor(root)
		if info.err != nil {
			e.closedErr = info.err
			return
		}
		listed := info.refs[root]
		if listed == nil {
			var err error
			if listed, err = buildListed(root, info); err != nil {
				e.closedErr = err
				return
			}
		}
		defs := make(map[string]*jsonschema.Schema, len(info.names))
		for t, name := range info.names {
			if cached, ok := defCache.Load(t); ok {
				defs[name] = cached.(*jsonschema.Schema)
				continue
			}
			s, err := buildListed(t, info)
			if err != nil {
				e.closedErr = err
				return
			}
			allowMoreFields(s)
			actual, _ := defCache.LoadOrStore(t, s)
			defs[name] = actual.(*jsonschema.Schema)
		}
		e.closedShape = shape{listed: listed, defs: defs}
	})
	return e.closedShape, e.closedErr
}

func openShapeFor(root reflect.Type) (shape, error) {
	e := entryFor(root)
	e.openOnce.Do(func() {
		base, err := closedShapeFor(root)
		if err != nil {
			e.openErr = err
			return
		}
		listed := base.listed.CloneSchemas()
		allowMoreFields(listed)
		e.openShape = shape{listed: listed, defs: base.defs}
	})
	return e.openShape, e.openErr
}

func resolvedClosedFor(root reflect.Type) (*jsonschema.Schema, *jsonschema.Resolved, error) {
	e := entryFor(root)
	e.wholeClosedOnce.Do(func() {
		whole, err := jsonschema.ForType(root, &jsonschema.ForOptions{TypeSchemas: infoFor(root).scalars})
		if err != nil {
			e.wholeClosedErr = err
			return
		}
		withoutNull(whole)
		e.wholeClosed = whole
		e.resolvedClosed, e.wholeClosedErr = whole.Resolve(nil)
	})
	return e.wholeClosed, e.resolvedClosed, e.wholeClosedErr
}

func resolvedOpenFor(root reflect.Type) (*jsonschema.Resolved, error) {
	e := entryFor(root)
	e.wholeOpenOnce.Do(func() {
		whole, err := jsonschema.ForType(root, &jsonschema.ForOptions{TypeSchemas: infoFor(root).scalars})
		if err != nil {
			e.wholeOpenErr = err
			return
		}
		withoutNull(whole)
		allowMoreFields(whole)
		e.resolvedOpen, e.wholeOpenErr = whole.Resolve(nil)
	})
	return e.resolvedOpen, e.wholeOpenErr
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

type checkKind uint8

const (
	checkFallback checkKind = iota
	checkNone
	checkJSONObject
	checkString
	checkPointer
	checkSlice
	checkMap
	checkStruct
)

type fieldCheck struct {
	index    []int
	required bool
	nonNil   bool
	val      *valueCheck
}

type valueCheck struct {
	kind    checkKind
	enum    []string
	pattern *regexp.Regexp
	elem    *valueCheck
	fields  []fieldCheck
}

var (
	fallbackCheck = &valueCheck{kind: checkFallback}
	noopCheck     = &valueCheck{kind: checkNone}
)

func checkerFor(t reflect.Type) *valueCheck {
	e := entryFor(t)
	e.checkOnce.Do(func() { e.checker = compileCheck(t, map[reflect.Type]bool{}) })
	return e.checker
}

func compileCheck(t reflect.Type, seen map[reflect.Type]bool) *valueCheck {
	if t.Kind() == reflect.Pointer {
		elem := compileCheck(t.Elem(), seen)
		if elem.kind == checkFallback || elem.kind == checkNone {
			return elem
		}
		return &valueCheck{kind: checkPointer, elem: elem}
	}
	if s, ok := reflect.TypeAssert[scalar](reflect.Zero(t)); ok {
		return compileScalarCheck(t, s.JSONSchema())
	}
	if stdStringTypes[t] {
		return noopCheck
	}

	switch t.Kind() {
	case reflect.Bool, reflect.String, reflect.Interface,
		reflect.Int, reflect.Int8, reflect.Int16, reflect.Int32, reflect.Int64,
		reflect.Uint, reflect.Uint8, reflect.Uint16, reflect.Uint32, reflect.Uint64, reflect.Uintptr,
		reflect.Float32, reflect.Float64:
		return noopCheck
	case reflect.Slice:
		if t.Elem().Kind() == reflect.Uint8 {
			return fallbackCheck
		}
		elem := compileCheck(t.Elem(), seen)
		if elem.kind == checkFallback || elem.kind == checkNone {
			return elem
		}
		return &valueCheck{kind: checkSlice, elem: elem}
	case reflect.Array:
		elem := compileCheck(t.Elem(), seen)
		if elem.kind == checkFallback || elem.kind == checkNone {
			return elem
		}
		return &valueCheck{kind: checkSlice, elem: elem}
	case reflect.Map:
		if t.Key().Kind() != reflect.String {
			return fallbackCheck
		}
		elem := compileCheck(t.Elem(), seen)
		if elem.kind == checkFallback || elem.kind == checkNone {
			return elem
		}
		return &valueCheck{kind: checkMap, elem: elem}
	case reflect.Struct:
		if seen[t] {
			return fallbackCheck
		}
		seen[t] = true
		defer delete(seen, t)
		return compileStructCheck(t, seen)
	default:
		return fallbackCheck
	}
}

func compileStructCheck(t reflect.Type, seen map[reflect.Type]bool) *valueCheck {
	var fields []fieldCheck
	for _, field := range reflect.VisibleFields(t) {
		if field.Anonymous {
			if field.Type.Kind() != reflect.Struct {
				return fallbackCheck
			}
			if _, isScalar := reflect.TypeAssert[scalar](reflect.Zero(field.Type)); isScalar {
				return fallbackCheck
			}
			continue
		}
		tag := field.Tag.Get("json")
		if !field.IsExported() || tag == "-" {
			continue
		}
		_, opts, _ := strings.Cut(tag, ",")
		optional := false
		for opt := range strings.SplitSeq(opts, ",") {
			switch opt {
			case "omitempty", "omitzero":
				optional = true
			case "string":
				return fallbackCheck
			}
		}
		fv := compileCheck(field.Type, seen)
		if fv.kind == checkFallback {
			return fallbackCheck
		}
		required := !optional
		if !required && fv.kind == checkNone {
			continue
		}
		k := field.Type.Kind()
		fields = append(fields, fieldCheck{
			index:    field.Index,
			required: required,
			nonNil:   k == reflect.Slice || k == reflect.Map,
			val:      fv,
		})
	}
	if len(fields) == 0 {
		return noopCheck
	}
	return &valueCheck{kind: checkStruct, fields: fields}
}

func compileScalarCheck(t reflect.Type, s *jsonschema.Schema) *valueCheck {
	if s == nil {
		return fallbackCheck
	}
	rem := *s
	rem.Title, rem.Description, rem.Format = "", "", ""
	if reflect.ValueOf(rem).IsZero() {
		return noopCheck
	}
	if rem.Type == "object" && rem.AdditionalProperties != nil && reflect.ValueOf(*rem.AdditionalProperties).IsZero() {
		rem.Type, rem.AdditionalProperties = "", nil
		if reflect.ValueOf(rem).IsZero() && t.Kind() == reflect.Slice && t.Elem().Kind() == reflect.Uint8 {
			return &valueCheck{kind: checkJSONObject}
		}
		return fallbackCheck
	}
	if rem.Type != "string" {
		return fallbackCheck
	}
	var enum []string
	if len(rem.Enum) > 0 {
		if t.Kind() != reflect.String {
			return fallbackCheck
		}
		enum = make([]string, len(rem.Enum))
		for i, item := range rem.Enum {
			rv := reflect.ValueOf(item)
			if !rv.IsValid() || rv.Kind() != reflect.String {
				return fallbackCheck
			}
			enum[i] = rv.String()
		}
	}
	var pattern *regexp.Regexp
	if rem.Pattern != "" {
		if t.Kind() != reflect.String {
			return fallbackCheck
		}
		var err error
		if pattern, err = regexp.Compile(rem.Pattern); err != nil {
			return fallbackCheck
		}
	}
	rem.Type, rem.Enum, rem.Pattern = "", nil, ""
	if !reflect.ValueOf(rem).IsZero() {
		return fallbackCheck
	}
	if len(enum) == 0 && pattern == nil {
		return noopCheck
	}
	return &valueCheck{kind: checkString, enum: enum, pattern: pattern}
}

func (c *valueCheck) ok(rv reflect.Value) bool {
	switch c.kind {
	case checkNone:
		return true
	case checkJSONObject:
		b := rv.Bytes()
		return len(b) == 0 || b[0] == '{'
	case checkString:
		s := rv.String()
		if len(c.enum) > 0 && !slices.Contains(c.enum, s) {
			return false
		}
		return c.pattern == nil || c.pattern.MatchString(s)
	case checkPointer:
		return rv.IsNil() || c.elem.ok(rv.Elem())
	case checkSlice:
		for i := range rv.Len() {
			if !c.elem.ok(rv.Index(i)) {
				return false
			}
		}
		return true
	case checkMap:
		iter := rv.MapRange()
		for iter.Next() {
			if !c.elem.ok(iter.Value()) {
				return false
			}
		}
		return true
	case checkStruct:
		for _, f := range c.fields {
			var fv reflect.Value
			if len(f.index) == 1 {
				fv = rv.Field(f.index[0])
			} else {
				fv = rv.FieldByIndex(f.index)
			}
			if f.required {
				if f.nonNil {
					if fv.IsNil() {
						return false
					}
				} else if fv.IsZero() {
					return false
				}
			}
			if f.val.kind != checkNone && !f.val.ok(fv) {
				return false
			}
		}
		return true
	default:
		return false
	}
}

func fastUnmarshal(c *valueCheck, raw jsontext.Value, dst any, opts ...json.Options) bool {
	if c.kind == checkFallback || bytes.Contains(raw, nullToken) {
		return false
	}
	if err := json.Unmarshal(raw, dst, opts...); err != nil {
		return false
	}
	if c.kind == checkNone || c.ok(reflect.ValueOf(dst).Elem()) {
		return true
	}
	reflect.ValueOf(dst).Elem().SetZero()
	return false
}

func decodeParamsWith(name string, paramsType reflect.Type, check *valueCheck, raw jsontext.Value, dst any) error {
	if fastUnmarshal(check, raw, dst, json.RejectUnknownMembers(true)) {
		return nil
	}

	params, accepts, err := resolvedClosedFor(paramsType)
	if err != nil {
		panic(fmt.Sprintf("api: method %q: params: %v", name, err))
	}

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

func decodeAnswer(what string, answerType reflect.Type, raw jsontext.Value, dst any) error {
	if fastUnmarshal(checkerFor(answerType), raw, dst) {
		return nil
	}

	accepts, err := resolvedOpenFor(answerType)
	if err != nil {
		panic(fmt.Sprintf("api: %s: %v", what, err))
	}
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
