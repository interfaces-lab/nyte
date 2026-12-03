// Package api is the server's method registry.
//
// A module defines its methods with Define or Stream. The registry checks who
// is calling and what they sent, runs the method, and describes every method
// in a manifest that clients and engines can read.
package api

import (
	"context"
	"encoding/json/jsontext"
	"encoding/json/v2"
	"errors"
	"fmt"
	"maps"
	"slices"
	"strings"

	"github.com/google/jsonschema-go/jsonschema"
)

const nameCharacters = "abcdefghijklmnopqrstuvwxyz0123456789_"

// Object marks a struct as a method's params, events or result. Every such
// struct embeds it, which is how Define refuses anything that wouldn't travel
// as a JSON object.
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
}

type Method struct {
	schema MethodSchema
	call   func(context.Context, Caller, jsontext.Value, func(jsontext.Value) error) (jsontext.Value, error)
	err    error
}

// Define makes a method that answers once. C says who may call it: Owner,
// Engine, or Caller for either.
func Define[C Caller, P, R object](name, description string, handle func(context.Context, C, P) (R, error)) Method {
	return define(name, description, nil, nil, func(ctx context.Context, caller C, params P, _ func(None) error) (R, error) {
		return handle(ctx, caller, params)
	})
}

// Stream makes a method that sends events before it answers. It stays open
// for as long as its handler runs, and ends when the handler returns or its
// context is canceled.
func Stream[C Caller, P, E, R object](name, description string, handle func(context.Context, C, P, func(E) error) (R, error)) Method {
	events, err := openSchemaFor[E]()

	return define(name, description, events, err, handle)
}

func define[C Caller, P, E, R object](name, description string, events *jsonschema.Schema, eventsErr error, handle func(context.Context, C, P, func(E) error) (R, error)) Method {
	params, paramsErr := schemaFor[P]()
	result, resultErr := openSchemaFor[R]()

	var resolved *jsonschema.Resolved

	if paramsErr == nil {
		resolved, paramsErr = params.Resolve(nil)
	}

	allowed := callersFor[C]()

	m := Method{
		schema: MethodSchema{Name: name, Description: description, Params: params, Events: events, Result: result},
		err:    definitionProblems(name, description, paramsErr, eventsErr, resultErr),
	}

	for _, caller := range allowed {
		m.schema.Callers = append(m.schema.Callers, caller.Name)
	}

	if m.err != nil {
		return m
	}

	m.call = func(ctx context.Context, caller Caller, raw jsontext.Value, emit func(jsontext.Value) error) (jsontext.Value, error) {
		typed, ok := caller.(C)
		if !ok || !slices.Contains(m.schema.Callers, caller.schema().Name) {
			return nil, &Error{Code: CodeDenied, Message: denial(name, allowed, caller)}
		}

		var instance any

		if err := json.Unmarshal(raw, &instance); err != nil {
			return nil, &Error{Code: CodeBadRequest, Message: fmt.Sprintf("%s: params aren't JSON: %v", name, err)}
		}

		// The schema would refuse an unknown param too, but only by saying the
		// object is invalid. A misspelled name is the common mistake, so it
		// gets a message that names it and lists what the method takes.
		if unknown := unknownParams(params, instance); len(unknown) > 0 {
			return nil, &Error{Code: CodeBadRequest, Message: fmt.Sprintf("%s takes no param %s; %s", name, quoted(unknown), takes(params))}
		}

		if err := resolved.Validate(instance); err != nil {
			return nil, &Error{Code: CodeBadRequest, Message: fmt.Sprintf("%s: %v", name, err)}
		}

		var input P

		if err := json.Unmarshal(raw, &input); err != nil {
			if semantic, ok := errors.AsType[*json.SemanticError](err); ok && semantic.Err != nil {
				return nil, &Error{Code: CodeBadRequest, Message: fmt.Sprintf("%s: %s: %v", name, semantic.JSONPointer, semantic.Err)}
			}

			return nil, &Error{Code: CodeBadRequest, Message: fmt.Sprintf("%s: %v", name, err)}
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

		return json.Marshal(output)
	}

	return m
}

func denial(name string, allowed []CallerSchema, caller Caller) string {
	roles := make([]string, len(allowed))

	for i, caller := range allowed {
		roles[i] = caller.Description
	}

	message := name + " is only for " + strings.Join(roles, " and ")

	if len(allowed) != 1 || allowed[0].Socket == "" {
		return message
	}

	message += ": call it on " + allowed[0].Socket

	if here := caller.schema().Socket; here != "" {
		message += ", not " + here
	}

	return message
}

func unknownParams(schema *jsonschema.Schema, instance any) []string {
	given, ok := instance.(map[string]any)
	if !ok {
		return nil
	}

	unknown := slices.DeleteFunc(slices.Collect(maps.Keys(given)), func(name string) bool {
		_, known := schema.Properties[name]

		return known
	})

	slices.Sort(unknown)

	return unknown
}

func takes(schema *jsonschema.Schema) string {
	if len(schema.Properties) == 0 {
		return "it takes none"
	}

	return "it takes " + strings.Join(slices.Sorted(maps.Keys(schema.Properties)), ", ")
}

func quoted(names []string) string {
	quotes := make([]string, len(names))

	for i, name := range names {
		quotes[i] = fmt.Sprintf("%q", name)
	}

	return strings.Join(quotes, ", ")
}

// withoutNull drops "null" from the types the generator gives a pointer or an
// optional field. The API never sends null: an absent value is left out.
func withoutNull(schema *jsonschema.Schema) {
	eachSchema(schema, func(s *jsonschema.Schema) {
		if types := slices.DeleteFunc(slices.Clone(s.Types), func(name string) bool { return name == "null" }); len(types) == 1 {
			s.Type, s.Types = types[0], nil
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

func definitionProblems(name, description string, paramsErr, eventsErr, resultErr error) error {
	var problems []error

	if !validName(name) {
		problems = append(problems, fmt.Errorf("method %q: name must be two or more dot-separated parts of lowercase letters, digits and underscores, each starting with a letter, like chats.list", name))
	}

	if description == "" {
		problems = append(problems, fmt.Errorf("method %q: description is empty", name))
	}

	if paramsErr != nil {
		problems = append(problems, fmt.Errorf("method %q: params: %w", name, paramsErr))
	}

	if eventsErr != nil {
		problems = append(problems, fmt.Errorf("method %q: events: %w", name, eventsErr))
	}

	if resultErr != nil {
		problems = append(problems, fmt.Errorf("method %q: result: %w", name, resultErr))
	}

	return errors.Join(problems...)
}

func validName(name string) bool {
	if !strings.Contains(name, ".") {
		return false
	}

	for part := range strings.SplitSeq(name, ".") {
		if part == "" || part[0] < 'a' || part[0] > 'z' || strings.Trim(part, nameCharacters) != "" {
			return false
		}
	}

	return true
}
