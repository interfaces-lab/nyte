package client_test

import (
	"context"
	"encoding/json/jsontext"
	"encoding/json/v2"
	"errors"
	"testing"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/client"
	"github.com/interfaces-lab/nyte/server/internal/nytetest"
)

type text struct {
	api.Object

	Text string `json:"text"`
}

func serve(t *testing.T) (string, <-chan string) {
	t.Helper()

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
			select {
			case canceled <- p.Text:
			default:
			}

			return text{}, ctx.Err()
		}),
	)

	return nytetest.NewRegistry(t, registry).Owner().Socket(), canceled
}

func dial(tb testing.TB, socket string) *client.Client {
	tb.Helper()
	c, err := client.Dial(tb.Context(), socket)
	if err != nil {
		tb.Fatal(err)
	}
	tb.Cleanup(func() { _ = c.Close() })
	return c
}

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
			t.Fatalf("test.echo = %q, %v; want hi", got.Text, err)
		}

		cancel()
		if err := <-ended; !errors.Is(err, context.Canceled) {
			t.Fatalf("canceled stream = %v, want context.Canceled", err)
		}
		if got := <-canceled; got != "open" {
			t.Fatalf("server canceled %q, want open", got)
		}
	})

	t.Run("canceling a stream as it starts leaves the connection open", func(t *testing.T) {
		t.Parallel()

		socket, _ := serve(t)
		c := dial(t, socket)

		canceled, cancel := context.WithCancel(t.Context())
		cancel()
		for range 64 {
			if err := c.Stream(canceled, "test.hold", text{Text: "never"}, nil, nil); !errors.Is(err, context.Canceled) {
				t.Fatalf("canceled stream = %v, want context.Canceled", err)
			}
		}
		var got text
		if err := c.Call(t.Context(), "test.echo", text{Text: "still here"}, &got); err != nil || got.Text != "still here" {
			t.Fatalf("test.echo after canceled streams = %q, %v; want still here", got.Text, err)
		}
	})

	t.Run("a refusal is the server's error", func(t *testing.T) {
		t.Parallel()

		socket, _ := serve(t)
		c := dial(t, socket)

		for _, tc := range []struct {
			method string
			params any
			want   api.Code
		}{
			{"test.echo", text{}, api.CodeBadRequest},
			{"test.missing", struct{}{}, api.CodeNotFound},
		} {
			err := c.Call(t.Context(), tc.method, tc.params, nil)
			if refused, ok := errors.AsType[*api.Error](err); !ok || refused.Code != tc.want {
				t.Fatalf("%s returned %v, want %s", tc.method, err, tc.want)
			}
		}
	})

	t.Run("First reads one event and cancels the stream", func(t *testing.T) {
		t.Parallel()

		socket, canceled := serve(t)
		c := dial(t, socket)

		var got text
		if err := c.First(t.Context(), "test.hold", text{Text: "once"}, &got); err != nil || got.Text != "once" {
			t.Fatalf("First of test.hold = %q, %v; want once", got.Text, err)
		}
		if said := <-canceled; said != "once" {
			t.Fatalf("server canceled %q, want once", said)
		}
		if err := c.First(t.Context(), "test.echo", text{Text: "hi"}, &got); err == nil {
			t.Fatal("First of test.echo, which answers with no event, returned no error")
		}
	})

	t.Run("closing ends every call still waiting", func(t *testing.T) {
		t.Parallel()

		socket, canceled := serve(t)
		c := dial(t, socket)
		first, second := hold(t, t.Context(), c, "a"), hold(t, t.Context(), c, "b")

		if err := c.Close(); err != nil {
			t.Fatal(err)
		}
		for _, ended := range []<-chan error{first, second} {
			if err := <-ended; !errors.Is(err, client.ErrClosed) {
				t.Fatalf("call cut off by Close = %v, want ErrClosed", err)
			}
		}
		if err := c.Call(t.Context(), "test.echo", text{Text: "late"}, nil); !errors.Is(err, client.ErrClosed) {
			t.Fatalf("call after Close = %v, want ErrClosed", err)
		}
		for range 2 {
			<-canceled
		}
	})
}
