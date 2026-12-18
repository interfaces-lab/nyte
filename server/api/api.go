// Package api defines the server's methods and the services clients serve to
// it, checks their params against schemas made from Go types, and describes
// them all in one manifest.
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
	"reflect"
	"slices"
	"strings"
	"sync"
	"sync/atomic"

	"github.com/google/jsonschema-go/jsonschema"
)

// OwnerSocket and EngineSocket are the names of the sockets the owner and the
// engine call on, in the server's folder.
const (
	OwnerSocket  = "nyte.sock"
	EngineSocket = "engine.sock"
)

const (
	nameCharacters = "abcdefghijklmnopqrstuvwxyz0123456789_"

	control = `GET /api/control on a caller's socket opens a WebSocket. Send {"type":"request","id":"…","method":"…","params":{…}}; the id is yours to choose and must not be in use by a request still running on the connection. A method with events answers with any number of {"type":"event","id":"…","event":{…}} frames first. Every request ends with one {"type":"response","id":"…"} frame carrying either "result" or "error":{"code":"…","message":"…"}. Send {"type":"cancel","id":"…"} to end a running request; it answers with the error canceled. Closing the connection cancels its requests. A connection serves the services it names with a serve query param, one for each, such as GET /api/control?serve=models: the server then calls their callbacks on it with {"type":"request","id":"…","method":"…","params":{…}}, ids of its own, and may end one with {"type":"cancel","id":"…"}. The server sends these as text frames, and takes the answers as text frames too: {"type":"event","id":"…","event":{…}} frames for a callback with events, then one {"type":"response","id":"…"} frame with "result" or "error". A call with no answer yet fails when the connection closes, and the latest connection to name a service is the one called.`
)

var emptyObject = jsontext.Value("{}")

// Caller is who makes a call: an Owner, an Engine or a Stranger.
type Caller interface {
	schema() CallerSchema
}

// CallerSchema describes a caller in the manifest.
type CallerSchema struct {
	Name        string `json:"name"`
	Socket      string `json:"socket"`
	Description string `json:"description"`
}

// Owner is the server's owner, on their own machine or, with Device, on a
// device paired with the server.
type Owner struct {
	Device *Device
}

// Stranger is a device on the tailnet that isn't paired with the server.
type Stranger struct {
	Device *Device
}

// Device is a device on the tailnet: its node key, its name and the login it
// signed in with.
type Device struct {
	Key   string
	Name  string
	Login string
}

// Engine is the agent engine, as the connection it calls on.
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

// callersFor lists who may call a method that takes t: the caller it names,
// or the owner and the engine for any Caller.
func callersFor(t reflect.Type) (schemas []CallerSchema, names []string) {
	schemas = []CallerSchema{Owner{}.schema(), Engine{}.schema()}
	if t.Kind() != reflect.Interface {
		schemas = []CallerSchema{reflect.Zero(t).Interface().(Caller).schema()}
	}
	for _, s := range schemas {
		names = append(names, s.Name)
	}
	return schemas, names
}

// Code says why a call was refused. codes says what each one means.
type Code string

// The codes a refused call answers with.
const (
	CodeBadRequest Code = "bad_request"
	CodeDenied     Code = "denied"
	CodeNotFound   Code = "not_found"
	CodeConflict   Code = "conflict"
	CodeEnded      Code = "ended"
	CodeCanceled   Code = "canceled"
	CodeInvalid    Code = "invalid"
	CodeIDInUse    Code = "id_in_use"
	CodeLastPane   Code = "last_pane"
	CodeRefused    Code = "place_refused"
	CodeBadSizes   Code = "invalid_sizes"
	CodeOpen       Code = "already_open"
	CodeInternal   Code = "internal"
)

// Wire is the code's byte on the binary wire: its place in codes, from 1. A
// code not there is internal's, the last.
func (c Code) Wire() uint8 {
	var wire uint8
	for _, s := range codes {
		wire++
		if s.Code == c {
			break
		}
	}
	return wire
}

// CodeFromWire is the code whose Wire is b, internal for a byte that names
// none.
func CodeFromWire(b uint8) Code {
	if b < 1 || int(b) > len(codes) {
		return CodeInternal
	}
	return codes[b-1].Code
}

// ErrStopping is why the server ends a connection when it stops.
var ErrStopping = errors.New("the server is stopping")

// ListenerClosedError is why the server ends a connection when the listener
// it came in on closed.
type ListenerClosedError string

// Error returns e as it reads.
func (e ListenerClosedError) Error() string { return string(e) }

// ErrListenerClosed is a ListenerClosedError that names no other reason.
const ErrListenerClosed ListenerClosedError = "the server stopped listening where this connection came in"

type connectionKey struct{}

// WithConnection returns ctx carrying connection, the context that lives as
// long as the caller's connection does.
func WithConnection(ctx, connection context.Context) context.Context {
	return context.WithValue(ctx, connectionKey{}, connection)
}

// Connection returns the context of the connection ctx's call came in on, or
// ctx when there is none.
func Connection(ctx context.Context) context.Context {
	if connection, ok := ctx.Value(connectionKey{}).(context.Context); ok {
		return connection
	}
	return ctx
}

type patchEmitterKey struct{}

// WithPatchEmitter returns ctx carrying emitPatch so SnapshotStream handlers
// can emit a pre-computed TagPatch directly when the client accepts patches.
func WithPatchEmitter(ctx context.Context, emitPatch func(jsontext.Value) error) context.Context {
	return context.WithValue(ctx, patchEmitterKey{}, emitPatch)
}

// ErrorSchema describes a Code in the manifest.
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
	{CodeInvalid, "The call is well formed, but what it gives can't be: a layout that breaks its rules, a field that doesn't fit the kind it is given for."},
	{CodeIDInUse, "An ID the call makes is already in use for something else."},
	{CodeLastPane, "The pane is the only one in its layout, so it can't close; close its tab instead."},
	{CodeRefused, "The layout doesn't take a pane there: the place is the pane itself, or the layout would have more groups than it holds, or its kind of place."},
	{CodeBadSizes, "The sizes don't fit the split: one for each child, none negative."},
	{CodeOpen, "What the call opens is open already, and shows only once."},
	{CodeInternal, "The server failed. The call may or may not have taken effect; a call that names the ID of what it creates is safe to send again."},
}

// Error is a refused call's answer: why, and what to do about it.
type Error struct {
	Code    Code   `json:"code"`
	Message string `json:"message"`
}

// Error returns e's message.
func (e *Error) Error() string { return e.Message }

// Object marks a struct a method takes or answers with as a JSON object.
// Params, events and results embed it.
type Object struct{}

func (Object) object() {}

type object interface {
	object()
}

// None is the params or result of a method that takes or answers with
// nothing.
type None struct {
	Object
}

// MethodSchema describes a method in the manifest.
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

// Option sets a fact about a method as Define or Stream defines it.
type Option func(*methodCore)

// Repeatable says calling a method again with the same params changes nothing
// more. Ordered says a method's calls apply in the order they arrive. Local
// keeps a method to the server's own machine.
var (
	Repeatable Option = func(m *methodCore) { m.meta.Repeatable = true }
	Ordered    Option = func(m *methodCore) { m.meta.Ordered = true }
	Local      Option = func(m *methodCore) { m.meta.Local = true }
)

// snapshots says every event of a stream is a whole snapshot, so a client may
// be sent patches between them.
var snapshots Option = func(m *methodCore) { m.snapshots = true }

type methodCore struct {
	meta       MethodSchema
	snapshots  bool
	callerType reflect.Type
	callers    []CallerSchema
	eventsType reflect.Type
	resultType reflect.Type
	params     validator
	invoke     func(context.Context, Caller, *methodCore, jsontext.Value, func(jsontext.Value) error) (any, error)
}

// registeredMethod is a method as one Registry serves it, with the calls of
// it in progress there. A definition can serve in several registries, and
// each counts its own calls.
type registeredMethod struct {
	def     *methodCore
	running atomic.Int64
}

func (mc *methodCore) decode(raw jsontext.Value, dst any) error {
	return decodeParams(mc.meta.Name, &mc.params, raw, dst)
}

// Method is a method or a service a Registry serves.
type Method struct {
	core    *methodCore
	service *Service
}

// Define defines the method name, which handle answers for callers of type C.
func Define[C Caller, P, R object](name, description string, handle func(context.Context, C, P) (R, error), options ...Option) Method {
	return defineMethod(name, description, reflect.TypeFor[C](), reflect.TypeFor[P](), nil, reflect.TypeFor[R](), options,
		func(ctx context.Context, caller Caller, mc *methodCore, raw jsontext.Value, _ func(jsontext.Value) error) (any, error) {
			var input P
			if err := mc.decode(raw, &input); err != nil {
				return nil, err
			}
			return handle(ctx, caller.(C), input)
		})
}

// Stream defines the method name, which handle answers for callers of type C,
// sending events with its emit along the way.
func Stream[C Caller, P, E, R object](name, description string, handle func(context.Context, C, P, func(E) error) (R, error), options ...Option) Method {
	return defineMethod(name, description, reflect.TypeFor[C](), reflect.TypeFor[P](), reflect.TypeFor[E](), reflect.TypeFor[R](), options,
		func(ctx context.Context, caller Caller, mc *methodCore, raw jsontext.Value, emit func(jsontext.Value) error) (any, error) {
			var input P
			if err := mc.decode(raw, &input); err != nil {
				return nil, err
			}
			return handle(ctx, caller.(C), input, func(event E) error {
				encoded, err := json.Marshal(event)
				if err != nil {
					return err
				}
				return emit(encoded)
			})
		})
}

// Snapshotter emits full snapshots or pre-computed TagPatch deltas for a
// SnapshotStream call.
type Snapshotter[E any] struct {
	emit      func(jsontext.Value) error
	emitPatch func(jsontext.Value) error
	// last is the hash of the event sent last, which a watch keeps instead
	// of the event: an idle watch holds no copy of what it sent.
	last [sha256.Size]byte
	sent bool
}

// TakesPatch reports whether a baseline has been sent and the client accepts
// direct TagPatch frames.
func (s *Snapshotter[E]) TakesPatch() bool {
	return s.emitPatch != nil && s.sent
}

// Send sends event whole, unless it marshals as the event sent last did.
func (s *Snapshotter[E]) Send(event E) error {
	encoded, err := json.Marshal(event)
	if err != nil {
		return err
	}
	sum := sha256.Sum256(encoded)
	if s.sent && sum == s.last {
		return nil
	}
	if err := s.emit(encoded); err != nil {
		return err
	}
	s.last = sum
	s.sent = true
	return nil
}

// SendPatch sends patch, a TagPatch on what the client holds, which it may
// only when TakesPatch says so.
func (s *Snapshotter[E]) SendPatch(patch jsontext.Value) error {
	if err := s.emitPatch(patch); err != nil {
		return err
	}
	s.last = [sha256.Size]byte{}
	return nil
}

// SnapshotStream defines a streaming method whose events are whole-state
// snapshots, which it may send as patches on the one before.
func SnapshotStream[C Caller, P, E, R object](name, description string, handle func(context.Context, C, P, *Snapshotter[E]) (R, error), options ...Option) Method {
	return defineMethod(name, description, reflect.TypeFor[C](), reflect.TypeFor[P](), reflect.TypeFor[E](), reflect.TypeFor[R](), append(slices.Clip(options), snapshots),
		func(ctx context.Context, caller Caller, mc *methodCore, raw jsontext.Value, emit func(jsontext.Value) error) (any, error) {
			var input P
			if err := mc.decode(raw, &input); err != nil {
				return nil, err
			}
			emitPatch, _ := ctx.Value(patchEmitterKey{}).(func(jsontext.Value) error)
			return handle(ctx, caller.(C), input, &Snapshotter[E]{emit: emit, emitPatch: emitPatch})
		})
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
	checkTypes("method", name, description, paramsType, eventsType, resultType)

	callers, names := callersFor(callerType)
	core := &methodCore{
		meta:       MethodSchema{Name: name, Description: description, Callers: names},
		callerType: callerType,
		callers:    callers,
		eventsType: eventsType,
		resultType: resultType,
		params:     validator{t: paramsType},
		invoke:     invoke,
	}
	for _, option := range options {
		option(core)
	}
	if core.meta.Ordered && eventsType != nil {
		panic(fmt.Sprintf("api: method %q: a stream can't be ordered: it would hold every ordered call after it until it ended", name))
	}

	return Method{core: core}
}

// checkTypes panics when a method or callback's name, description or types can't be described.
func checkTypes(kind, name, description string, paramsType, eventsType, resultType reflect.Type) {
	checkName(kind, name, description)
	for part, t := range map[string]reflect.Type{"params": paramsType, "events": eventsType, "result": resultType} {
		if t == nil {
			continue
		}
		if err := checkType(t); err != nil {
			panic(fmt.Sprintf("api: %s %q: %s: %v", kind, name, part, err))
		}
	}
}

// describeTypes fills in the schemas of a method or callback, adding the types they name to defs.
func describeTypes(schema MethodSchema, params func(reflect.Type, map[string]*jsonschema.Schema) (*jsonschema.Schema, error), paramsType, eventsType, resultType reflect.Type, defs map[string]*jsonschema.Schema) MethodSchema {
	var err error
	if schema.Params, err = params(paramsType, defs); err == nil {
		schema.Result, err = openShapeFor(resultType, defs)
	}
	if err == nil && eventsType != nil {
		schema.Events, err = openShapeFor(eventsType, defs)
	}
	if err != nil {
		panic(fmt.Sprintf("api: %s: %v", schema.Name, err))
	}
	return schema
}

// call runs the method for caller, counting it in running from when it is
// allowed until it returns, however it returns.
func (mc *methodCore) call(ctx context.Context, caller Caller, raw jsontext.Value, emit func(jsontext.Value) error, running *atomic.Int64) (jsontext.Value, error) {
	if !mc.allows(caller) {
		first := mc.callers[0]
		return nil, &Error{Code: CodeDenied, Message: fmt.Sprintf("%s is only for %s: call it on %s, not %s", mc.meta.Name, first.Description, first.Socket, caller.schema().Socket)}
	}
	if owner, remote := caller.(Owner); mc.meta.Local && remote && owner.Device != nil {
		return nil, &Error{Code: CodeDenied, Message: fmt.Sprintf("%s works only on the server's own machine: call it on %s there, not from %s", mc.meta.Name, mc.callers[0].Socket, owner.Device.Name)}
	}

	running.Add(1)
	defer running.Add(-1)
	output, err := mc.invoke(ctx, caller, mc, raw, emit)
	if err != nil {
		return nil, err
	}
	return json.Marshal(output)
}

func (mc *methodCore) allows(caller Caller) bool {
	if mc.callerType.Kind() == reflect.Interface {
		_, stranger := caller.(Stranger)
		return !stranger
	}
	return reflect.TypeOf(caller) == mc.callerType
}

// Manifest describes every method and service a Registry serves.
type Manifest struct {
	Control  string
	Callers  []CallerSchema
	Errors   []ErrorSchema
	Methods  []MethodSchema
	Services []ServiceSchema
	Defs     map[string]*jsonschema.Schema
}

// Hash is a short hash of m, which changes when the API does.
func (m Manifest) Hash() string {
	unhashed, err := m.schema().MarshalJSON()
	if err != nil {
		panic(fmt.Sprintf("api: the manifest doesn't encode: %v", err))
	}
	sum := sha256.Sum256(unhashed)
	return hex.EncodeToString(sum[:])[:12]
}

// MarshalJSON encodes m as one JSON Schema, with its hash.
func (m Manifest) MarshalJSON() ([]byte, error) {
	root := m.schema()
	root.Extra["hash"] = m.Hash()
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

// Registry routes calls to the methods it was made with.
type Registry struct {
	methods  map[string]*registeredMethod
	services map[string]*Service

	manifestOnce sync.Once
	manifest     Manifest
}

// NewRegistry returns a Registry of methods. It panics on a method or service
// defined twice.
func NewRegistry(methods ...Method) *Registry {
	r := &Registry{
		methods:  make(map[string]*registeredMethod, len(methods)),
		services: map[string]*Service{},
	}

	for _, m := range methods {
		if m.service != nil {
			if _, duplicate := r.services[m.service.name]; duplicate {
				panic(fmt.Sprintf("api: service %q: declared more than once", m.service.name))
			}
			r.services[m.service.name] = m.service
			continue
		}

		if _, duplicate := r.methods[m.core.meta.Name]; duplicate {
			panic(fmt.Sprintf("api: method %q: defined more than once", m.core.meta.Name))
		}
		r.methods[m.core.meta.Name] = &registeredMethod{def: m.core}
	}
	return r
}

// Manifest describes r, made the first time it is asked for.
func (r *Registry) Manifest() Manifest {
	r.manifestOnce.Do(func() {
		m := Manifest{
			Control: control,
			Callers: []CallerSchema{Owner{}.schema(), Engine{}.schema(), Stranger{}.schema()},
			Errors:  codes,
			Defs:    map[string]*jsonschema.Schema{},
		}
		for _, registered := range r.methods {
			mc := registered.def
			m.Methods = append(m.Methods, describeTypes(mc.meta, closedShapeFor, mc.params.t, mc.eventsType, mc.resultType, m.Defs))
		}
		for _, service := range r.services {
			ss := ServiceSchema{Name: service.name, Description: service.description, Callers: service.callers, Callbacks: []MethodSchema{}}
			for _, cb := range service.callbacks {
				ss.Callbacks = append(ss.Callbacks, describeTypes(MethodSchema{Name: cb.name, Description: cb.description, Callers: service.callers}, openShapeFor, cb.paramsType, cb.events.t, cb.result.t, m.Defs))
			}
			m.Services = append(m.Services, ss)
		}
		slices.SortFunc(m.Methods, func(a, b MethodSchema) int { return cmp.Compare(a.Name, b.Name) })
		slices.SortFunc(m.Services, func(a, b ServiceSchema) int { return cmp.Compare(a.Name, b.Name) })
		r.manifest = m
	})
	return r.manifest
}

// Ordered reports whether the method name was defined Ordered.
func (r *Registry) Ordered(name string) bool {
	m := r.methods[name]
	return m != nil && m.def.meta.Ordered
}

// Repeatable reports whether the method name was defined Repeatable.
func (r *Registry) Repeatable(name string) bool {
	m := r.methods[name]
	return m != nil && m.def.meta.Repeatable
}

// Snapshots reports whether the method name streams snapshots.
func (r *Registry) Snapshots(name string) bool {
	m := r.methods[name]
	return m != nil && m.def.snapshots
}

// Described is one method as GET /api/help describes it, with the definitions
// its schemas refer to.
type Described struct {
	MethodSchema

	Defs map[string]*jsonschema.Schema `json:"$defs,omitzero"`
}

// Describe describes the method name, or reports that m has none.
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

// Running counts the calls in progress by method, watches that are open
// among them, leaving out the methods with none.
func (r *Registry) Running() map[string]int {
	running := map[string]int{}
	for name, m := range r.methods {
		if n := m.running.Load(); n > 0 {
			running[name] = int(n)
		}
	}
	return running
}

// Call calls the method name as caller with params, sending its events to
// emit, and answers with its result or why it was refused.
func (r *Registry) Call(ctx context.Context, caller Caller, name string, params jsontext.Value, emit func(jsontext.Value) error) (jsontext.Value, *Error) {
	m, ok := r.methods[name]
	if !ok {
		return nil, &Error{Code: CodeNotFound, Message: fmt.Sprintf("unknown method %q", name)}
	}
	if len(params) == 0 || params.Kind() == 'n' {
		params = emptyObject
	}

	result, err := m.def.call(ctx, caller, params, emit, &m.running)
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
