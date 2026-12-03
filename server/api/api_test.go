package api_test

import (
	"context"
	"encoding/json/jsontext"
	"encoding/json/v2"
	"errors"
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

	made, err := api.NewRegistry(
		api.Define("test.say", "Say it back.", say),
		api.Stream("test.repeat", "Say it back several times, then wait.", repeat),
		api.Define("test.who", "Answer anyone.", func(context.Context, api.Caller, api.None) (api.None, error) { return api.None{}, nil }),
	)
	if err != nil {
		t.Fatal(err)
	}

	return made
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

			_, err := registry(t).Call(t.Context(), api.Owner{}, "test.say", jsontext.Value(c.params), nil)

			refused, _ := errors.AsType[*api.Error](err)

			switch {
			case c.code == "" && err != nil:
				t.Errorf("%s was refused: %v", c.params, err)
			case c.code != "" && (refused == nil || refused.Code != c.code || !strings.Contains(refused.Message, c.message)):
				t.Errorf("%s answered %v, want %s mentioning %q", c.params, err, c.code, c.message)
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
		{method: "test.say", params: `{"text":"hi"}`, caller: api.Owner{Transport: api.TransportUnix}},
		{method: "test.say", params: `{"text":"hi"}`, caller: api.Engine{}, denied: "test.say is only for the server's owner: call it on nyte.sock, not engine.sock"},
		{method: "test.repeat", params: `{"text":"hi"}`, caller: api.Owner{Transport: api.TransportUnix}, denied: "test.repeat is only for the agent engine: call it on engine.sock, not nyte.sock"},
		{method: "test.who", caller: api.Owner{Transport: api.TransportUnix}},
		{method: "test.who", caller: api.Engine{}},
		{method: "test.who", caller: api.Member{}, denied: "test.who is only for the server's owner and the agent engine"},
	}

	for _, c := range cases {
		_, err := registry(t).Call(t.Context(), c.caller, c.method, jsontext.Value(c.params), nil)

		refused, _ := errors.AsType[*api.Error](err)

		switch {
		case c.denied == "" && err != nil:
			t.Errorf("%s as %T was refused: %v", c.method, c.caller, err)
		case c.denied != "" && (refused == nil || refused.Code != api.CodeDenied || refused.Message != c.denied):
			t.Errorf("%s as %T answered %v, want denied: %s", c.method, c.caller, err, c.denied)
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
		Methods []struct {
			Name   string `json:"name"`
			Params struct {
				AdditionalProperties *bool `json:"additionalProperties"`
			} `json:"params"`
			Events *struct{} `json:"events"`
			Result struct {
				AdditionalProperties *bool `json:"additionalProperties"`
			} `json:"result"`
		} `json:"methods"`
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
		got := manifest.Methods[i]

		if got.Name != c.name || (got.Events != nil) != c.streams {
			t.Errorf("method %d is %s, events %t; want %s in name order, events %t", i, got.Name, got.Events != nil, c.name, c.streams)
		}

		if closed := got.Params.AdditionalProperties; closed == nil || *closed {
			t.Errorf("%s doesn't say its params take nothing else", c.name)
		}

		if got.Result.AdditionalProperties != nil {
			t.Errorf("%s says its result can't grow", c.name)
		}
	}
}
