package api_test

import (
	"context"
	"encoding/json/jsontext"
	"encoding/json/v2"
	"strings"
	"testing"

	"github.com/interfaces-lab/nyte/server/api"
)

type sayParams struct {
	api.Object

	Text  string `json:"text"`
	Times int    `json:"times,omitzero"`
}

type said struct {
	api.Object

	Text string `json:"text"`
}

func say(_ context.Context, _ api.Owner, p sayParams) (said, error) {
	return said{Text: p.Text}, nil
}

func repeat(ctx context.Context, _ api.Engine, p sayParams, emit func(said) error) (said, error) {
	for range p.Times {
		if err := emit(said{Text: p.Text}); err != nil {
			return said{}, err
		}
	}

	<-ctx.Done()

	return said{}, ctx.Err()
}

func registry(t *testing.T) *api.Registry {
	t.Helper()

	return api.NewRegistry(
		api.Define("test.say", "Say it back.", say),
		api.Stream("test.repeat", "Say it back several times, then wait.", repeat),
		api.Define("test.who", "Answer anyone.", func(context.Context, api.Caller, api.None) (api.None, error) { return api.None{}, nil }),
	)
}

func TestParamsAreChecked(t *testing.T) {
	t.Parallel()

	cases := []struct {
		name    string
		params  string
		code    api.Code
		message string
	}{
		{name: "the declared params", params: `{"text":"hi","times":2}`},
		{name: "an optional param left out", params: `{"text":"hi"}`},
		{name: "several unknown params", params: `{"text":"hi","b":1,"a":2}`, code: api.CodeBadRequest, message: `test.say takes no param "a", "b"; it takes text, times`},
		{name: "a required param left out", params: `{}`, code: api.CodeBadRequest, message: "text"},
		{name: "a param of the wrong type", params: `{"text":1}`, code: api.CodeBadRequest, message: "text"},
		{name: "params that aren't an object", params: `["hi"]`, code: api.CodeBadRequest, message: "test.say"},
	}

	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			t.Parallel()

			_, refused := registry(t).Call(t.Context(), api.Owner{}, "test.say", jsontext.Value(c.params), nil)

			switch {
			case c.code == "" && refused != nil:
				t.Errorf("%s was refused: %v", c.params, refused)
			case c.code != "" && (refused == nil || refused.Code != c.code || !strings.Contains(refused.Message, c.message)):
				t.Errorf("%s answered %v, want %s mentioning %q", c.params, refused, c.code, c.message)
			}
		})
	}
}

func TestCallersAreChecked(t *testing.T) {
	t.Parallel()

	cases := []struct {
		method string
		params string
		caller api.Caller
		denied string
	}{
		{method: "test.say", params: `{"text":"hi"}`, caller: api.Owner{}},
		{method: "test.say", params: `{"text":"hi"}`, caller: api.Engine{}, denied: "test.say is only for the server's owner: call it on nyte.sock, not engine.sock"},
		{method: "test.repeat", params: `{"text":"hi"}`, caller: api.Owner{}, denied: "test.repeat is only for the agent engine: call it on engine.sock, not nyte.sock"},
		{method: "test.who", caller: api.Owner{}},
		{method: "test.who", caller: api.Engine{}},
		{method: "test.who", caller: api.Stranger{}, denied: "test.who is only for the server's owner: call it on nyte.sock, not the tailnet"},
		{method: "test.say", params: `{"text":"hi"}`, caller: api.Stranger{}, denied: "test.say is only for the server's owner: call it on nyte.sock, not the tailnet"},
	}

	for _, c := range cases {
		_, refused := registry(t).Call(t.Context(), c.caller, c.method, jsontext.Value(c.params), nil)

		switch {
		case c.denied == "" && refused != nil:
			t.Errorf("%s as %T was refused: %v", c.method, c.caller, refused)
		case c.denied != "" && (refused == nil || refused.Code != api.CodeDenied || refused.Message != c.denied):
			t.Errorf("%s as %T answered %v, want denied: %s", c.method, c.caller, refused, c.denied)
		}
	}
}

func TestManifestKeepsParamsClosedAndResultsOpen(t *testing.T) {
	t.Parallel()

	encoded, err := json.Marshal(registry(t).Manifest())
	if err != nil {
		t.Fatal(err)
	}

	var manifest struct {
		Methods map[string]struct {
			Parts struct {
				Params struct {
					AdditionalProperties *bool `json:"additionalProperties"`
				} `json:"params"`
				Events *struct{} `json:"events"`
				Result struct {
					AdditionalProperties *bool `json:"additionalProperties"`
				} `json:"result"`
			} `json:"properties"`
		} `json:"properties"`
		Required []string `json:"required"`
	}

	if err := json.Unmarshal(encoded, &manifest); err != nil {
		t.Fatal(err)
	}

	cases := []struct {
		name    string
		streams bool
	}{
		{"test.repeat", true},
		{"test.say", false},
		{"test.who", false},
	}

	if len(manifest.Methods) != len(cases) {
		t.Fatalf("the manifest lists %d methods, want %d", len(manifest.Methods), len(cases))
	}

	for i, c := range cases {
		got := manifest.Methods[c.name].Parts

		if manifest.Required[i] != c.name || (got.Events != nil) != c.streams {
			t.Errorf("method %d is %s, events %t; want %s in name order, events %t", i, manifest.Required[i], got.Events != nil, c.name, c.streams)
		}

		if closed := got.Params.AdditionalProperties; closed == nil || *closed {
			t.Errorf("%s doesn't say its params take nothing else", c.name)
		}

		if got.Result.AdditionalProperties != nil {
			t.Errorf("%s says its result can't grow", c.name)
		}
	}
}

// Label and Note are exported, which is what gives each a definition of its
// own in the manifest. Titled is only ever embedded, so its field is Note's.
type Label struct {
	Name string `json:"name"`
}

type Titled struct {
	Title string `json:"title,omitzero"`
}

type Note struct {
	Titled

	Text   string  `json:"text"`
	Labels []Label `json:"labels"`
	Pinned *Label  `json:"pinned,omitzero"`
}

type noteParams struct {
	api.Object

	Note Note `json:"note"`
}

type noted struct {
	api.Object

	Note   Note   `json:"note"`
	Others []Note `json:"others"`
}

func notes(t *testing.T) *api.Registry {
	t.Helper()

	return api.NewRegistry(
		api.Define("test.note", "Keep a note.", func(_ context.Context, _ api.Owner, p noteParams) (noted, error) {
			return noted{Note: p.Note, Others: []Note{}}, nil
		}),
		api.Define("test.who", "Answer anyone.", func(context.Context, api.Caller, api.None) (api.None, error) { return api.None{}, nil }),
	)
}

func TestManifestDefinesANamedTypeOnce(t *testing.T) {
	t.Parallel()

	encoded, err := json.Marshal(notes(t).Manifest())
	if err != nil {
		t.Fatal(err)
	}

	var manifest struct {
		Methods map[string]struct {
			Parts struct {
				Params jsontext.Value `json:"params"`
				Result jsontext.Value `json:"result"`
			} `json:"properties"`
		} `json:"properties"`
		Defs map[string]jsontext.Value `json:"$defs"`
	}

	if err := json.Unmarshal(encoded, &manifest); err != nil {
		t.Fatal(err)
	}

	cases := []struct {
		name string
		got  jsontext.Value
		want string
	}{
		{"the params of test.note", manifest.Methods["test.note"].Parts.Params, `{"type":"object","properties":{"note":{"$ref":"#/$defs/api_test.Note"}},"required":["note"],"additionalProperties":false}`},
		{"the result of test.note", manifest.Methods["test.note"].Parts.Result, `{"type":"object","properties":{"note":{"$ref":"#/$defs/api_test.Note"},"others":{"type":"array","items":{"$ref":"#/$defs/api_test.Note"}}},"required":["note","others"]}`},
		{"api_test.Note", manifest.Defs["api_test.Note"], `{"type":"object","properties":{"title":{"type":"string"},"text":{"type":"string"},"labels":{"type":"array","items":{"$ref":"#/$defs/api_test.Label"}},"pinned":{"$ref":"#/$defs/api_test.Label"}},"required":["text","labels"]}`},
		{"api_test.Label", manifest.Defs["api_test.Label"], `{"type":"object","properties":{"name":{"type":"string"}},"required":["name"]}`},
	}

	for _, c := range cases {
		if string(c.got) != c.want {
			t.Errorf("%s is\n%s\nwant\n%s", c.name, c.got, c.want)
		}
	}

	if len(manifest.Defs) != 2 {
		t.Errorf("the manifest defines %d types, want Label and Note alone", len(manifest.Defs))
	}
}

// A definition is listed open, because results share it. A request is still
// checked against the closed shape.
func TestAFieldNobodyDeclaredIsRefusedInsideANamedType(t *testing.T) {
	t.Parallel()

	_, refused := notes(t).Call(t.Context(), api.Owner{}, "test.note", jsontext.Value(`{"note":{"text":"hi","labels":[{"name":"a","color":"red"}]}}`), nil)

	if refused == nil || refused.Code != api.CodeBadRequest || !strings.Contains(refused.Message, "color") {
		t.Errorf("a label with a color answered %v, want %s mentioning color", refused, api.CodeBadRequest)
	}
}

func TestAMethodSaysWhetherItRepeatsAndWaitsItsTurn(t *testing.T) {
	t.Parallel()

	answer := func(context.Context, api.Owner, api.None) (api.None, error) { return api.None{}, nil }
	registry := api.NewRegistry(
		api.Define("test.write", "Write.", answer, api.Repeatable, api.Ordered),
		api.Define("test.read", "Read.", answer, api.Repeatable),
		api.Define("test.once", "Once.", answer),
	)

	raw, err := json.Marshal(registry.Manifest())
	if err != nil {
		t.Fatal(err)
	}

	var manifest struct {
		Properties map[string]map[string]any `json:"properties"`
	}

	if err := json.Unmarshal(raw, &manifest); err != nil {
		t.Fatal(err)
	}

	for name, want := range map[string][2]any{"test.write": {true, true}, "test.read": {true, nil}, "test.once": {nil, nil}} {
		got := [2]any{manifest.Properties[name]["repeatable"], manifest.Properties[name]["ordered"]}
		if got != want {
			t.Errorf("%s says repeatable and ordered %v in the manifest, want %v", name, got, want)
		}
	}

	if !registry.Ordered("test.write") || registry.Ordered("test.read") {
		t.Errorf("Ordered says test.write %v and test.read %v, want true and false", registry.Ordered("test.write"), registry.Ordered("test.read"))
	}

	defer func() {
		if recover() == nil {
			t.Error("an ordered stream was defined, want a panic: it would hold every ordered call after it")
		}
	}()

	api.Stream("test.follow", "Follow.", func(context.Context, api.Owner, api.None, func(api.None) error) (api.None, error) {
		return api.None{}, nil
	}, api.Ordered)
}

func TestALocalMethodRefusesTheOwnerOnAnotherDevice(t *testing.T) {
	t.Parallel()

	answer := func(context.Context, api.Owner, api.None) (api.None, error) { return api.None{}, nil }
	registry := api.NewRegistry(api.Define("test.stop", "Stop.", answer, api.Local), api.Define("test.read", "Read.", answer))
	phone := api.Owner{Device: &api.Device{Name: "phone", Login: "owner@example.com"}}

	if _, refused := registry.Call(t.Context(), phone, "test.stop", jsontext.Value(`{}`), nil); refused == nil || refused.Code != api.CodeDenied || !strings.Contains(refused.Message, "phone") {
		t.Errorf("a local method called from the owner's phone answered %v, want denied, naming the phone", refused)
	}

	if _, refused := registry.Call(t.Context(), api.Owner{}, "test.stop", jsontext.Value(`{}`), nil); refused != nil {
		t.Errorf("a local method called on the server's own machine was refused: %v", refused)
	}

	if _, refused := registry.Call(t.Context(), phone, "test.read", jsontext.Value(`{}`), nil); refused != nil {
		t.Errorf("a method that isn't local was refused to the owner's phone: %v", refused)
	}

	raw, err := json.Marshal(registry.Manifest())
	if err != nil {
		t.Fatal(err)
	}

	var manifest struct {
		Properties map[string]map[string]any `json:"properties"`
	}

	if err := json.Unmarshal(raw, &manifest); err != nil {
		t.Fatal(err)
	}

	if manifest.Properties["test.stop"]["local"] != true || manifest.Properties["test.read"]["local"] != nil {
		t.Errorf("the manifest says local %v for test.stop and %v for test.read, want true and nothing", manifest.Properties["test.stop"]["local"], manifest.Properties["test.read"]["local"])
	}
}
