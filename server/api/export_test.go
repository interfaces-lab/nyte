package api

import (
	"encoding/json/jsontext"
	"encoding/json/v2"
	"maps"
	"reflect"
	"slices"
)

// MethodNames lists the registry's methods, sorted.
func (r *Registry) MethodNames() []string {
	return slices.Sorted(maps.Keys(r.methods))
}

// DecodeBothWays decodes raw as the params of the method name two ways: the
// way a call does, and the way the schema says to, where the closed schema
// validates it and a strict decode takes it. Each answer is the decoded
// params, or nil where that way refused them.
func (r *Registry) DecodeBothWays(name string, raw jsontext.Value) (called, schema any) {
	mc := r.methods[name]
	if dst := reflect.New(mc.paramsType); mc.decode(raw, dst.Interface()) == nil {
		called = dst.Elem().Interface()
	}

	_, accepts, err := resolvedClosedFor(mc.paramsType)
	if err != nil {
		panic(err)
	}
	var instance any
	if json.Unmarshal(raw, &instance) != nil || accepts.Validate(instance) != nil {
		return called, nil
	}
	if dst := reflect.New(mc.paramsType); json.Unmarshal(raw, dst.Interface(), json.RejectUnknownMembers(true)) == nil {
		schema = dst.Elem().Interface()
	}
	return called, schema
}
