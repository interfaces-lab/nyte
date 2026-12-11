package api_test

import (
	"context"
	"encoding/json/jsontext"
	"testing"

	"github.com/interfaces-lab/nyte/server/api"
)

func benchRegistry() *api.Registry {
	svc := api.NewService[api.Owner]("echo", "Echo service.")
	cb := api.DefineCallback[sayParams, said](svc, "echo.say", "Say it back.")
	return api.NewRegistry(
		svc.Method(),
		api.Forward[api.Engine](cb, "Forward say."),
		api.Define("test.say", "Say it back.", say),
		api.Define("test.say2", "Say it back.", say, api.Repeatable),
		api.Define("test.say3", "Say it back.", say, api.Ordered),
		api.Define("test.say4", "Say it back.", say, api.Local),
		api.Stream("test.repeat", "Repeat.", repeat),
		api.Define("test.who", "Answer anyone.", func(context.Context, api.Caller, api.None) (api.None, error) {
			return api.None{}, nil
		}),
		api.Define("test.note", "Keep a note.", func(_ context.Context, _ api.Owner, p noteParams) (noted, error) {
			return noted{Note: p.Note, Others: []Note{}}, nil
		}),
		api.Define("test.note2", "Keep a note.", func(_ context.Context, _ api.Owner, p noteParams) (noted, error) {
			return noted{Note: p.Note, Others: []Note{}}, nil
		}),
		api.Define("test.note3", "Keep a note.", func(_ context.Context, _ api.Owner, p noteParams) (noted, error) {
			return noted{Note: p.Note, Others: []Note{}}, nil
		}),
		api.Define("test.nested", "Nested.", func(context.Context, api.Owner, nestedParams) (api.None, error) {
			return api.None{}, nil
		}),
		api.Define("test.nested2", "Nested.", func(context.Context, api.Owner, nestedParams) (api.None, error) {
			return api.None{}, nil
		}),
	)
}

func BenchmarkNewRegistry(b *testing.B) {
	b.ReportAllocs()
	for b.Loop() {
		_ = benchRegistry()
	}
}

func BenchmarkManifestHash(b *testing.B) {
	reg := benchRegistry()
	b.ReportAllocs()
	b.ResetTimer()
	for b.Loop() {
		_ = reg.Manifest().Hash()
	}
}

func BenchmarkCallSimple(b *testing.B) {
	reg := benchRegistry()
	ctx := b.Context()
	raw := jsontext.Value(`{"text":"hi","times":2}`)
	b.ReportAllocs()
	b.ResetTimer()
	for b.Loop() {
		if _, err := reg.Call(ctx, api.Owner{}, "test.say", raw, nil); err != nil {
			b.Fatal(err)
		}
	}
}

func BenchmarkCallNested(b *testing.B) {
	reg := benchRegistry()
	ctx := b.Context()
	raw := jsontext.Value(`{"note":{"title":"t","text":"hi","labels":[{"name":"a"},{"name":"b"}],"pinned":{"name":"p"}}}`)
	b.ReportAllocs()
	b.ResetTimer()
	for b.Loop() {
		if _, err := reg.Call(ctx, api.Owner{}, "test.note", raw, nil); err != nil {
			b.Fatal(err)
		}
	}
}

func BenchmarkCallNone(b *testing.B) {
	reg := benchRegistry()
	ctx := b.Context()
	raw := jsontext.Value(`{}`)
	b.ReportAllocs()
	b.ResetTimer()
	for b.Loop() {
		if _, err := reg.Call(ctx, api.Owner{}, "test.who", raw, nil); err != nil {
			b.Fatal(err)
		}
	}
}
