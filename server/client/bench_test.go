package client_test

import (
	"context"
	"encoding/json/jsontext"
	"io"
	"log/slog"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/client"
	"github.com/interfaces-lab/nyte/server/connections"
)

func benchClient(b *testing.B) *client.Client {
	b.Helper()

	folder, err := os.MkdirTemp("/tmp", "ncb-") //nolint:usetesting // b.TempDir is too long for a Unix socket path.
	if err != nil {
		b.Fatal(err)
	}
	b.Cleanup(func() { _ = os.RemoveAll(folder) })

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

	socket := filepath.Join(folder, "s")
	ctx, stop := context.WithCancel(context.Background())
	served := make(chan error, 1)
	go func() {
		served <- connections.Serve(ctx, registry, slog.New(slog.NewTextHandler(io.Discard, nil)),
			connections.Socket{Path: socket, Admit: connections.Owner})
	}()
	b.Cleanup(func() {
		stop()
		if err := <-served; err != nil {
			b.Errorf("server stopped with %v", err)
		}
	})

	for deadline := time.Now().Add(10 * time.Second); ; time.Sleep(time.Millisecond) {
		c, dialErr := client.Dial(b.Context(), socket)
		if dialErr == nil {
			b.Cleanup(func() { _ = c.Close() })
			return c
		}
		if time.Now().After(deadline) {
			b.Fatalf("server never listened on %s: %v", socket, dialErr)
		}
	}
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
