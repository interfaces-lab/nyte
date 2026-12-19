package nytetest

import (
	"bytes"
	jsonv1 "encoding/json"
	"encoding/json/jsontext"
	"encoding/json/v2"
	"fmt"
	"maps"
	"reflect"
	"slices"
	"strconv"
	"strings"
	"sync"
	"testing"
)

// JSON is a decoded answer or event to assert on, fluently:
//
//	read.Equals("chat.title", "Plans").
//		Count("turns", 1).
//		Each("runs", func(run *nytetest.JSON) { run.Equals("status", "completed") })
//
// Paths use dots, such as "runs.0.status", with lists counted from 0, and ""
// is the value itself. Inside Scope and Each, paths start at the scoped value. A
// failure names the path that didn't match and what was there.
type JSON struct {
	t    testing.TB
	name string
	raw  jsontext.Value
	tree func() any
	path string
}

// NewJSON returns raw to assert on. name says what raw is in a failure, such
// as "chats.read's answer". raw is decoded on first use, and a failure to
// decode fails the test.
func NewJSON(tb testing.TB, name string, raw jsontext.Value) *JSON {
	tb.Helper()

	return &JSON{t: tb, name: name, raw: raw, tree: sync.OnceValue(func() any {
		if len(raw) == 0 {
			return nil
		}
		// Keep all digits of integer wire values, including terminal epochs.
		decoder := jsonv1.NewDecoder(bytes.NewReader(raw))
		decoder.UseNumber()
		var value any
		if err := decoder.Decode(&value); err != nil {
			tb.Fatalf("%s is %s, which isn't JSON: %v", name, raw, err)
		}
		return value
	})}
}

// Has fails the test unless path holds a value, which can be null.
func (j *JSON) Has(path string) *JSON {
	j.t.Helper()
	j.expect(path)

	return j
}

// Missing fails the test if path holds a value.
func (j *JSON) Missing(path string) *JSON {
	j.t.Helper()

	if got, found := at(j.tree(), path); found {
		j.t.Errorf("want nothing at %s, but it's %s", j.where(path), encode(got))
	}

	return j
}

// Equals fails the test unless the value at path is want once both are
// written as JSON. Keys can come in any order, but lists keep theirs.
func (j *JSON) Equals(path string, want any) *JSON {
	j.t.Helper()

	got, found := j.expect(path)
	if !found {
		return j
	}

	if normal := normalize(j.t, want); !reflect.DeepEqual(got, normal) {
		j.t.Errorf("want %s to be %s, but it's %s", j.where(path), encode(normal), encode(got))
	}

	return j
}

// Count fails the test unless the list or object at path has n items.
func (j *JSON) Count(path string, n int) *JSON {
	j.t.Helper()

	if items, ok := j.items(path); ok && len(items) != n {
		j.t.Errorf("want %s to have %d items, but it has %d: %s", j.where(path), n, len(items), encode(j.get(path)))
	}

	return j
}

// Where fails the test unless the value at path reads as a T that passes
// check.
func (j *JSON) Where[T any](path string, check func(T) bool) *JSON {
	j.t.Helper()

	got, found := j.expect(path)
	if !found {
		return j
	}

	if !check(j.Decode[T](path)) {
		j.t.Errorf("%s is %s, which fails the check", j.where(path), encode(got))
	}

	return j
}

// Scope runs assert on the value at path, with paths starting there.
func (j *JSON) Scope(path string, assert func(*JSON)) *JSON {
	j.t.Helper()

	if got, found := j.expect(path); found {
		assert(&JSON{t: j.t, name: j.name, tree: func() any { return got }, path: join(j.path, path)})
	}

	return j
}

// Each runs assert on every item of the list or object at path, and fails the
// test when it has none.
func (j *JSON) Each(path string, assert func(*JSON)) *JSON {
	j.t.Helper()

	items, ok := j.items(path)
	if ok && len(items) == 0 {
		j.t.Errorf("want %s to have an item, but it's empty", j.where(path))
	}

	for _, item := range items {
		j.Scope(join(path, item), assert)
	}

	return j
}

// String returns the string at path, failing the test when it isn't one.
func (j *JSON) String(path string) string {
	j.t.Helper()

	return j.Decode[string](path)
}

// Decode returns the value at path as a T, failing the test when it doesn't
// fit one. The path "" decodes the whole value.
func (j *JSON) Decode[T any](path string) T {
	j.t.Helper()

	var decoded T

	if path == "" && len(j.raw) > 0 {
		if err := json.Unmarshal(j.raw, &decoded); err != nil {
			j.t.Fatalf("%s is %s, which doesn't read as %s: %v", j.name, j.raw, reflect.TypeFor[T](), err)
		}

		return decoded
	}

	if got, found := j.expect(path); found {
		if err := json.Unmarshal(j.Raw(path), &decoded); err != nil {
			j.t.Fatalf("%s is %s, which doesn't read as %s: %v", j.where(path), encode(got), reflect.TypeFor[T](), err)
		}
	}

	return decoded
}

// Raw returns the value at path written as JSON, with its keys sorted.
func (j *JSON) Raw(path string) jsontext.Value {
	j.t.Helper()

	encoded, err := json.Marshal(j.get(path), json.Deterministic(true))
	if err != nil {
		j.t.Fatal(err)
	}

	return encoded
}

func (j *JSON) get(path string) any {
	j.t.Helper()

	got, _ := at(j.tree(), path)

	return got
}

// expect returns the value at path, failing the test when there is none.
func (j *JSON) expect(path string) (any, bool) {
	j.t.Helper()

	got, found := at(j.tree(), path)
	if !found {
		j.t.Fatalf("want a value at %s, but there is none in %s", j.where(path), encode(j.tree()))
	}

	return got, found
}

// items returns the keys of the list or object at path: indexes for a list,
// sorted names for an object. It fails the test for any other value.
func (j *JSON) items(path string) ([]string, bool) {
	j.t.Helper()

	got, found := j.expect(path)
	if !found {
		return nil, false
	}

	switch got := got.(type) {
	case []any:
		keys := make([]string, len(got))
		for i := range got {
			keys[i] = strconv.Itoa(i)
		}

		return keys, true
	case map[string]any:
		return slices.Sorted(maps.Keys(got)), true
	}

	j.t.Errorf("want %s to be a list or an object, but it's %s", j.where(path), encode(got))

	return nil, false
}

// where names path for a failure message, as a full path in j's name.
func (j *JSON) where(path string) string {
	if full := join(j.path, path); full != "" {
		return fmt.Sprintf("%q in %s", full, j.name)
	}

	return j.name
}

// at returns the value at a dotted path in value, and whether there is one.
func at(value any, path string) (any, bool) {
	if path == "" {
		return value, true
	}

	for key := range strings.SplitSeq(path, ".") {
		switch v := value.(type) {
		case map[string]any:
			next, ok := v[key]
			if !ok {
				return nil, false
			}

			value = next
		case []any:
			i, err := strconv.Atoi(key)
			if err != nil || i < 0 || i >= len(v) {
				return nil, false
			}

			value = v[i]
		default:
			return nil, false
		}
	}

	return value, true
}

func join(path, key string) string {
	switch {
	case path == "":
		return key
	case key == "":
		return path
	}

	return path + "." + key
}

// normalize returns value as decoded JSON, the form an answer takes, so the
// two compare with reflect.DeepEqual.
func normalize(tb testing.TB, value any) any {
	tb.Helper()

	encoded, err := json.Marshal(value)
	if err != nil {
		tb.Fatalf("%#v isn't JSON: %v", value, err)
	}

	return NewJSON(tb, "expected value", encoded).tree()
}

// encode writes value as JSON with sorted keys, for a failure message.
func encode(value any) string {
	encoded, err := json.Marshal(value, json.Deterministic(true))
	if err != nil {
		return fmt.Sprintf("%#v", value)
	}

	return string(encoded)
}
