package connections

import (
	"bytes"
	"encoding/json/jsontext"
	"encoding/json/v2"
	"errors"
	"fmt"
	"math/rand/v2"
	"slices"
	"strconv"
	"strings"
	"testing"
	"unicode/utf16"
)

// ApplyPatch turns base into the event a TagPatch frame carries, as a client
// does, but written apart from the diff, on jsontext's own reading of JSON.
func ApplyPatch(base, patch jsontext.Value) (jsontext.Value, error) {
	var p []jsontext.Value
	if err := json.Unmarshal(patch, &p); err != nil || len(p) == 0 {
		return nil, fmt.Errorf("patch %s isn't an array: %v", patch, err)
	}
	var kind int
	if err := json.Unmarshal(p[0], &kind); err != nil {
		return nil, err
	}
	if kind != 0 && len(base) == 0 {
		return nil, fmt.Errorf("patch %s has nothing to patch", patch)
	}
	switch {
	case kind == 0 && len(p) == 2:
		return p[1], nil
	case kind == 1 && len(p) >= 2 && len(p) <= 4 && base.Kind() == '{':
		return applyObject(base, p)
	case kind == 2 && len(p) >= 3 && len(p) <= 5 && base.Kind() == '[':
		return applyArray(base, p)
	case kind == 3 && len(p) == 4 && base.Kind() == '"':
		return applyString(base, p)
	}
	return nil, fmt.Errorf("patch %s doesn't apply to %.40s", patch, base)
}

type pair struct {
	name  string
	value jsontext.Value
}

func pairs(raw jsontext.Value) ([]pair, error) {
	dec := jsontext.NewDecoder(bytes.NewReader(raw))
	if tok, err := dec.ReadToken(); err != nil || tok.Kind() != '{' {
		return nil, fmt.Errorf("%.40s isn't an object", raw)
	}
	var out []pair
	for dec.PeekKind() != '}' {
		token, err := dec.ReadToken()
		if err != nil {
			return nil, err
		}
		name := token.String()
		value, err := dec.ReadValue()
		if err != nil {
			return nil, err
		}
		out = append(out, pair{name, value.Clone()})
	}
	return out, nil
}

func items(raw jsontext.Value) ([]jsontext.Value, error) {
	var out []jsontext.Value
	err := json.Unmarshal(raw, &out)
	return out, err
}

func applyObject(base jsontext.Value, p []jsontext.Value) (jsontext.Value, error) {
	was, err := pairs(base)
	if err != nil {
		return nil, err
	}
	changes, err := pairs(p[1])
	if err != nil {
		return nil, err
	}
	var removed, order []string
	if len(p) > 2 {
		if err := json.Unmarshal(p[2], &removed); err != nil {
			return nil, err
		}
	}
	values := map[string]jsontext.Value{}
	for _, m := range was {
		values[m.name] = m.value
	}
	if len(p) > 3 {
		if err := json.Unmarshal(p[3], &order); err != nil {
			return nil, err
		}
	} else {
		for _, m := range was {
			if !slices.Contains(removed, m.name) {
				order = append(order, m.name)
			}
		}
		for _, m := range changes {
			if _, had := values[m.name]; !had {
				order = append(order, m.name)
			}
		}
	}
	for _, m := range changes {
		if values[m.name], err = ApplyPatch(values[m.name], m.value); err != nil {
			return nil, err
		}
	}
	out := []byte{'{'}
	for i, name := range order {
		value, ok := values[name]
		if !ok {
			return nil, fmt.Errorf("the order names %q, which the object doesn't have", name)
		}
		if i > 0 {
			out = append(out, ',')
		}
		out, _ = jsontext.AppendQuote(out, name)
		out = append(append(out, ':'), value...)
	}
	return append(out, '}'), nil
}

func applyArray(base jsontext.Value, p []jsontext.Value) (jsontext.Value, error) {
	was, err := items(base)
	if err != nil {
		return nil, err
	}
	var from, n int
	if err := errors.Join(json.Unmarshal(p[1], &from), json.Unmarshal(p[2], &n)); err != nil {
		return nil, err
	}
	if from < 0 || n < 0 || from+n > len(was) {
		return nil, fmt.Errorf("[%d, %d) is outside an array of %d", from, from+n, len(was))
	}
	now := append([]jsontext.Value{}, was[from:from+n]...)
	if len(p) > 3 {
		changes, err := pairs(p[3])
		if err != nil {
			return nil, err
		}
		for _, m := range changes {
			i, err := strconv.Atoi(m.name)
			if err != nil || i < 0 || i >= n {
				return nil, fmt.Errorf("index %q is outside the %d kept", m.name, n)
			}
			if now[i], err = ApplyPatch(now[i], m.value); err != nil {
				return nil, err
			}
		}
	}
	if len(p) > 4 {
		tail, err := items(p[4])
		if err != nil {
			return nil, err
		}
		now = append(now, tail...)
	}
	out := []byte{'['}
	for i, element := range now {
		if i > 0 {
			out = append(out, ',')
		}
		out = append(out, element...)
	}
	return append(out, ']'), nil
}

func applyString(base jsontext.Value, p []jsontext.Value) (jsontext.Value, error) {
	var (
		was, rest string
		from, n   int
	)
	if err := errors.Join(json.Unmarshal(base, &was), json.Unmarshal(p[1], &from), json.Unmarshal(p[2], &n), json.Unmarshal(p[3], &rest)); err != nil {
		return nil, err
	}
	units := utf16.Encode([]rune(was))
	if from < 0 || n < 0 || from+n > len(units) {
		return nil, fmt.Errorf("[%d, %d) is outside a string of %d", from, from+n, len(units))
	}
	kept := units[from : from+n]
	if n > 0 && (kept[0] >= 0xdc00 && kept[0] < 0xe000 || kept[n-1] >= 0xd800 && kept[n-1] < 0xdc00) {
		return nil, fmt.Errorf("[%d, %d) splits a surrogate pair", from, from+n)
	}
	return jsontext.AppendQuote(nil, string(utf16.Decode(kept))+rest)
}

// normal writes raw the one way jsontext writes it, keeping its order.
func normal(t testing.TB, raw []byte) string {
	t.Helper()
	dec := jsontext.NewDecoder(bytes.NewReader(raw))
	var out bytes.Buffer
	enc := jsontext.NewEncoder(&out)
	for {
		tok, err := dec.ReadToken()
		if err != nil {
			break
		}
		if err := enc.WriteToken(tok); err != nil {
			t.Fatal(err)
		}
	}
	return out.String()
}

// roundTrip diffs base and next, and checks the patch rebuilds next byte for
// byte, key order included.
func roundTrip(t *testing.T, base, next string) string {
	t.Helper()
	patch, ok := diffJSON(jsontext.Value(base), jsontext.Value(next))
	if !ok {
		t.Fatalf("diffJSON(%s, %s) failed", base, next)
	}
	if !jsontext.Value(patch).IsValid() {
		t.Fatalf("the patch %s isn't JSON", patch)
	}
	got, err := ApplyPatch(jsontext.Value(base), patch)
	if err != nil {
		t.Fatalf("patch %s on %s: %v", patch, base, err)
	}
	if string(got) != next {
		t.Fatalf("patch %s on\n%s\nmade\n%s\nwant\n%s", patch, base, got, next)
	}
	return string(patch)
}

func TestPatchFormat(t *testing.T) {
	t.Parallel()

	pad := `"p":"` + strings.Repeat("x", 48) + `"`
	long := strings.Repeat("the model writes on and on; ", 4)
	cases := []struct {
		name, base, next, want string
	}{
		{"a changed member", `{"a":1,` + pad + `}`, `{"a":2,` + pad + `}`, `[1,{"a":[0,2]}]`},
		{"a member added last", `{` + pad + `}`, `{` + pad + `,"c":3}`, `[1,{"c":[0,3]}]`},
		{"a member removed", `{"a":1,` + pad + `}`, `{` + pad + `}`, `[1,{},["a"]]`},
		{"members reordered", `{"a":1,` + pad + `}`, `{` + pad + `,"a":1}`, `[1,{},[],["p","a"]]`},
		{"a member added between", `{"a":1,` + pad + `}`, `{"a":1,"b":2,` + pad + `}`, `[1,{"b":[0,2]},[],["a","b","p"]]`},
		{"a member added and one removed", `{"a":1,` + pad + `}`, `{` + pad + `,"b":2}`, `[1,{"b":[0,2]},["a"]]`},
		{"a key written with escapes", `{"a\"b":1,` + pad + `}`, `{"a\"b":2,` + pad + `}`, `[1,{"a\"b":[0,2]}]`},
		{"nothing changed", `{"a":1,` + pad + `}`, `{"a":1,` + pad + `}`, `[1,{}]`},
		{
			"an array appended to",
			`[{"id":"a",` + pad + `},{"id":"b",` + pad + `}]`,
			`[{"id":"a",` + pad + `},{"id":"b",` + pad + `},{"id":"c"}]`,
			`[2,0,2,{},[{"id":"c"}]]`,
		},
		{
			"a window that slid",
			`[{"id":"a",` + pad + `},{"id":"b",` + pad + `},{"id":"c",` + pad + `}]`,
			`[{"id":"b",` + pad + `},{"id":"c",` + pad + `},{"id":"d"}]`,
			`[2,1,2,{},[{"id":"d"}]]`,
		},
		{
			"a window that slid, keyed and changed",
			`[{"key":"a",` + pad + `},{"key":"b","n":1,` + pad + `}]`,
			`[{"key":"b","n":2,` + pad + `}]`,
			`[2,1,1,{"0":[1,{"n":[0,2]}]}]`,
		},
		{
			"an array that shrank",
			`[{"id":"a",` + pad + `},{"id":"b",` + pad + `}]`,
			`[{"id":"a",` + pad + `}]`,
			`[2,0,1]`,
		},
		{
			"strings that slid",
			`["` + long + `1","` + long + `2","` + long + `3"]`,
			`["` + long + `2","` + long + `3","4"]`,
			`[2,1,2,{},["4"]]`,
		},
		{"text that grew", `{"text":"` + long + `"}`, `{"text":"` + long + `more"}`, `[1,{"text":[3,0,112,"more"]}]`},
		{"a tail that slid", `"0123456789` + long + `"`, `"56789` + long + `ab"`, `[3,5,117,"ab"]`},
		{"text with escapes", `"` + long + `\n\"quoted\""`, `"` + long + `\n\"quoted\" and é"`, `[3,0,121," and é"]`},
		{"astral characters count twice", `"😀😀` + long + `"`, `"😀😀` + long + `👍"`, `[3,0,116,"👍"]`},
		{"a tail cut inside an astral character's neighbour", `"é😀` + long + `"`, `"😀` + long + `ü"`, `[3,1,114,"ü"]`},
		{"text changed inside a two-byte character", `"` + long + `é and on"`, `"` + long + `è and on"`, `[3,0,112,"è and on"]`},
		{"a short string is replaced", `{"s":"short",` + pad + `}`, `{"s":"shorter",` + pad + `}`, `[1,{"s":[0,"shorter"]}]`},
		{"a kind that changed is replaced", `{"v":{"a":1},` + pad + `}`, `{"v":[1],` + pad + `}`, `[1,{"v":[0,[1]]}]`},
		{"text with nothing in common is replaced", `"` + long + `"`, `"` + strings.ToUpper(long) + `"`, `[0,"` + strings.ToUpper(long) + `"]`},
		{
			"an array whose every element changed is replaced",
			`{"a":[1,2,3,4,5,6,7,8],` + pad + `}`,
			`{"a":[9,8,7,6,5,4,3,2],` + pad + `}`,
			`[1,{"a":[0,[9,8,7,6,5,4,3,2]]}]`,
		},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			t.Parallel()
			if got := roundTrip(t, c.base, c.next); got != c.want {
				t.Errorf("the patch is\n%s\nwant\n%s", got, c.want)
			}
		})
	}
}

func TestPatchRefusesWhatItCantSplit(t *testing.T) {
	t.Parallel()

	for _, c := range []struct{ base, next string }{
		{`{"a":1,"a":2,"p":"` + strings.Repeat("x", 64) + `"}`, `{"a":3,"p":"` + strings.Repeat("x", 64) + `"}`},
		{`{"a":1,"p":"` + strings.Repeat("x", 64) + `"}`, `{"a":1,"a":2,"p":"` + strings.Repeat("x", 64) + `"}`},
		{`{"a":1`, `{"a":2}`},
		{`"\ud800` + strings.Repeat("x", 64) + `"`, `"\ud800` + strings.Repeat("x", 65) + `"`},
	} {
		patch, ok := diffJSON(jsontext.Value(c.base), jsontext.Value(c.next))
		if want := `[0,` + c.next + `]`; !ok || string(patch) != want {
			t.Errorf("diffJSON(%s, %s) = %s, want %s", c.base, c.next, patch, want)
		}
	}
	if patch, ok := diffJSON(nil, jsontext.Value(`{}`)); ok {
		t.Errorf("diffJSON with no base made %s", patch)
	}
}

// TestPatchRebuildsMutations diffs random snapshots against random changes of
// them, of the kinds a watch's snapshots go through.
func TestPatchRebuildsMutations(t *testing.T) {
	t.Parallel()

	for seed := range uint64(3000) {
		r := rand.New(rand.NewPCG(seed, 7))
		base := randomValue(r, 0)
		next := mutate(r, base, 0)
		b, err := json.Marshal(base)
		if err != nil {
			t.Fatal(err)
		}
		n, err := json.Marshal(next)
		if err != nil {
			t.Fatal(err)
		}
		roundTrip(t, string(b), string(n))
	}
}

// ordered is an object whose members keep their order when marshaled.
type ordered []pair

func (o ordered) MarshalJSONTo(enc *jsontext.Encoder) error {
	if err := enc.WriteToken(jsontext.BeginObject); err != nil {
		return err
	}
	for _, m := range o {
		if err := enc.WriteToken(jsontext.String(m.name)); err != nil {
			return err
		}
		if err := enc.WriteValue(m.value); err != nil {
			return err
		}
	}
	return enc.WriteToken(jsontext.EndObject)
}

var words = []string{"id", "key", "text", "a", "__proto__", "0", "12", "é", "😀", "na\"me", "kind", "items"}

func randomText(r *rand.Rand) string {
	pieces := []string{"plain ", "é", "😀", "\n", "\"", "\\", "日本", " and on ", "\u2028", "<tag>"}
	var b strings.Builder
	for range r.IntN(40) {
		b.WriteString(pieces[r.IntN(len(pieces))])
	}
	return b.String()
}

func randomValue(r *rand.Rand, depth int) any {
	switch k := r.IntN(10); {
	case depth > 3 || k < 2:
		return []any{nil, true, 3, 2.5, "s"}[r.IntN(5)]
	case k < 4:
		return randomText(r)
	case k < 7:
		var o ordered
		if r.IntN(2) == 0 {
			o = append(o, pair{"id", mustJSON("item" + strconv.Itoa(r.IntN(6)))})
		}
		for range r.IntN(5) {
			name := words[r.IntN(len(words))]
			if !has(o, name) {
				o = append(o, pair{name, mustJSON(randomValue(r, depth+1))})
			}
		}
		return o
	default:
		a := make([]any, r.IntN(8))
		for i := range a {
			a[i] = randomValue(r, depth+1)
		}
		return a
	}
}

func has(o ordered, name string) bool {
	return slices.ContainsFunc(o, func(m pair) bool { return m.name == name })
}

func mustJSON(v any) jsontext.Value {
	raw, err := json.Marshal(v)
	if err != nil {
		panic(err)
	}
	return raw
}

func decodeAny(raw jsontext.Value) any {
	switch raw.Kind() {
	case '{':
		members, err := pairs(raw)
		if err != nil {
			panic(err)
		}
		return ordered(members)
	case '[':
		elements, err := items(raw)
		if err != nil {
			panic(err)
		}
		out := make([]any, len(elements))
		for i, e := range elements {
			out[i] = decodeAny(e)
		}
		return out
	case '"':
		var s string
		_ = json.Unmarshal(raw, &s)
		return s
	}
	return raw
}

// mutate changes v the ways snapshots change: text grows or slides, windows
// drop their front and grow at the end, members come, go and move.
func mutate(r *rand.Rand, v any, depth int) any {
	if r.IntN(8) == 0 {
		return randomValue(r, depth)
	}
	switch v := v.(type) {
	case string:
		runes := []rune(v)
		switch r.IntN(3) {
		case 0:
			return v + randomText(r)
		case 1:
			return string(runes[r.IntN(len(runes)+1):]) + randomText(r)
		default:
			return string(runes[:r.IntN(len(runes)+1)]) + randomText(r)
		}
	case ordered:
		out := make(ordered, 0, len(v)+1)
		for _, m := range v {
			switch r.IntN(6) {
			case 0:
				continue
			case 1, 2:
				out = append(out, pair{m.name, mustJSON(mutate(r, decodeAny(m.value), depth+1))})
			default:
				out = append(out, m)
			}
		}
		if r.IntN(3) == 0 {
			if name := words[r.IntN(len(words))]; !has(out, name) {
				at := r.IntN(len(out) + 1)
				out = append(out[:at], append(ordered{{name, mustJSON(randomValue(r, depth+1))}}, out[at:]...)...)
			}
		}
		if len(out) > 1 && r.IntN(5) == 0 {
			i, j := r.IntN(len(out)), r.IntN(len(out))
			out[i], out[j] = out[j], out[i]
		}
		return out
	case []any:
		out := slices.Clone(v[min(r.IntN(3), len(v)):])
		for i := range out {
			if r.IntN(3) == 0 {
				out[i] = mutate(r, out[i], depth+1)
			}
		}
		if r.IntN(4) == 0 && len(out) > 0 {
			out = out[:r.IntN(len(out))]
		}
		for range r.IntN(3) {
			out = append(out, randomValue(r, depth+1))
		}
		return out
	}
	return randomValue(r, depth)
}

// BenchmarkPatchSnapshot diffs a turns.watch-sized snapshot whose live reply
// grew, as each runs.progress makes one.
func BenchmarkPatchSnapshot(b *testing.B) {
	snapshot := func(reply string) []byte {
		turns := make([]map[string]any, 40)
		for i := range turns {
			turns[i] = map[string]any{"id": fmt.Sprintf("entry_%04d", i), "text": strings.Repeat("a message from the owner ", 40), "work": map[string]any{"steps": i, "line": "read server/chats/watch.go"}, "answer": strings.Repeat("the answer goes on ", 100)}
		}
		raw, err := json.Marshal(map[string]any{"chat": map[string]any{"id": "chat_1", "title": "A chat"}, "turns": turns, "live": map[string]any{"run": "run_1", "items": []any{map[string]any{"id": "0", "kind": "text", "text": reply}}}}, json.Deterministic(true))
		if err != nil {
			b.Fatal(err)
		}
		return raw
	}
	reply := strings.Repeat("the reply streams in, ", 700)
	base, next := snapshot(reply), snapshot(reply+"and grows.")
	b.SetBytes(int64(len(next)))
	b.ReportAllocs()
	for b.Loop() {
		if patch, _ := diffJSON(base, next); len(patch) > 200 {
			b.Fatalf("the patch is %d bytes", len(patch))
		}
	}
}
