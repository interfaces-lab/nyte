package api_test

import (
	"context"
	"encoding/json/jsontext"
	"encoding/json/v2"
	"path/filepath"
	"reflect"
	"strings"
	"testing"

	"github.com/google/jsonschema-go/jsonschema"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/app"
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

func decodeManifest[T any](t *testing.T, r *api.Registry) T {
	t.Helper()
	raw, err := json.Marshal(r.Manifest())
	if err != nil {
		t.Fatal(err)
	}
	var got T
	if err := json.Unmarshal(raw, &got); err != nil {
		t.Fatal(err)
	}
	return got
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

	manifest := decodeManifest[struct {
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
	}](t, registry(t))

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

	manifest := decodeManifest[struct {
		Methods map[string]struct {
			Parts struct {
				Params jsontext.Value `json:"params"`
				Result jsontext.Value `json:"result"`
			} `json:"properties"`
		} `json:"properties"`
		Defs map[string]jsontext.Value `json:"$defs"`
	}](t, notes(t))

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
	reg := api.NewRegistry(
		api.Define("test.write", "Write.", answer, api.Repeatable, api.Ordered),
		api.Define("test.read", "Read.", answer, api.Repeatable),
		api.Define("test.once", "Once.", answer),
	)

	manifest := decodeManifest[struct {
		Properties map[string]map[string]any `json:"properties"`
	}](t, reg)

	for name, want := range map[string][2]any{"test.write": {true, true}, "test.read": {true, nil}, "test.once": {nil, nil}} {
		got := [2]any{manifest.Properties[name]["repeatable"], manifest.Properties[name]["ordered"]}
		if got != want {
			t.Errorf("%s says repeatable and ordered %v in the manifest, want %v", name, got, want)
		}
	}
	if !reg.Ordered("test.write") || reg.Ordered("test.read") {
		t.Errorf("Ordered says test.write %v and test.read %v, want true and false", reg.Ordered("test.write"), reg.Ordered("test.read"))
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
	reg := api.NewRegistry(api.Define("test.stop", "Stop.", answer, api.Local), api.Define("test.read", "Read.", answer))
	phone := api.Owner{Device: &api.Device{Name: "phone", Login: "owner@example.com"}}

	if _, refused := reg.Call(t.Context(), phone, "test.stop", jsontext.Value(`{}`), nil); refused == nil || refused.Code != api.CodeDenied || !strings.Contains(refused.Message, "phone") {
		t.Errorf("a local method called from the owner's phone answered %v, want denied, naming the phone", refused)
	}
	if _, refused := reg.Call(t.Context(), api.Owner{}, "test.stop", jsontext.Value(`{}`), nil); refused != nil {
		t.Errorf("a local method called on the server's own machine was refused: %v", refused)
	}
	if _, refused := reg.Call(t.Context(), phone, "test.read", jsontext.Value(`{}`), nil); refused != nil {
		t.Errorf("a method that isn't local was refused to the owner's phone: %v", refused)
	}

	manifest := decodeManifest[struct {
		Properties map[string]map[string]any `json:"properties"`
	}](t, reg)
	if manifest.Properties["test.stop"]["local"] != true || manifest.Properties["test.read"]["local"] != nil {
		t.Errorf("the manifest says local %v for test.stop and %v for test.read, want true and nothing", manifest.Properties["test.stop"]["local"], manifest.Properties["test.read"]["local"])
	}
}

type color string

func (color) JSONSchema() *jsonschema.Schema {
	return &jsonschema.Schema{Type: "string", Enum: []any{color("red"), color("blue")}}
}

type nestedParams struct {
	api.Object

	Colors  map[string]color `json:"colors,omitzero"`
	Objects []api.JSONObject `json:"objects,omitzero"`
}

func TestParamsRejectNullAndNestedInvalidValues(t *testing.T) {
	t.Parallel()

	reg := api.NewRegistry(
		api.Define("test.say", "Say it back.", say),
		api.Define("test.note", "Keep a note.", func(_ context.Context, _ api.Owner, p noteParams) (noted, error) {
			return noted{Note: p.Note, Others: []Note{}}, nil
		}),
		api.Define("test.nested", "Check nested params.", func(context.Context, api.Owner, nestedParams) (api.None, error) {
			return api.None{}, nil
		}),
	)

	cases := []struct {
		name   string
		method string
		params string
	}{
		{name: "null optional scalar", method: "test.say", params: `{"text":"hi","times":null}`},
		{name: "null optional pointer", method: "test.note", params: `{"note":{"text":"hi","labels":[],"pinned":null}}`},
		{name: "invalid enum in map value", method: "test.nested", params: `{"colors":{"a":"green"}}`},
		{name: "non-object in JSONObject slice", method: "test.nested", params: `{"objects":[123]}`},
	}

	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			t.Parallel()
			_, refused := reg.Call(t.Context(), api.Owner{}, c.method, jsontext.Value(c.params), nil)
			if refused == nil || refused.Code != api.CodeBadRequest {
				t.Errorf("%s(%s) answered %v, want %s", c.method, c.params, refused, api.CodeBadRequest)
			}
		})
	}
}

type edgeParams struct {
	api.Object

	Count  uint8      `json:"count,omitzero"`
	Cursor api.Cursor `json:"cursor,omitzero"`
	Any    api.JSON   `json:"any,omitzero"`
}

func TestFastValidatorMatchesSchemaOnEdgeCases(t *testing.T) {
	t.Parallel()

	reg := api.NewRegistry(
		api.Define("test.say", "Say it back.", say),
		api.Define("test.edge", "Check edge cases.", func(_ context.Context, _ api.Owner, p edgeParams) (api.None, error) {
			_ = p
			return api.None{}, nil
		}),
		api.Define("test.nested", "Check nested params.", func(context.Context, api.Owner, nestedParams) (api.None, error) {
			return api.None{}, nil
		}),
	)

	cases := []struct {
		name   string
		method string
		params string
		bad    bool
	}{
		{name: "escaped key", method: "test.say", params: `{"\u0074ext":"hi"}`},
		{name: "escaped enum value", method: "test.nested", params: `{"colors":{"a":"\u0072ed"}}`},
		{name: "empty enum value in map", method: "test.nested", params: `{"colors":{"a":""}}`, bad: true},
		{name: "valid cursor and any null", method: "test.edge", params: `{"count":255,"cursor":"42","any":null}`},
		{name: "invalid cursor pattern", method: "test.edge", params: `{"cursor":"abc"}`, bad: true},
		{name: "uint8 overflow", method: "test.edge", params: `{"count":256}`, bad: true},
		{name: "uint8 negative", method: "test.edge", params: `{"count":-1}`, bad: true},
		{name: "float for int", method: "test.say", params: `{"text":"hi","times":1.5}`, bad: true},
		{name: "trailing garbage", method: "test.say", params: `{"text":"hi"} trailing`, bad: true},
		{name: "duplicate keys", method: "test.say", params: `{"text":"a","text":"b"}`, bad: true},
		{name: "invalid json", method: "test.say", params: `{bad`, bad: true},
	}

	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			t.Parallel()
			_, refused := reg.Call(t.Context(), api.Owner{}, c.method, jsontext.Value(c.params), nil)
			if c.bad && (refused == nil || refused.Code != api.CodeBadRequest) {
				t.Errorf("%s(%s) answered %v, want %s", c.method, c.params, refused, api.CodeBadRequest)
			}
			if !c.bad && refused != nil {
				t.Errorf("%s(%s) was refused: %v", c.method, c.params, refused)
			}
		})
	}
}

type badPointerParams struct {
	api.Object

	Text *string `json:"text"`
}

func TestPointerWithoutOmitzeroPanicsAtDefine(t *testing.T) {
	t.Parallel()

	defer func() {
		if recover() == nil {
			t.Error("pointer without omitzero was defined, want a panic")
		}
	}()
	api.Define("test.bad", "Bad pointer.", func(context.Context, api.Owner, badPointerParams) (api.None, error) {
		return api.None{}, nil
	})
}

type stubAnswerer func(ctx context.Context, method string, params jsontext.Value, emit func(jsontext.Value) error) (jsontext.Value, error)

func (f stubAnswerer) Answer(ctx context.Context, method string, params jsontext.Value, emit func(jsontext.Value) error) (jsontext.Value, error) {
	return f(ctx, method, params, emit)
}

func TestCallbackAllowsExtraResultFieldsAndRejectsWrongShape(t *testing.T) {
	t.Parallel()

	svc := api.NewService[api.Owner]("echo", "Echo service.")
	cb := api.DefineCallback[sayParams, said](svc, "echo.say", "Say it back.")

	got, err := cb.CallOn(t.Context(), stubAnswerer(func(context.Context, string, jsontext.Value, func(jsontext.Value) error) (jsontext.Value, error) {
		return jsontext.Value(`{"text":"hi","future":true}`), nil
	}), sayParams{Text: "hi"}, nil)
	if err != nil || got.Text != "hi" {
		t.Fatalf("CallOn with extra field answered %+v, %v; want text=hi", got, err)
	}

	if _, err := cb.CallOn(t.Context(), stubAnswerer(func(context.Context, string, jsontext.Value, func(jsontext.Value) error) (jsontext.Value, error) {
		return jsontext.Value(`{"text":123}`), nil
	}), sayParams{Text: "hi"}, nil); err == nil {
		t.Error("CallOn with wrong result type succeeded, want bad_request error")
	}
}

// FuzzParamsFastPathMatchesSchema holds the fast params check to the schema:
// for the params of every method the server defines, and the edge-case types
// above, a call takes raw params exactly when the closed schema validates them
// and a strict decode takes them, and decodes them to the same value.
func FuzzParamsFastPathMatchesSchema(f *testing.F) {
	server, err := app.New(f.Context(), app.Options{Version: "test", Build: "test", Database: filepath.Join(f.TempDir(), "nyte.db"), Workspace: f.TempDir(), Home: f.TempDir(), Stop: func() {}})
	if err != nil {
		f.Fatal(err)
	}
	f.Cleanup(func() { _ = server.Close() })
	edges := api.NewRegistry(
		api.Define("test.say", "Say it back.", say),
		api.Define("test.note", "Keep a note.", func(_ context.Context, _ api.Owner, p noteParams) (noted, error) {
			return noted{Note: p.Note, Others: []Note{}}, nil
		}),
		api.Define("test.edge", "Check edge cases.", func(context.Context, api.Owner, edgeParams) (api.None, error) {
			return api.None{}, nil
		}),
		api.Define("test.nested", "Check nested params.", func(context.Context, api.Owner, nestedParams) (api.None, error) {
			return api.None{}, nil
		}),
	)

	type method struct {
		registry *api.Registry
		name     string
	}
	var methods []method
	for _, registry := range []*api.Registry{edges, server.API} {
		manifest := registry.Manifest()
		for _, name := range registry.MethodNames() {
			methods = append(methods, method{registry, name})
			for _, described := range manifest.Methods {
				if described.Name == name {
					f.Add(uint16(len(methods)-1), []byte(sampleParams(manifest, described.Params)))
				}
			}
		}
	}
	for _, raw := range []string{`{}`, `{"text":"hi","times":null}`, `{"colors":{"a":"\u0072ed"}}`, `{"count":256,"cursor":"abc"}`, `{"objects":[123]}`, `{"note":{"text":"hi","labels":[],"pinned":null}}`} {
		f.Add(uint16(0), []byte(raw))
	}

	f.Fuzz(func(t *testing.T, pick uint16, raw []byte) {
		m := methods[int(pick)%len(methods)]
		called, schema := m.registry.DecodeBothWays(m.name, jsontext.Value(raw))
		if !reflect.DeepEqual(called, schema) {
			t.Fatalf("%s(%s): a call decoded %#v, the schema and a strict decode %#v", m.name, raw, called, schema)
		}
	})
}

// sampleParams writes params that name every property of schema with a value of its type.
func sampleParams(manifest api.Manifest, schema *jsonschema.Schema) string {
	if schema != nil && schema.Ref != "" {
		schema = manifest.Defs[strings.TrimPrefix(schema.Ref, "#/$defs/")]
	}
	sample := map[string]any{}
	if schema == nil {
		return "{}"
	}
	for name, property := range schema.Properties {
		switch property.Type {
		case "string":
			sample[name] = "x"
		case "integer", "number":
			sample[name] = 1
		case "boolean":
			sample[name] = true
		case "array":
			sample[name] = []any{}
		default:
			sample[name] = map[string]any{}
		}
	}
	encoded, _ := json.Marshal(sample)
	return string(encoded)
}
