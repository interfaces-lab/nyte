package api

import (
	"bytes"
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
	"sync"

	"github.com/google/jsonschema-go/jsonschema"
)

const (
	OwnerSocket  = "nyte.sock"
	EngineSocket = "engine.sock"

	nameCharacters = "abcdefghijklmnopqrstuvwxyz0123456789_"

	control = `GET /api/control on a caller's socket opens a WebSocket. Send {"type":"request","id":"…","method":"…","params":{…}}; the id is yours to choose and must not be in use by a request still running on the connection. A method with events answers with any number of {"type":"event","id":"…","event":{…}} frames first. Every request ends with one {"type":"response","id":"…"} frame carrying either "result" or "error":{"code":"…","message":"…"}. Send {"type":"cancel","id":"…"} to end a running request; it answers with the error canceled. Closing the connection cancels its requests. A connection serves the services it names with a serve query param, one for each, such as GET /api/control?serve=models: the server then calls their callbacks on it with {"type":"request","id":"…","method":"…","params":{…}}, ids of its own, and may end one with {"type":"cancel","id":"…"}. The server sends these as text frames, and takes the answers as text frames too: {"type":"event","id":"…","event":{…}} frames for a callback with events, then one {"type":"response","id":"…"} frame with "result" or "error". A call with no answer yet fails when the connection closes, and the latest connection to name a service is the one called.`
)

var (
	emptyObject = jsontext.Value("{}")
	noneType    = reflect.TypeFor[None]()
)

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

type callerSet struct {
	schemas []CallerSchema
	names   []string
}

var (
	ownerCallers    = callerSet{schemas: []CallerSchema{Owner{}.schema()}, names: []string{"owner"}}
	engineCallers   = callerSet{schemas: []CallerSchema{Engine{}.schema()}, names: []string{"engine"}}
	strangerCallers = callerSet{schemas: []CallerSchema{Stranger{}.schema()}, names: []string{"stranger"}}
	bothCallers     = callerSet{schemas: []CallerSchema{Owner{}.schema(), Engine{}.schema()}, names: []string{"owner", "engine"}}
	allCallers      = []CallerSchema{Owner{}.schema(), Engine{}.schema(), Stranger{}.schema()}

	ownerType    = reflect.TypeFor[Owner]()
	engineType   = reflect.TypeFor[Engine]()
	strangerType = reflect.TypeFor[Stranger]()
)

func callersFor(t reflect.Type) callerSet {
	switch t {
	case ownerType:
		return ownerCallers
	case engineType:
		return engineCallers
	case strangerType:
		return strangerCallers
	default:
		return bothCallers
	}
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
	switch c {
	case CodeBadRequest:
		return 1
	case CodeDenied:
		return 2
	case CodeNotFound:
		return 3
	case CodeConflict:
		return 4
	case CodeEnded:
		return 5
	case CodeCanceled:
		return 6
	default:
		return 7
	}
}

func CodeFromWire(b uint8) Code {
	if b < 1 || int(b) > len(codes) {
		return CodeInternal
	}
	return codes[b-1].Code
}

var ErrStopping = errors.New("the server is stopping")

type ListenerClosedError string

func (e ListenerClosedError) Error() string { return string(e) }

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

func (e *Error) Error() string { return e.Message }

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
	Callers     []string           `json:"callers"`
	Params      *jsonschema.Schema `json:"params"`
	Events      *jsonschema.Schema `json:"events,omitzero"`
	Result      *jsonschema.Schema `json:"result"`
	Repeatable  bool               `json:"repeatable,omitzero"`
	Ordered     bool               `json:"ordered,omitzero"`
	Local       bool               `json:"local,omitzero"`
}

type Option func(*MethodSchema)

var (
	Repeatable Option = func(m *MethodSchema) { m.Repeatable = true }
	Ordered    Option = func(m *MethodSchema) { m.Ordered = true }
	Local      Option = func(m *MethodSchema) { m.Local = true }
)

type methodCore struct {
	meta       MethodSchema
	callerType reflect.Type
	callers    callerSet
	paramsType reflect.Type
	eventsType reflect.Type
	resultType reflect.Type
	noneParams bool
	noneResult bool
	valOnce    sync.Once
	val        *valueCheck
	invoke     func(context.Context, Caller, *methodCore, jsontext.Value, func(jsontext.Value) error) (any, error)
}

func (mc *methodCore) decode(raw jsontext.Value, dst any) error {
	mc.valOnce.Do(func() { mc.val = checkerFor(mc.paramsType) })
	return decodeParamsWith(mc.meta.Name, mc.paramsType, mc.val, raw, dst)
}

type Method struct {
	core    *methodCore
	service *Service
}

func Define[C Caller, P, R object](name, description string, handle func(context.Context, C, P) (R, error), options ...Option) Method {
	return defineMethod(name, description, reflect.TypeFor[C](), reflect.TypeFor[P](), nil, reflect.TypeFor[R](), options,
		func(ctx context.Context, caller Caller, mc *methodCore, raw jsontext.Value, _ func(jsontext.Value) error) (any, error) {
			var input P
			if mc != nil {
				if err := mc.decode(raw, &input); err != nil {
					return nil, err
				}
			}
			return handle(ctx, caller.(C), input)
		})
}

func Stream[C Caller, P, E, R object](name, description string, handle func(context.Context, C, P, func(E) error) (R, error), options ...Option) Method {
	return defineMethod(name, description, reflect.TypeFor[C](), reflect.TypeFor[P](), reflect.TypeFor[E](), reflect.TypeFor[R](), options,
		func(ctx context.Context, caller Caller, mc *methodCore, raw jsontext.Value, emit func(jsontext.Value) error) (any, error) {
			var input P
			if mc != nil {
				if err := mc.decode(raw, &input); err != nil {
					return nil, err
				}
			}
			return handle(ctx, caller.(C), input, func(event E) error {
				return emitEvent(emit, event)
			})
		})
}

type preencoded interface {
	EncodedJSON() jsontext.Value
}

func marshalPayload(v any) (jsontext.Value, error) {
	if p, ok := v.(preencoded); ok {
		if raw := p.EncodedJSON(); len(raw) > 0 {
			return raw, nil
		}
	}
	return json.Marshal(v)
}

func emitEvent(emit func(jsontext.Value) error, event any) error {
	encoded, err := marshalPayload(event)
	if err != nil {
		return err
	}
	return emit(encoded)
}

func validPart(s string) bool {
	return s != "" && s[0] >= 'a' && s[0] <= 'z' && strings.Trim(s, nameCharacters) == ""
}

func checkName(kind, name, description string) {
	bad := !strings.Contains(name, ".")
	for part := range strings.SplitSeq(name, ".") {
		if !validPart(part) {
			bad = true
			break
		}
	}
	if bad {
		panic(fmt.Sprintf("api: %s %q: name must be two or more dot-separated parts of lowercase letters, digits and underscores, each starting with a letter, like chats.list", kind, name))
	}
	if description == "" {
		panic(fmt.Sprintf("api: %s %q: description is empty", kind, name))
	}
}

func defineMethod(
	name, description string,
	callerType, paramsType, eventsType, resultType reflect.Type,
	options []Option,
	invoke func(context.Context, Caller, *methodCore, jsontext.Value, func(jsontext.Value) error) (any, error),
) Method {
	checkName("method", name, description)

	if eventsType != nil {
		if err := checkType(eventsType); err != nil {
			panic(fmt.Sprintf("api: method %q: events: %v", name, err))
		}
	}
	if err := checkType(paramsType); err != nil {
		panic(fmt.Sprintf("api: method %q: params: %v", name, err))
	}
	if err := checkType(resultType); err != nil {
		panic(fmt.Sprintf("api: method %q: result: %v", name, err))
	}

	callers := callersFor(callerType)
	meta := MethodSchema{Name: name, Description: description, Callers: callers.names}
	for _, option := range options {
		option(&meta)
	}
	if meta.Ordered && eventsType != nil {
		panic(fmt.Sprintf("api: method %q: a stream can't be ordered: it would hold every ordered call after it until it ended", name))
	}

	return Method{core: &methodCore{
		meta:       meta,
		callerType: callerType,
		callers:    callers,
		paramsType: paramsType,
		eventsType: eventsType,
		resultType: resultType,
		noneParams: paramsType == noneType,
		noneResult: resultType == noneType,
		invoke:     invoke,
	}}
}

func (mc *methodCore) schemaAndDefs() (MethodSchema, map[string]*jsonschema.Schema) {
	given, err := closedShapeFor(mc.paramsType)
	if err != nil {
		panic(fmt.Sprintf("api: method %q: params: %v", mc.meta.Name, err))
	}
	result, err := openShapeFor(mc.resultType)
	if err != nil {
		panic(fmt.Sprintf("api: method %q: result: %v", mc.meta.Name, err))
	}

	schema := mc.meta
	schema.Params, schema.Result = given.listed, result.listed

	defs := maps.Clone(given.defs)
	maps.Copy(defs, result.defs)
	if mc.eventsType != nil {
		events, err := openShapeFor(mc.eventsType)
		if err != nil {
			panic(fmt.Sprintf("api: method %q: events: %v", mc.meta.Name, err))
		}
		schema.Events = events.listed
		maps.Copy(defs, events.defs)
	}
	return schema, defs
}

func (mc *methodCore) call(ctx context.Context, caller Caller, raw jsontext.Value, emit func(jsontext.Value) error) (jsontext.Value, error) {
	if !mc.allows(caller) {
		first := mc.callers.schemas[0]
		return nil, &Error{Code: CodeDenied, Message: fmt.Sprintf("%s is only for %s: call it on %s, not %s", mc.meta.Name, first.Description, first.Socket, caller.schema().Socket)}
	}
	if owner, remote := caller.(Owner); mc.meta.Local && remote && owner.Device != nil {
		return nil, &Error{Code: CodeDenied, Message: fmt.Sprintf("%s works only on the server's own machine: call it on %s there, not from %s", mc.meta.Name, mc.callers.schemas[0].Socket, owner.Device.Name)}
	}

	decodeTarget := mc
	if mc.noneParams && isEmptyObject(raw) {
		decodeTarget = nil
	}

	output, err := mc.invoke(ctx, caller, decodeTarget, raw, emit)
	if err != nil {
		return nil, err
	}
	if mc.noneResult {
		return emptyObject, nil
	}
	return marshalPayload(output)
}

func (mc *methodCore) allows(caller Caller) bool {
	switch mc.callerType {
	case ownerType:
		_, ok := caller.(Owner)
		return ok
	case engineType:
		_, ok := caller.(Engine)
		return ok
	case strangerType:
		_, ok := caller.(Stranger)
		return ok
	default:
		switch caller.(type) {
		case Owner, Engine:
			return true
		default:
			return false
		}
	}
}

func isEmptyObject(raw jsontext.Value) bool {
	trimmed := bytes.Trim(raw, " \t\r\n")
	return len(trimmed) >= 2 && trimmed[0] == '{' && trimmed[len(trimmed)-1] == '}' &&
		len(bytes.Trim(trimmed[1:len(trimmed)-1], " \t\r\n")) == 0
}

type manifestCache struct {
	hashOnce    sync.Once
	hash        string
	marshalOnce sync.Once
	encoded     []byte
	marshalErr  error
}

type Manifest struct {
	Control  string
	Callers  []CallerSchema
	Errors   []ErrorSchema
	Methods  []MethodSchema
	Services []ServiceSchema
	Defs     map[string]*jsonschema.Schema

	cache *manifestCache
}

func (m Manifest) Hash() string {
	if m.cache != nil {
		m.cache.hashOnce.Do(func() {
			m.cache.hash = hashSchema(m.schema())
		})
		return m.cache.hash
	}
	return hashSchema(m.schema())
}

func hashSchema(root *jsonschema.Schema) string {
	unhashed, err := root.MarshalJSON()
	if err != nil {
		panic(fmt.Sprintf("api: the manifest doesn't encode: %v", err))
	}
	sum := sha256.Sum256(unhashed)
	return hex.EncodeToString(sum[:])[:12]
}

func (m Manifest) MarshalJSON() ([]byte, error) {
	if m.cache != nil {
		m.cache.marshalOnce.Do(func() {
			root := m.schema()
			root.Extra["hash"] = m.Hash()
			m.cache.encoded, m.cache.marshalErr = root.MarshalJSON()
		})
		return bytes.Clone(m.cache.encoded), m.cache.marshalErr
	}
	root := m.schema()
	root.Extra["hash"] = hashSchema(root)
	return root.MarshalJSON()
}

func closedObject(n int) *jsonschema.Schema {
	return &jsonschema.Schema{
		Type:                 "object",
		Properties:           make(map[string]*jsonschema.Schema, n),
		AdditionalProperties: &jsonschema.Schema{Not: &jsonschema.Schema{}},
	}
}

func (m Manifest) schema() *jsonschema.Schema {
	root := closedObject(len(m.Methods))
	root.Schema = "https://json-schema.org/draft/2020-12/schema"
	root.Title = "Methods"
	root.Defs = m.Defs
	root.Extra = map[string]any{"control": m.Control, "callers": m.Callers, "errors": m.Errors}

	for _, method := range m.Methods {
		root.Properties[method.Name] = describe(method)
		root.PropertyOrder = append(root.PropertyOrder, method.Name)
	}
	root.Required = root.PropertyOrder

	services := closedObject(len(m.Services))
	for _, service := range m.Services {
		callbacks := closedObject(len(service.Callbacks))
		for _, callback := range service.Callbacks {
			callbacks.Properties[callback.Name] = describe(callback)
			callbacks.PropertyOrder = append(callbacks.PropertyOrder, callback.Name)
		}
		callbacks.Required = callbacks.PropertyOrder
		callbacks.Description = service.Description
		callbacks.Extra = map[string]any{"callers": service.Callers}
		services.Properties[service.Name] = callbacks
		services.PropertyOrder = append(services.PropertyOrder, service.Name)
	}
	services.Required = services.PropertyOrder
	root.Extra["services"] = services

	return root
}

func describe(method MethodSchema) *jsonschema.Schema {
	described := closedObject(3)
	described.Description = method.Description
	described.Properties["params"] = method.Params
	described.Properties["result"] = method.Result
	described.PropertyOrder = []string{"params", "result"}
	described.Extra = map[string]any{"callers": method.Callers}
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
	return described
}

type serviceSnapshot struct {
	service   *Service
	callbacks []*callbackCore
}

type Registry struct {
	methods          map[string]*methodCore
	services         map[string]*Service
	serviceSnapshots []serviceSnapshot

	manifestOnce  sync.Once
	manifest      Manifest
	manifestCache manifestCache
}

func NewRegistry(methods ...Method) *Registry {
	r := &Registry{
		methods:  make(map[string]*methodCore, len(methods)),
		services: map[string]*Service{},
	}

	for _, m := range methods {
		if m.service != nil {
			if _, duplicate := r.services[m.service.name]; duplicate {
				panic(fmt.Sprintf("api: service %q: declared more than once", m.service.name))
			}
			r.services[m.service.name] = m.service
			r.serviceSnapshots = append(r.serviceSnapshots, serviceSnapshot{
				service:   m.service,
				callbacks: slices.Clone(m.service.callbacks),
			})
			continue
		}

		if _, duplicate := r.methods[m.core.meta.Name]; duplicate {
			panic(fmt.Sprintf("api: method %q: defined more than once", m.core.meta.Name))
		}
		r.methods[m.core.meta.Name] = m.core
	}
	return r
}

func (r *Registry) Manifest() Manifest {
	r.manifestOnce.Do(func() {
		m := Manifest{
			Control:  control,
			Callers:  allCallers,
			Errors:   codes,
			Methods:  make([]MethodSchema, 0, len(r.methods)),
			Services: make([]ServiceSchema, 0, len(r.serviceSnapshots)),
			Defs:     map[string]*jsonschema.Schema{},
			cache:    &r.manifestCache,
		}
		for _, mc := range r.methods {
			ms, defs := mc.schemaAndDefs()
			m.Methods = append(m.Methods, ms)
			maps.Copy(m.Defs, defs)
		}
		for _, snap := range r.serviceSnapshots {
			ss, defs := snap.service.schemaAndDefs(snap.callbacks)
			m.Services = append(m.Services, ss)
			maps.Copy(m.Defs, defs)
		}
		slices.SortFunc(m.Methods, func(a, b MethodSchema) int { return cmp.Compare(a.Name, b.Name) })
		slices.SortFunc(m.Services, func(a, b ServiceSchema) int { return cmp.Compare(a.Name, b.Name) })
		r.manifest = m
	})
	return r.manifest
}

func (r *Registry) Ordered(name string) bool {
	mc := r.methods[name]
	return mc != nil && mc.meta.Ordered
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
		def, ok := strings.CutPrefix(s.Ref, "#/$defs/")
		if _, included := described.Defs[def]; !ok || included {
			return
		}
		if described.Defs == nil {
			described.Defs = map[string]*jsonschema.Schema{}
		}
		described.Defs[def] = m.Defs[def]
		eachSchema(m.Defs[def], include)
	}
	for _, s := range []*jsonschema.Schema{described.Params, described.Events, described.Result} {
		eachSchema(s, include)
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
	if refused, isAPI := errors.AsType[*Error](err); isAPI {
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
