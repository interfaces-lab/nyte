package client_test

import (
	"context"
	"encoding/json/jsontext"
	"testing"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/client"
	"github.com/interfaces-lab/nyte/server/nytetest"
)

func benchClient(b *testing.B) *client.Client {
	b.Helper()

	registry := api.NewRegistry(
		api.Define("test.echo", "Say it back.", func(_ context.Context, _ api.Owner, p text) (text, error) {
			return p, nil
		}),
		api.Stream("test.burst", "Emit 8 events then return.", func(_ context.Context, _ api.Owner, p text, emit func(text) error) (text, error) {
			for range 8 {
				if err := emit(p); err != nil {
					return text{}, err
				}
			}
			return p, nil
		}),
	)

	return dial(b, nytetest.NewRegistry(b, registry).Owner().Socket())
}

func BenchmarkCall(b *testing.B) {
	c := benchClient(b)
	ctx := b.Context()
	req := text{Text: "hi"}
	var got text
	if err := c.Call(ctx, "test.echo", req, &got); err != nil {
		b.Fatal(err)
	}

	b.ReportAllocs()
	b.ResetTimer()
	for b.Loop() {
		if err := c.Call(ctx, "test.echo", req, &got); err != nil {
			b.Fatal(err)
		}
	}
}

func BenchmarkCallParallel(b *testing.B) {
	c := benchClient(b)
	ctx := b.Context()
	req := text{Text: "hi"}
	var warm text
	if err := c.Call(ctx, "test.echo", req, &warm); err != nil {
		b.Fatal(err)
	}

	b.ReportAllocs()
	b.ResetTimer()
	b.RunParallel(func(pb *testing.PB) {
		var got text
		for pb.Next() {
			if err := c.Call(ctx, "test.echo", req, &got); err != nil {
				b.Error(err)
				return
			}
		}
	})
}

func BenchmarkStreamEvents(b *testing.B) {
	c := benchClient(b)
	ctx := b.Context()
	req := text{Text: "hi"}
	onEvent := func(jsontext.Value) error { return nil }
	var got text
	if err := c.Stream(ctx, "test.burst", req, onEvent, &got); err != nil {
		b.Fatal(err)
	}

	b.ReportAllocs()
	b.ResetTimer()
	for b.Loop() {
		if err := c.Stream(ctx, "test.burst", req, onEvent, &got); err != nil {
			b.Fatal(err)
		}
	}
}
