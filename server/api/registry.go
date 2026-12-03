package api

import (
	"cmp"
	"context"
	"encoding/json/jsontext"
	"errors"
	"fmt"
	"slices"
)

// Manifest describes the API to whoever has to call it: how a call travels,
// who the callers are, what the error codes mean, and every method.
type Manifest struct {
	Control string         `json:"control"`
	Callers []CallerSchema `json:"callers"`
	Errors  []ErrorSchema  `json:"errors"`
	Methods []MethodSchema `json:"methods"`
}

const control = `GET /api/control on a caller's socket opens a WebSocket. Send {"type":"request","id":"…","method":"…","params":{…}}; the id is yours to choose and must not be in use by a request still running on the connection. A method with events answers with any number of {"type":"event","id":"…","event":{…}} frames first. Every request ends with one {"type":"response","id":"…"} frame carrying either "result" or "error":{"code":"…","message":"…"}. Send {"type":"cancel","id":"…"} to end a running request; it answers with the error canceled. Closing the connection cancels its requests.`

type Registry struct {
	methods  map[string]Method
	manifest Manifest
}

func NewRegistry(methods ...Method) (*Registry, error) {
	r := &Registry{
		methods:  make(map[string]Method, len(methods)),
		manifest: Manifest{Control: control, Callers: callersFor[Caller](), Errors: codes, Methods: make([]MethodSchema, 0, len(methods))},
	}

	var problems []error

	for _, m := range methods {
		name := m.schema.Name

		if m.err != nil {
			problems = append(problems, m.err)
		}

		if _, duplicate := r.methods[name]; duplicate {
			problems = append(problems, fmt.Errorf("method %q: defined more than once", name))
		}

		r.methods[name] = m
		r.manifest.Methods = append(r.manifest.Methods, m.schema)
	}

	if err := errors.Join(problems...); err != nil {
		return nil, err
	}

	slices.SortFunc(r.manifest.Methods, func(a, b MethodSchema) int {
		return cmp.Compare(a.Name, b.Name)
	})

	return r, nil
}

func (r *Registry) Manifest() Manifest {
	return r.manifest
}

func (r *Registry) Call(ctx context.Context, caller Caller, name string, params jsontext.Value, emit func(jsontext.Value) error) (jsontext.Value, error) {
	m, ok := r.methods[name]
	if !ok {
		return nil, &Error{Code: CodeNotFound, Message: fmt.Sprintf("unknown method %q", name)}
	}

	if len(params) == 0 || params.Kind() == 'n' {
		params = jsontext.Value("{}")
	}

	result, err := m.call(ctx, caller, params, emit)
	if err != nil {
		if apiErr, ok := errors.AsType[*Error](err); ok {
			return nil, apiErr
		}

		if errors.Is(context.Cause(ctx), ErrStopping) {
			return nil, &Error{Code: CodeCanceled, Message: name + " ended early because the server is stopping"}
		}

		if errors.Is(err, context.Canceled) {
			return nil, &Error{Code: CodeCanceled, Message: name + " was canceled before it finished"}
		}

		return nil, &Error{Code: CodeInternal, Message: fmt.Sprintf("%s: %v", name, err)}
	}

	return result, nil
}
