package api

import (
	"bytes"
	"encoding/json/jsontext"
	"encoding/json/v2"
	"reflect"
	"strings"
	"sync"
	"unsafe"
)

// valueDiffer writes the patch between two values of one type without writing
// either as JSON: what they share in memory costs a comparison, so a snapshot
// made from the last one's parts costs what changed in it.
type valueDiffer struct {
	differ
	err error
}

func diffValues[T any](was, now *T) (patch jsontext.Value, changed bool, err error) {
	d := valueDiffer{}
	changed = d.value(reflect.ValueOf(was).Elem(), reflect.ValueOf(now).Elem())
	return d.out, changed, d.err
}

// shape is how json writes a type: field by field, element by element, or, for
// one that writes itself, whole.
type shape struct {
	fields []field
	id     int
	whole  bool
}

type field struct {
	index    int
	key      string
	omitzero bool
}

var shapes sync.Map

func shapeOf(t reflect.Type) *shape {
	if known, ok := shapes.Load(t); ok {
		return known.(*shape)
	}
	s := &shape{id: -1}
	switch t.Kind() {
	case reflect.Struct:
		for f := range t.Fields() {
			name, options, _ := strings.Cut(f.Tag.Get("json"), ",")
			switch {
			case f.Type.Size() == 0 || !f.IsExported() || name == "-":
				continue
			case f.Anonymous || name == "" || options != "" && options != "omitzero":
				s.whole = true
				continue
			}
			key, _ := jsontext.AppendQuote(nil, name)
			if s.id < 0 && (name == "id" || name == "key") {
				s.id = f.Index[0]
			}
			s.fields = append(s.fields, field{index: f.Index[0], key: string(key), omitzero: options != ""})
		}
	case reflect.Slice:
		s.whole = t.Elem().Kind() == reflect.Uint8
	case reflect.String, reflect.Pointer:
	default:
		s.whole = true
	}
	s.whole = s.whole || writesItself(t) || writesItself(reflect.PointerTo(t))
	shapes.Store(t, s)
	return s
}

func writesItself(t reflect.Type) bool {
	for _, method := range []string{"MarshalJSON", "MarshalJSONTo", "MarshalText", "AppendText"} {
		if _, ok := t.MethodByName(method); ok {
			return true
		}
	}
	return false
}

func shared(was, now reflect.Value) bool {
	size := was.Type().Size()
	return bytes.Equal(unsafe.Slice((*byte)(unsafe.Pointer(was.UnsafeAddr())), size), unsafe.Slice((*byte)(unsafe.Pointer(now.UnsafeAddr())), size)) //nolint:gosec // G103: two values of one type with the same bytes are equal.
}

func (d *valueDiffer) value(was, now reflect.Value) (changed bool) {
	if shared(was, now) {
		return false
	}
	s := shapeOf(was.Type())
	switch kind := was.Kind(); {
	case s.whole:
		before, after := d.marshal(was), d.marshal(now)
		if d.err != nil || bytes.Equal(before, after) {
			return false
		}
		d.diff(before, after, 0)
		return true
	case kind == reflect.Struct:
		return d.fields(s, was, now)
	case kind == reflect.Slice:
		return d.slice(was, now)
	case kind == reflect.String:
		before, after := was.String(), now.String()
		if before == after {
			return false
		}
		start := len(d.out)
		patched := len(after) >= patchString && d.text(unsafe.Slice(unsafe.StringData(before), len(before)), unsafe.Slice(unsafe.StringData(after), len(after))) //nolint:gosec // G103: text only reads them.
		if !patched || len(d.out)-start > len(after) {
			d.out = d.out[:start]
			d.whole(now)
		}
		return true
	case was.IsNil() || now.IsNil():
		d.whole(now)
		return true
	default:
		return d.value(was.Elem(), now.Elem())
	}
}

func (d *valueDiffer) marshal(v reflect.Value) []byte {
	raw, err := json.Marshal(v.Addr().Interface(), json.Deterministic(true))
	if err != nil && d.err == nil {
		d.err = err
	}
	return raw
}

func (d *valueDiffer) whole(v reflect.Value) {
	d.out = append(append(append(d.out, "[0,"...), d.marshal(v)...), ']')
}

func (d *valueDiffer) fields(s *shape, was, now reflect.Value) (changed bool) {
	start := len(d.out)
	d.out = append(d.out, "[1,{"...)
	var removed []string
	added, ordered := false, true
	for _, f := range s.fields {
		before, after := was.Field(f.index), now.Field(f.index)
		had, has := !f.omitzero || !before.IsZero(), !f.omitzero || !after.IsZero()
		switch {
		case !has:
			if had {
				removed = append(removed, f.key)
			}
			continue
		case !had:
			added = true
		case added:
			ordered = false
		}
		mark := len(d.out)
		if changed {
			d.out = append(d.out, ',')
		}
		d.out = append(append(d.out, f.key...), ':')
		if !had {
			d.whole(after)
		} else if !d.value(before, after) {
			d.out = d.out[:mark]
			continue
		}
		changed = true
	}
	d.out = append(d.out, '}')
	if removed != nil || !ordered {
		d.out = append(append(append(d.out, ",["...), strings.Join(removed, ",")...), ']')
	}
	if !ordered {
		var order []string
		for _, f := range s.fields {
			if !f.omitzero || !now.Field(f.index).IsZero() {
				order = append(order, f.key)
			}
		}
		d.out = append(append(append(d.out, ",["...), strings.Join(order, ",")...), ']')
	}
	d.out = append(d.out, ']')
	if !changed && removed == nil {
		d.out = d.out[:start]
		return false
	}
	return true
}

func (d *valueDiffer) slice(was, now reflect.Value) (changed bool) {
	element := was.Type().Elem()
	pointers := element.Kind() == reflect.Pointer
	if pointers {
		element = element.Elem()
	}
	id := shapeOf(element).id
	from, kept := align(was.Len(), now.Len(), func(i, j int) match {
		before, after := was.Index(i), now.Index(j)
		switch {
		case shared(before, after), before.Comparable() && after.Comparable() && before.Equal(after):
			return alike
		case id < 0:
			return unnamed
		}
		if pointers {
			before, after = before.Elem(), after.Elem()
		}
		if before.Field(id).Equal(after.Field(id)) {
			return alike
		}
		return different
	})
	return d.elements(from, kept, was.Len(), now.Len(), func(i int) bool {
		return d.value(was.Index(from+i), now.Index(i))
	}, func(i int) { d.out = append(d.out, d.marshal(now.Index(i))...) })
}
