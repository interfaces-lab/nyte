package api

import (
	"cmp"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json/jsontext"
	"encoding/json/v2"
	"errors"
	"fmt"
	"maps"
	"reflect"
	"slices"
	"strings"

	"github.com/google/jsonschema-go/jsonschema"
)

const (
	OwnerSocket  = "nyte.sock"
	EngineSocket = "engine.sock"

	nameCharacters = "abcdefghijklmnopqrstuvwxyz0123456789_"

	control = `GET /api/control on a caller's socket opens a WebSocket. Send {"type":"request","id":"…","method":"…","params":{…}}; the id is yours to choose and must not be in use by a request still running on the connection. A method with events answers with any number of {"type":"event","id":"…","event":{…}} frames first. Every request ends with one {"type":"response","id":"…"} frame carrying either "result" or "error":{"code":"…","message":"…"}. Send {"type":"cancel","id":"…"} to end a running request; it answers with the error canceled. Closing the connection cancels its requests.`
)

var emptyObject = jsontext.Value("{}")

type Caller interface {
	schema() CallerSchema
}

type CallerSchema struct {
	Name        string `json:"name"`
	Socket      string `json:"socket"`
	Description string `json:"description"`
}

type Owner struct {
	Device *Device
}

type Stranger struct {
	Device *Device
}

type Device struct {
	Key   string
	Name  string
	Login string
}

type Engine struct {
	Connection uint64
}

func (Owner) schema() CallerSchema {
	return CallerSchema{Name: "owner", Socket: OwnerSocket, Description: "the server's owner"}
}

func (Engine) schema() CallerSchema {
	return CallerSchema{Name: "engine", Socket: EngineSocket, Description: "the agent engine"}
}

func (Stranger) schema() CallerSchema {
	return CallerSchema{Name: "stranger", Socket: "the tailnet", Description: "a device on the tailnet that isn't paired with the server"}
}

func callersFor[C Caller]() []CallerSchema {
	var only C

	if any(only) == nil {
		return []CallerSchema{Owner{}.schema(), Engine{}.schema()}
	}

	return []CallerSchema{only.schema()}
}

type Code string

const (
	CodeBadRequest Code = "bad_request"
	CodeDenied     Code = "denied"
	CodeNotFound   Code = "not_found"
	CodeConflict   Code = "conflict"
	CodeEnded      Code = "ended"
	CodeCanceled   Code = "canceled"
	CodeInternal   Code = "internal"
)

func (c Code) Wire() uint8 {
	for i, known := range codes {
		if known.Code == c {
			return uint8(i + 1)
		}
	}

	return CodeInternal.Wire()
}

func CodeFromWire(b uint8) Code {
	if b < 1 || int(b) > len(codes) {
		return CodeInternal
	}

	return codes[b-1].Code
}

var ErrStopping = errors.New("the server is stopping")

type ListenerClosedError string

func (e ListenerClosedError) Error() string {
	return string(e)
}

const ErrListenerClosed ListenerClosedError = "the server stopped listening where this connection came in"

type connectionKey struct{}

func WithConnection(ctx, connection context.Context) context.Context {
	return context.WithValue(ctx, connectionKey{}, connection)
}

func Connection(ctx context.Context) context.Context {
	if connection, ok := ctx.Value(connectionKey{}).(context.Context); ok {
		return connection
	}

	return ctx
}

type ErrorSchema struct {
	Code        Code   `json:"code"`
	Description string `json:"description"`
}

var codes = []ErrorSchema{
	{CodeBadRequest, "The call is malformed: a param is missing, unknown or has the wrong shape. Fix the call; a retry fails the same way."},
	{CodeDenied, "This caller may not make the call: the method is for another caller, or the run is held by another connection."},
	{CodeNotFound, "The method, or something the call names, doesn't exist."},
	{CodeConflict, "The call can't apply to the state things are in now, such as a tool call that already has its result, or an ID reused for something else."},
	{CodeEnded, "The run the call is for is stopping or has ended, so it takes no more writes."},
	{CodeCanceled, "The call was ended before it finished, by a cancel frame or because the server is stopping."},
	{CodeInternal, "The server failed. The call may or may not have taken effect; a call that names the ID of what it creates is safe to send again."},
}

type Error struct {
	Code    Code   `json:"code"`
	Message string `json:"message"`
}

func (e *Error) Error() string {
	return e.Message
}

type Object struct{}

func (Object) object() {}

type object interface {
	object()
}

type None struct {
	Object
}

type MethodSchema struct {
	Name        string             `json:"name"`
	Description string             `json:"description"`
	Notes       []string           `json:"validation_notes,omitzero"`
	Callers     []string           `json:"callers"`
	Params      *jsonschema.Schema `json:"params"`
	Events      *jsonschema.Schema `json:"events,omitzero"`
	Result      *jsonschema.Schema `json:"result"`

	RequestExample  jsontext.Value   `json:"request_example,omitzero"`
	EventExamples   []jsontext.Value `json:"event_examples,omitzero"`
	ResponseExample jsontext.Value   `json:"response_example,omitzero"`

	Repeatable bool `json:"repeatable,omitzero"`

	Ordered bool `json:"ordered,omitzero"`

	Local bool `json:"local,omitzero"`
}

type Option func(*MethodSchema)

var (
	Repeatable Option = func(m *MethodSchema) { m.Repeatable = true }

	Ordered Option = func(m *MethodSchema) { m.Ordered = true }

	Local Option = func(m *MethodSchema) { m.Local = true }
)

func (m *MethodSchema) checkExamples(params, result *jsonschema.Schema, events *shape) error {
	if len(m.EventExamples) > 0 && events == nil {
		return errors.New("event_examples given, but the method doesn't stream")
	}

	type part struct {
		name   string
		schema *jsonschema.Schema
		values []jsontext.Value
	}

	parts := []part{{"request_example", params, []jsontext.Value{m.RequestExample}}, {"response_example", result, []jsontext.Value{m.ResponseExample}}}

	if events != nil {
		parts = append(parts, part{"event_examples", events.whole, m.EventExamples})
	}

	for _, part := range parts {
		resolved, err := part.schema.Resolve(nil)
		if err != nil {
			return fmt.Errorf("%s: %w", part.name, err)
		}

		for _, value := range part.values {
			var instance any

			if err := json.Unmarshal(value, &instance); err != nil {
				return fmt.Errorf("%s: %w", part.name, err)
			}

			if err := resolved.Validate(instance); err != nil {
				return fmt.Errorf("%s %s doesn't fit the schema: %w", part.name, value, err)
			}
		}
	}

	return nil
}

func Notes(notes ...string) Option {
	return func(m *MethodSchema) { m.Notes = append(m.Notes, notes...) }
}

func Example(params, result any, events ...any) Option {
	return func(m *MethodSchema) {
		encode := func(part string, value any) jsontext.Value {
			encoded, err := json.Marshal(value, json.Deterministic(true))
			if err != nil {
				panic(fmt.Sprintf("api: method %q: %s example: %v", m.Name, part, err))
			}

			return encoded
		}

		m.RequestExample, m.ResponseExample = encode("request", params), encode("response", result)

		for _, event := range events {
			m.EventExamples = append(m.EventExamples, encode("event", event))
		}
	}
}

type Method struct {
	schema MethodSchema
	defs   map[string]*jsonschema.Schema
	call   func(context.Context, Caller, jsontext.Value, func(jsontext.Value) error) (jsontext.Value, error)
}

func Define[C Caller, P, R object](name, description string, handle func(context.Context, C, P) (R, error), options ...Option) Method {
	return define(name, description, nil, func(ctx context.Context, caller C, params P, _ func(None) error) (R, error) {
		return handle(ctx, caller, params)
	}, options)
}

func Stream[C Caller, P, E, R object](name, description string, handle func(context.Context, C, P, func(E) error) (R, error), options ...Option) Method {
	events, err := shapeFor[E]()
	if err != nil {
		panic(fmt.Sprintf("api: method %q: events: %v", name, err))
	}

	allowMoreFields(events.listed)

	return define(name, description, &events, handle, options)
}

func define[C Caller, P, E, R object](name, description string, events *shape, handle func(context.Context, C, P, func(E) error) (R, error), options []Option) Method {
	if !strings.Contains(name, ".") {
		panic(fmt.Sprintf("api: method %q: name must be two or more dot-separated parts of lowercase letters, digits and underscores, each starting with a letter, like chats.list", name))
	}

	for part := range strings.SplitSeq(name, ".") {
		if part == "" || part[0] < 'a' || part[0] > 'z' || strings.Trim(part, nameCharacters) != "" {
			panic(fmt.Sprintf("api: method %q: name must be two or more dot-separated parts of lowercase letters, digits and underscores, each starting with a letter, like chats.list", name))
		}
	}

	if description == "" {
		panic(fmt.Sprintf("api: method %q: description is empty", name))
	}

	given, err := shapeFor[P]()
	if err != nil {
		panic(fmt.Sprintf("api: method %q: params: %v", name, err))
	}

	params := given.whole

	accepts, err := params.Resolve(nil)
	if err != nil {
		panic(fmt.Sprintf("api: method %q: params: %v", name, err))
	}

	result, err := shapeFor[R]()
	if err != nil {
		panic(fmt.Sprintf("api: method %q: result: %v", name, err))
	}

	allowMoreFields(result.listed)

	schema := MethodSchema{Name: name, Description: description, Params: given.listed, Result: result.listed}

	for _, option := range options {
		option(&schema)
	}

	if schema.Ordered && events != nil {
		panic(fmt.Sprintf("api: method %q: a stream can't be ordered: it would hold every ordered call after it until it ended", name))
	}

	if schema.RequestExample != nil {
		if err := schema.checkExamples(params, result.whole, events); err != nil {
			panic(fmt.Sprintf("api: method %q: %v", name, err))
		}
	}

	defs := maps.Clone(given.defs)
	maps.Copy(defs, result.defs)

	if events != nil {
		schema.Events = events.listed
		maps.Copy(defs, events.defs)
	}

	allowed := callersFor[C]()

	for _, caller := range allowed {
		schema.Callers = append(schema.Callers, caller.Name)
	}

	noneParams := reflect.TypeFor[P]() == reflect.TypeFor[None]()
	noneResult := reflect.TypeFor[R]() == reflect.TypeFor[None]()
	fast := compileCheck(reflect.TypeFor[P](), params)

	call := func(ctx context.Context, caller Caller, raw jsontext.Value, emit func(jsontext.Value) error) (jsontext.Value, error) {
		typed, ok := caller.(C)
		if !ok || !slices.ContainsFunc(allowed, func(may CallerSchema) bool { return may.Name == caller.schema().Name }) {
			return nil, &Error{Code: CodeDenied, Message: fmt.Sprintf("%s is only for %s: call it on %s, not %s", name, allowed[0].Description, allowed[0].Socket, caller.schema().Socket)}
		}

		if owner, remote := caller.(Owner); schema.Local && remote && owner.Device != nil {
			return nil, &Error{Code: CodeDenied, Message: fmt.Sprintf("%s works only on the server's own machine: call it on %s there, not from %s", name, allowed[0].Socket, owner.Device.Name)}
		}

		var input P

		if noneParams {
			if !isEmptyObject(raw) {
				if err := validateSlow(name, params, accepts, raw); err != nil {
					return nil, err
				}
			}
		} else {
			if err := decodeParams(name, params, accepts, fast, raw, &input); err != nil {
				return nil, err
			}
		}

		output, err := handle(ctx, typed, input, func(event E) error {
			encoded, err := json.Marshal(event)
			if err != nil {
				return err
			}

			return emit(encoded)
		})
		if err != nil {
			return nil, err
		}

		if noneResult {
			return emptyObject, nil
		}

		return json.Marshal(output)
	}

	return Method{schema: schema, defs: defs, call: call}
}

func decodeParams[P any](name string, params *jsonschema.Schema, accepts *jsonschema.Resolved, fast *structCheck, raw jsontext.Value, dst *P) error {
	if isJSONObject(raw) {
		if err := json.Unmarshal(raw, dst, json.RejectUnknownMembers(true)); err == nil {
			if fast != nil && fast.ok(reflect.ValueOf(dst).Elem()) {
				return nil
			}

			return validateSlow(name, params, accepts, raw)
		}
	}

	if err := validateSlow(name, params, accepts, raw); err != nil {
		return err
	}

	if err := json.Unmarshal(raw, dst); err != nil {
		if semantic, ok := errors.AsType[*json.SemanticError](err); ok && semantic.Err != nil {
			return &Error{Code: CodeBadRequest, Message: fmt.Sprintf("%s: %s: %v", name, semantic.JSONPointer, semantic.Err)}
		}

		return &Error{Code: CodeBadRequest, Message: fmt.Sprintf("%s: %v", name, err)}
	}

	return nil
}

func validateSlow(name string, params *jsonschema.Schema, accepts *jsonschema.Resolved, raw jsontext.Value) error {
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

	return nil
}

func isEmptyObject(raw jsontext.Value) bool {
	i, j := 0, len(raw)

	for i < j && isSpace(raw[i]) {
		i++
	}

	for j > i && isSpace(raw[j-1]) {
		j--
	}

	if j-i < 2 || raw[i] != '{' || raw[j-1] != '}' {
		return false
	}

	for k := i + 1; k < j-1; k++ {
		if !isSpace(raw[k]) {
			return false
		}
	}

	return true
}

func isJSONObject(raw jsontext.Value) bool {
	for _, b := range raw {
		if !isSpace(b) {
			return b == '{'
		}
	}

	return false
}

func isSpace(b byte) bool {
	return b == ' ' || b == '\t' || b == '\r' || b == '\n'
}

type Manifest struct {
	Control string
	Callers []CallerSchema
	Errors  []ErrorSchema
	Methods []MethodSchema
	Defs    map[string]*jsonschema.Schema
}

func (m Manifest) Hash() string {
	unhashed, err := m.schema().MarshalJSON()
	if err != nil {
		panic(fmt.Sprintf("api: the manifest doesn't encode: %v", err))
	}

	sum := sha256.Sum256(unhashed)

	return hex.EncodeToString(sum[:])[:12]
}

func (m Manifest) MarshalJSON() ([]byte, error) {
	root := m.schema()
	root.Extra["hash"] = m.Hash()

	return root.MarshalJSON()
}

func (m Manifest) schema() *jsonschema.Schema {
	root := &jsonschema.Schema{
		Schema:               "https://json-schema.org/draft/2020-12/schema",
		Title:                "Methods",
		Type:                 "object",
		Properties:           make(map[string]*jsonschema.Schema, len(m.Methods)),
		AdditionalProperties: &jsonschema.Schema{Not: &jsonschema.Schema{}},
		Defs:                 m.Defs,
		Extra:                map[string]any{"control": m.Control, "callers": m.Callers, "errors": m.Errors},
	}

	for _, method := range m.Methods {
		described := &jsonschema.Schema{
			Description:          method.Description,
			Type:                 "object",
			Properties:           map[string]*jsonschema.Schema{"params": method.Params, "result": method.Result},
			PropertyOrder:        []string{"params", "result"},
			AdditionalProperties: &jsonschema.Schema{Not: &jsonschema.Schema{}},
			Extra:                map[string]any{"callers": method.Callers},
		}

		if method.Repeatable {
			described.Extra["repeatable"] = true
		}

		if method.Ordered {
			described.Extra["ordered"] = true
		}

		if method.Local {
			described.Extra["local"] = true
		}

		if method.Events != nil {
			described.Properties["events"] = method.Events
			described.PropertyOrder = []string{"params", "events", "result"}
		}

		described.Required = described.PropertyOrder
		root.Properties[method.Name] = described
		root.PropertyOrder = append(root.PropertyOrder, method.Name)
	}

	root.Required = root.PropertyOrder

	return root
}

type Registry struct {
	methods  map[string]Method
	manifest Manifest
}

func NewRegistry(methods ...Method) *Registry {
	r := &Registry{
		methods:  make(map[string]Method, len(methods)),
		manifest: Manifest{Control: control, Callers: []CallerSchema{Owner{}.schema(), Engine{}.schema(), Stranger{}.schema()}, Errors: codes, Methods: make([]MethodSchema, 0, len(methods)), Defs: map[string]*jsonschema.Schema{}},
	}

	for _, m := range methods {
		if _, duplicate := r.methods[m.schema.Name]; duplicate {
			panic(fmt.Sprintf("api: method %q: defined more than once", m.schema.Name))
		}

		r.methods[m.schema.Name] = m
		r.manifest.Methods = append(r.manifest.Methods, m.schema)
		maps.Copy(r.manifest.Defs, m.defs)
	}

	slices.SortFunc(r.manifest.Methods, func(a, b MethodSchema) int {
		return cmp.Compare(a.Name, b.Name)
	})

	return r
}

func (r *Registry) Manifest() Manifest {
	return r.manifest
}

func (r *Registry) Ordered(name string) bool {
	return r.methods[name].schema.Ordered
}

type Described struct {
	MethodSchema

	Defs map[string]*jsonschema.Schema `json:"$defs,omitzero"`
}

func (m Manifest) Describe(name string) (Described, bool) {
	at := slices.IndexFunc(m.Methods, func(method MethodSchema) bool { return method.Name == name })
	if at < 0 {
		return Described{}, false
	}

	described := Described{MethodSchema: m.Methods[at]}

	var include func(*jsonschema.Schema)

	include = func(s *jsonschema.Schema) {
		name, ok := strings.CutPrefix(s.Ref, "#/$defs/")
		if _, included := described.Defs[name]; !ok || included {
			return
		}

		if described.Defs == nil {
			described.Defs = map[string]*jsonschema.Schema{}
		}

		described.Defs[name] = m.Defs[name]
		eachSchema(m.Defs[name], include)
	}

	for _, schema := range []*jsonschema.Schema{described.Params, described.Events, described.Result} {
		eachSchema(schema, include)
	}

	return described, true
}

func (r *Registry) Call(ctx context.Context, caller Caller, name string, params jsontext.Value, emit func(jsontext.Value) error) (jsontext.Value, *Error) {
	m, ok := r.methods[name]
	if !ok {
		return nil, &Error{Code: CodeNotFound, Message: fmt.Sprintf("unknown method %q", name)}
	}

	if len(params) == 0 || params.Kind() == 'n' {
		params = emptyObject
	}

	result, err := m.call(ctx, caller, params, emit)
	if err == nil {
		return result, nil
	}

	if refused, ok := errors.AsType[*Error](err); ok {
		return nil, refused
	}

	cause := context.Cause(ctx)
	if _, closed := errors.AsType[ListenerClosedError](cause); closed || errors.Is(cause, ErrStopping) {
		return nil, &Error{Code: CodeCanceled, Message: name + " ended early because " + cause.Error()}
	}

	if errors.Is(err, context.Canceled) {
		return nil, &Error{Code: CodeCanceled, Message: name + " was canceled before it finished"}
	}

	return nil, &Error{Code: CodeInternal, Message: fmt.Sprintf("%s: %v", name, err)}
}
