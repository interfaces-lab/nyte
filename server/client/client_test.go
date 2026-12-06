package client_test

import (
	"context"
	"encoding/json/jsontext"
	"encoding/json/v2"
	"errors"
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

type text struct {
	api.Object

	Text string `json:"text"`
}

// serve starts a server whose test.hold streams its text back and then waits
// to be canceled, reporting each cancel on canceled.
func serve(t *testing.T) (string, <-chan string) {
	t.Helper()

	folder, err := os.MkdirTemp("/tmp", "nc-") //nolint:usetesting // t.TempDir is too long for a Unix socket path.
	if err != nil {
		t.Fatal(err)
	}

	t.Cleanup(func() { _ = os.RemoveAll(folder) })

	canceled := make(chan string, 8)
	registry := api.NewRegistry(
		api.Define("test.echo", "Say it back.", func(_ context.Context, _ api.Owner, p text) (text, error) {
			if p.Text == "" {
				return text{}, &api.Error{Code: api.CodeBadRequest, Message: "say something"}
			}

			return p, nil
		}),
		api.Stream("test.hold", "Say it back twice as events, then wait to be canceled.", func(ctx context.Context, _ api.Owner, p text, emit func(text) error) (text, error) {
			for range 2 {
				if err := emit(p); err != nil {
					return text{}, err
				}
			}

			<-ctx.Done()
			canceled <- p.Text

			return text{}, ctx.Err()
		}),
	)

	socket := filepath.Join(folder, "s")
	ctx, stop := context.WithCancel(context.Background())
	served := make(chan error, 1)

	go func() {
		served <- connections.Serve(ctx, registry, slog.New(slog.NewTextHandler(io.Discard, nil)),
			connections.Socket{Path: socket, Caller: func(uint64) api.Caller { return api.Owner{} }})
	}()

	t.Cleanup(func() {
		stop()

		if err := <-served; err != nil {
			t.Errorf("the server stopped with %v", err)
		}
	})

	return socket, canceled
}

func dial(t *testing.T, socket string) *client.Client {
	t.Helper()

	deadline := time.Now().Add(10 * time.Second)

	for {
		c, err := client.Dial(t.Context(), socket)
		if err == nil {
			t.Cleanup(func() { _ = c.Close() })

			return c
		}

		if time.Now().After(deadline) {
			t.Fatalf("the server never listened on %s: %v", socket, err)
		}

		time.Sleep(time.Millisecond)
	}
}

// hold opens test.hold and returns once its events have arrived; the call's
// error comes on the channel once it ends.
func hold(t *testing.T, ctx context.Context, c *client.Client, say string) <-chan error {
	t.Helper()

	heard := make(chan string, 2)
	ended := make(chan error, 1)

	go func() {
		ended <- c.Stream(ctx, "test.hold", text{Text: say}, func(event jsontext.Value) error {
			var got text

			if err := json.Unmarshal(event, &got); err != nil {
				return err
			}

			heard <- got.Text

			return nil
		}, nil)
	}()

	for range 2 {
		select {
		case got := <-heard:
			if got != say {
				t.Fatalf("test.hold sent %q, want %q", got, say)
			}
		case err := <-ended:
			t.Fatalf("test.hold ended before its events: %v", err)
		}
	}

	return ended
}

func TestClient(t *testing.T) {
	t.Parallel()

	t.Run("calls share a connection while a stream stays open", func(t *testing.T) {
		t.Parallel()

		socket, canceled := serve(t)
		c := dial(t, socket)
		ctx, cancel := context.WithCancel(t.Context())
		ended := hold(t, ctx, c, "open")

		var got text

		if err := c.Call(t.Context(), "test.echo", text{Text: "hi"}, &got); err != nil || got.Text != "hi" {
			t.Fatalf("test.echo gave %q, %v", got.Text, err)
		}

		cancel()

		if err := <-ended; !errors.Is(err, context.Canceled) {
			t.Fatalf("a canceled stream returned %v, want context.Canceled", err)
		}

		// The server learns of the cancel, so the request doesn't outlive it.
		if said := <-canceled; said != "open" {
			t.Fatalf("the server canceled %q", said)
		}
	})

	t.Run("a refusal is the server's error", func(t *testing.T) {
		t.Parallel()

		socket, _ := serve(t)
		c := dial(t, socket)

		err := c.Call(t.Context(), "test.echo", text{}, nil)
		if refused, ok := errors.AsType[*api.Error](err); !ok || refused.Code != api.CodeBadRequest {
			t.Fatalf("an empty echo returned %v, want a bad_request", err)
		}

		err = c.Call(t.Context(), "test.missing", struct{}{}, nil)
		if refused, ok := errors.AsType[*api.Error](err); !ok || refused.Code != api.CodeNotFound {
			t.Fatalf("an unknown method returned %v, want not_found", err)
		}
	})

	t.Run("closing ends every call still waiting", func(t *testing.T) {
		t.Parallel()

		socket, canceled := serve(t)
		c := dial(t, socket)
		first := hold(t, t.Context(), c, "a")
		second := hold(t, t.Context(), c, "b")

		if err := c.Close(); err != nil {
			t.Fatal(err)
		}

		for _, ended := range []<-chan error{first, second} {
			if err := <-ended; !errors.Is(err, client.ErrClosed) {
				t.Fatalf("a call cut off by Close returned %v, want ErrClosed", err)
			}
		}

		if err := c.Call(t.Context(), "test.echo", text{Text: "late"}, nil); !errors.Is(err, client.ErrClosed) {
			t.Fatalf("a call after Close returned %v, want ErrClosed", err)
		}

		// Closing the connection cancels its requests on the server.
		for range 2 {
			<-canceled
		}
	})
}
