package api

import (
	"context"
	"encoding/json/jsontext"
	"encoding/json/v2"
	"errors"
	"fmt"
	"reflect"
	"slices"
	"strings"
	"sync"
)

// The errors a Callback's call fails with when no connection answers it.
var (
	ErrNotServed    = errors.New("no connection serves it")
	ErrAnswererGone = errors.New("the connection serving it went away before it answered")
	ErrUnanswered   = errors.New("the connection serving it didn't answer in time once the call was canceled")
)

// Answerer answers the calls the server makes on the services a connection
// serves.
type Answerer interface {
	Answer(ctx context.Context, method string, params jsontext.Value, emit func(jsontext.Value) error) (jsontext.Value, error)
}

// ServiceSchema describes a service in the manifest.
type ServiceSchema struct {
	Name        string         `json:"name"`
	Description string         `json:"description"`
	Callers     []string       `json:"callers"`
	Callbacks   []MethodSchema `json:"callbacks"`
}

// Service is a set of callbacks a client serves to the server, answered by
// the latest connection that serves it.
type Service struct {
	name        string
	description string
	callers     []string
	callbacks   []*callbackCore

	mu        sync.Mutex
	answerers []Answerer
	changed   chan struct{}
}

// NewService returns the service name, served by callers of type C.
func NewService[C Caller](name, description string) *Service {
	if !validPart(name) {
		panic(fmt.Sprintf("api: service %q: name must be lowercase letters, digits and underscores, starting with a letter, like models", name))
	}
	if description == "" {
		panic(fmt.Sprintf("api: service %q: description is empty", name))
	}
	_, callers := callersFor(reflect.TypeFor[C]())
	return &Service{name: name, description: description, callers: callers, changed: make(chan struct{})}
}

// Method returns s as a Method, to give NewRegistry.
func (s *Service) Method() Method { return Method{service: s} }

// Served reports whether a connection serves s now, and returns a channel
// that closes when that changes.
func (s *Service) Served() (bool, <-chan struct{}) {
	s.mu.Lock()
	defer s.mu.Unlock()
	return len(s.answerers) > 0, s.changed
}

func (s *Service) answerer() Answerer {
	s.mu.Lock()
	defer s.mu.Unlock()
	if len(s.answerers) == 0 {
		return nil
	}
	return s.answerers[len(s.answerers)-1]
}

func (s *Service) join(answerer Answerer) func() {
	s.mu.Lock()
	s.answerers = append(s.answerers, answerer)
	s.wake()
	s.mu.Unlock()

	return func() {
		s.mu.Lock()
		defer s.mu.Unlock()
		if at := slices.Index(s.answerers, answerer); at >= 0 {
			s.answerers = slices.Delete(s.answerers, at, at+1)
			s.wake()
		}
	}
}

func (s *Service) wake() {
	close(s.changed)
	s.changed = make(chan struct{})
}

type callbackCore struct {
	service     *Service
	name        string
	description string
	paramsType  reflect.Type
	events      validator
	result      validator
}

// Callback is a call the server makes on a service: P its params, E its
// events and R its result.
type Callback[P, E, R object] struct {
	core *callbackCore
}

// DefineCallback defines the callback name of service.
func DefineCallback[P, R object](service *Service, name, description string) Callback[P, None, R] {
	return Callback[P, None, R]{core: defineCallback(service, name, description, reflect.TypeFor[P](), nil, reflect.TypeFor[R]())}
}

// StreamCallback defines the callback name of service, which answers with
// events along the way.
func StreamCallback[P, E, R object](service *Service, name, description string) Callback[P, E, R] {
	return Callback[P, E, R]{core: defineCallback(service, name, description, reflect.TypeFor[P](), reflect.TypeFor[E](), reflect.TypeFor[R]())}
}

func defineCallback(service *Service, name, description string, paramsType, eventsType, resultType reflect.Type) *callbackCore {
	checkTypes("callback", name, description, paramsType, eventsType, resultType)
	cb := &callbackCore{
		service:     service,
		name:        name,
		description: description,
		paramsType:  paramsType,
		events:      validator{t: eventsType, open: true},
		result:      validator{t: resultType, open: true},
	}
	service.callbacks = append(service.callbacks, cb)
	return cb
}

// Call calls c on the latest connection that serves its service and sends
// its events to emit. It fails with [ErrNotServed] when no connection serves
// the service.
func (c Callback[P, E, R]) Call(ctx context.Context, params P, emit func(E) error) (R, error) {
	answerer := c.core.service.answerer()
	if answerer == nil {
		var answer R
		return answer, fmt.Errorf("%s: %w", c.core.name, ErrNotServed)
	}
	return c.CallOn(ctx, answerer, params, emit)
}

// CallOn calls c on answerer and sends its events to emit. It fails when the
// answer's events or result don't match the callback's schema.
func (c Callback[P, E, R]) CallOn(ctx context.Context, answerer Answerer, params P, emit func(E) error) (R, error) {
	var answer R
	encoded, err := json.Marshal(params)
	if err != nil {
		return answer, err
	}
	raw, err := answerer.Answer(ctx, c.core.name, encoded, func(event jsontext.Value) error {
		if c.core.events.t == nil {
			return nil
		}
		var decoded E
		if err := decodeAnswer(c.core.name+"'s event", &c.core.events, event, &decoded); err != nil {
			return err
		}
		return emit(decoded)
	})
	if err != nil {
		return answer, err
	}
	err = decodeAnswer(c.core.name+"'s result", &c.core.result, raw, &answer)
	return answer, err
}

// Offer is the services a connection asked to serve.
type Offer struct {
	services []*Service
}

// Offer checks that caller may serve each service in names and returns them
// as an Offer. It refuses with not_found for a service r doesn't have, and
// with denied for one the caller may not serve.
func (r *Registry) Offer(caller Caller, names []string) (Offer, error) {
	var offer Offer
	for _, name := range names {
		service, ok := r.services[name]
		if !ok {
			return Offer{}, &Error{Code: CodeNotFound, Message: fmt.Sprintf("the server has no service %q; the manifest's services name the ones it has", name)}
		}
		if !slices.Contains(service.callers, caller.schema().Name) {
			return Offer{}, &Error{Code: CodeDenied, Message: fmt.Sprintf("the service %s is served by %s, not %s", name, strings.Join(service.callers, " or "), caller.schema().Description)}
		}
		offer.services = append(offer.services, service)
	}
	return offer, nil
}

// Serve makes answerer the latest connection to serve o's services. Calling
// leave stops it serving them.
func (o Offer) Serve(answerer Answerer) (leave func()) {
	leaves := make([]func(), len(o.services))
	for i, service := range o.services {
		leaves[i] = service.join(answerer)
	}
	return func() {
		for _, left := range leaves {
			left()
		}
	}
}

type servingKey struct{}

type serving struct {
	services []*Service
	answerer Answerer
}

// Bind returns ctx carrying answerer as the server of o's services, so
// [Service.Peer] finds it for calls made on that connection.
func (o Offer) Bind(ctx context.Context, answerer Answerer) context.Context {
	return context.WithValue(ctx, servingKey{}, serving{services: o.services, answerer: answerer})
}

// Peer returns the connection that ctx's call came in on, when that
// connection serves s. It reports false otherwise.
func (s *Service) Peer(ctx context.Context) (Answerer, bool) {
	bound, ok := ctx.Value(servingKey{}).(serving)
	if !ok || !slices.Contains(bound.services, s) {
		return nil, false
	}
	return bound.answerer, true
}

// Forward defines a method that passes its params on to callback, refusing
// with conflict when no client serves its service.
func Forward[C Caller, P, R object](callback Callback[P, None, R], description string) Method {
	cb := callback.core
	return Define(cb.name, description, func(ctx context.Context, _ C, params P) (R, error) {
		answer, err := callback.Call(ctx, params, nil)
		switch {
		case errors.Is(err, ErrNotServed):
			err = &Error{Code: CodeConflict, Message: fmt.Sprintf("%s: no client serving %s is connected", cb.name, cb.service.name)}
		case errors.Is(err, ErrAnswererGone), errors.Is(err, ErrUnanswered):
			err = &Error{Code: CodeConflict, Message: fmt.Sprintf("%s: the client serving %s went away before it answered", cb.name, cb.service.name)}
		}
		return answer, err
	})
}
