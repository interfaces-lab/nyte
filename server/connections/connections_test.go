package connections_test

import (
	"context"
	"encoding/json/v2"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"os"
	"path/filepath"
	"slices"
	"testing"
	"time"

	"github.com/coder/websocket"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/connections"
)

type text struct {
	api.Object

	Text string `json:"text"`
}

func echo(_ context.Context, _ api.Owner, p text) (text, error) {
	return p, nil
}

func wait(ctx context.Context, _ api.Owner, p text, emit func(text) error) (text, error) {
	if err := emit(p); err != nil {
		return text{}, err
	}

	<-ctx.Done()

	return text{}, ctx.Err()
}

// serve starts a server for the methods and returns its socket and a function
// that stops it and reports how it ended. The socket goes in a short folder
// because a Unix socket path can't be much longer than 100 bytes, which
// t.TempDir exceeds under a long test name.
func serve(t *testing.T, methods ...api.Method) (string, func() error) {
	t.Helper()

	folder, err := os.MkdirTemp("/tmp", "nyte-") //nolint:usetesting // t.TempDir is too long for a Unix socket path.
	if err != nil {
		t.Fatal(err)
	}

	t.Cleanup(func() { _ = os.RemoveAll(folder) })

	socket := filepath.Join(folder, "s")
	serving, stop := context.WithCancel(context.Background())
	served := make(chan error, 1)

	go func() {
		served <- connections.Serve(serving, api.NewRegistry(methods...), slog.New(slog.NewTextHandler(io.Discard, nil)),
			connections.Socket{Path: socket, Caller: func(uint64) api.Caller { return api.Owner{} }})
	}()

	t.Cleanup(stop)

	return socket, func() error {
		stop()

		return <-served
	}
}

func dial(t *testing.T, socket string) *websocket.Conn {
	t.Helper()

	deadline := time.Now().Add(10 * time.Second)

	for {
		conn, err := connections.Dial(t.Context(), socket)
		if err == nil {
			t.Cleanup(func() { _ = conn.CloseNow() })

			return conn
		}

		if time.Now().After(deadline) {
			t.Fatalf("the server never listened on %s: %v", socket, err)
		}

		time.Sleep(time.Millisecond)
	}
}

func TestFrames(t *testing.T) {
	t.Parallel()

	socket, stop := serve(t,
		api.Define("test.echo", "Say it back.", echo),
		api.Stream("test.wait", "Say it back as an event, then wait to be canceled.", wait),
	)

	t.Cleanup(func() {
		if err := stop(); err != nil {
			t.Errorf("the server stopped with %v", err)
		}
	})

	cases := []struct {
		name string
		send []string
		want []string
	}{
		{
			name: "an id is free again once its response is read",
			send: []string{
				`{"type":"request","id":"a","method":"test.echo","params":{"text":"one"}}`,
				`<read>`,
				`{"type":"request","id":"a","method":"test.echo","params":{"text":"two"}}`,
			},
			want: []string{`response a {"text":"one"}`, `response a {"text":"two"}`},
		},
		{
			name: "a stream sends events, and a cancel frame ends it as canceled",
			send: []string{
				`{"type":"request","id":"a","method":"test.wait","params":{"text":"hi"}}`,
				`{"type":"cancel","id":"a"}`,
			},
			want: []string{`event a {"text":"hi"}`, `response a canceled`},
		},
		{
			name: "a canceled request's id isn't taken from the request that reuses it afterwards",
			send: []string{
				`{"type":"request","id":"a","method":"test.wait","params":{"text":"old"}}`,
				`{"type":"cancel","id":"a"}`,
				`<read>`,
				`<read>`,
				`{"type":"request","id":"a","method":"test.wait","params":{"text":"new"}}`,
				`<read>`,
				`{"type":"request","id":"b","method":"test.echo","params":{"text":"still here"}}`,
				`<read>`,
				`{"type":"cancel","id":"a"}`,
			},
			want: []string{`event a {"text":"old"}`, `response a canceled`, `event a {"text":"new"}`, `response b {"text":"still here"}`, `response a canceled`},
		},
		{
			name: "canceling an id that isn't running does nothing",
			send: []string{`{"type":"cancel","id":"z"}`, `{"type":"request","id":"a","method":"test.echo","params":{"text":"hi"}}`},
			want: []string{`response a {"text":"hi"}`},
		},
		{
			name: "a frame of another type is refused",
			send: []string{`{"type":"hello","id":"a"}`},
			want: []string{`response a bad_request`},
		},
		{
			name: "an unknown method is refused",
			send: []string{`{"type":"request","id":"a","method":"test.nope"}`},
			want: []string{`response a not_found`},
		},
		{
			name: "reusing an id while its request is still running closes the connection",
			send: []string{
				`{"type":"request","id":"a","method":"test.wait","params":{"text":"hi"}}`,
				`<read>`,
				`{"type":"request","id":"a","method":"test.echo","params":{"text":"again"}}`,
			},
			want: []string{`event a {"text":"hi"}`, `closed: a request id was reused while its request was still running`},
		},
	}

	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			t.Parallel()

			conn := dial(t, socket)

			var got []string

			read := func() {
				_, frame, err := conn.Read(t.Context())
				if err != nil {
					got = append(got, "closed: "+closeReason(err))

					return
				}

				var decoded connections.Frame

				if err := json.Unmarshal(frame, &decoded); err != nil {
					t.Fatalf("the server sent %s: %v", frame, err)
				}

				switch {
				case decoded.Error != nil:
					got = append(got, decoded.Type+" "+decoded.ID+" "+string(decoded.Error.Code))
				case decoded.Type == "event":
					got = append(got, "event "+decoded.ID+" "+string(decoded.Event))
				default:
					got = append(got, decoded.Type+" "+decoded.ID+" "+string(decoded.Result))
				}
			}

			for _, frame := range c.send {
				if frame == "<read>" {
					read()

					continue
				}

				if err := conn.Write(t.Context(), websocket.MessageText, []byte(frame)); err != nil {
					t.Fatal(err)
				}
			}

			for len(got) < len(c.want) {
				read()
			}

			if !slices.Equal(got, c.want) {
				t.Errorf("the server sent\n%q\nwant\n%q", got, c.want)
			}
		})
	}
}

func TestStoppingAnswersTheRequestsInProgress(t *testing.T) {
	t.Parallel()

	socket, stop := serve(t, api.Stream("test.wait", "Say it back as an event, then wait to be canceled.", wait))
	stopped := make(chan error, 1)

	conn := dial(t, socket)

	if err := conn.Write(t.Context(), websocket.MessageText, []byte(`{"type":"request","id":"a","method":"test.wait","params":{"text":"hi"}}`)); err != nil {
		t.Fatal(err)
	}

	var got []string

	for len(got) < 3 {
		_, frame, err := conn.Read(t.Context())
		if err != nil {
			got = append(got, "closed: "+closeReason(err))

			break
		}

		var decoded connections.Frame

		if err := json.Unmarshal(frame, &decoded); err != nil {
			t.Fatalf("the server sent %s: %v", frame, err)
		}

		if decoded.Type == "event" {
			got = append(got, "event")

			go func() { stopped <- stop() }()

			continue
		}

		got = append(got, "response "+string(decoded.Error.Code)+": "+decoded.Error.Message)
	}

	if want := []string{"event", "response canceled: test.wait ended early because the server is stopping", "closed: the server is stopping"}; !slices.Equal(got, want) {
		t.Errorf("a client with a request in progress saw %q, want %q", got, want)
	}

	if err := <-stopped; err != nil {
		t.Errorf("the server stopped with %v", err)
	}
}

func closeReason(err error) string {
	if closed, ok := errors.AsType[websocket.CloseError](err); ok {
		return closed.Reason
	}

	return err.Error()
}

// Tone is exported, so the manifest defines it and a method only refers to it.
type Tone struct {
	Loud bool `json:"loud"`
}

type toned struct {
	api.Object

	Text string `json:"text"`
	Tone Tone   `json:"tone"`
}

func TestHelpDescribesOneMethodWithTheTypesItNames(t *testing.T) {
	t.Parallel()

	socket, _ := serve(t,
		api.Define("test.echo", "Say it back.", echo),
		api.Define("test.shout", "Say it back in a tone.", func(_ context.Context, _ api.Owner, p toned) (toned, error) { return p, nil }),
	)

	dial(t, socket)

	const shout = `{"name":"test.shout","description":"Say it back in a tone.","callers":["owner"],` +
		`"params":{"type":"object","properties":{"text":{"type":"string"},"tone":{"$ref":"#/$defs/connections_test.Tone"}},"required":["text","tone"],"additionalProperties":false},` +
		`"result":{"type":"object","properties":{"text":{"type":"string"},"tone":{"$ref":"#/$defs/connections_test.Tone"}},"required":["text","tone"]},` +
		`"$defs":{"connections_test.Tone":{"type":"object","properties":{"loud":{"type":"boolean"}},"required":["loud"]}}}`

	const echoed = `{"name":"test.echo","description":"Say it back.","callers":["owner"],` +
		`"params":{"type":"object","properties":{"text":{"type":"string"}},"required":["text"],"additionalProperties":false},` +
		`"result":{"type":"object","properties":{"text":{"type":"string"}},"required":["text"]}}`

	cases := []struct {
		query  string
		status int
		body   string
	}{
		{"?method=test.shout", http.StatusOK, shout},
		{"?method=test.echo", http.StatusOK, echoed},
		{"?method=test.nothing", http.StatusNotFound, "unknown method \"test.nothing\"\n"},
	}

	for _, c := range cases {
		request, err := http.NewRequestWithContext(t.Context(), http.MethodGet, "http://nyte/api/help"+c.query, http.NoBody)
		if err != nil {
			t.Fatal(err)
		}

		response, err := connections.Client(socket).Do(request)
		if err != nil {
			t.Fatal(err)
		}

		body, err := io.ReadAll(response.Body)
		_ = response.Body.Close()

		if err != nil {
			t.Fatal(err)
		}

		if response.StatusCode != c.status || string(body) != c.body {
			t.Errorf("/api/help%s answered %d\n%s\nwant %d\n%s", c.query, response.StatusCode, body, c.status, c.body)
		}
	}
}

func BenchmarkControlFraming(b *testing.B) {
	noop := api.Define("test.noop", "Answer empty.", func(context.Context, api.Owner, api.None) (api.None, error) {
		return api.None{}, nil
	})
	echoMethod := api.Define("test.echo", "Say it back.", echo)

	folder, err := os.MkdirTemp("/tmp", "nb-") //nolint:usetesting // b.TempDir is too long for a Unix socket path.
	if err != nil {
		b.Fatal(err)
	}
	b.Cleanup(func() { _ = os.RemoveAll(folder) })

	socket := filepath.Join(folder, "s")
	ctx, stop := context.WithCancel(context.Background())
	served := make(chan error, 1)

	go func() {
		served <- connections.Serve(ctx, api.NewRegistry(noop, echoMethod), slog.New(slog.NewTextHandler(io.Discard, nil)),
			connections.Socket{Path: socket, Caller: func(uint64) api.Caller { return api.Owner{} }})
	}()

	b.Cleanup(func() {
		stop()
		if serveErr := <-served; serveErr != nil {
			b.Errorf("server stopped: %v", serveErr)
		}
	})

	var conn *websocket.Conn

	for range 5000 {
		conn, err = connections.Dial(b.Context(), socket)
		if err == nil {
			break
		}

		time.Sleep(time.Millisecond)
	}

	if err != nil {
		b.Fatal(err)
	}

	b.Cleanup(func() { _ = conn.CloseNow() })

	b.Run("text_noop", func(b *testing.B) {
		req := []byte(`{"type":"request","id":"1","method":"test.noop","params":{}}`)
		var totalBytes int64
		b.ReportAllocs()
		b.ResetTimer()
		for b.Loop() {
			if err := conn.Write(b.Context(), websocket.MessageText, req); err != nil {
				b.Fatal(err)
			}

			_, resp, err := conn.Read(b.Context())
			if err != nil {
				b.Fatal(err)
			}

			totalBytes += int64(len(req) + len(resp))
		}
		b.ReportMetric(float64(totalBytes)/float64(b.N), "wire-B/op")
	})

	b.Run("binary_noop", func(b *testing.B) {
		// Prime slot 1 once via TagRequestDef; steady-state calls use TagRequestRef.
		def := connections.EncodeBinaryRequest(1, 1, "test.noop", nil, true)
		if err := conn.Write(b.Context(), websocket.MessageBinary, def); err != nil {
			b.Fatal(err)
		}

		if _, _, err := conn.Read(b.Context()); err != nil {
			b.Fatal(err)
		}

		req := connections.EncodeBinaryRequest(2, 1, "test.noop", nil, false)
		var totalBytes int64
		b.ReportAllocs()
		b.ResetTimer()
		for b.Loop() {
			if err := conn.Write(b.Context(), websocket.MessageBinary, req); err != nil {
				b.Fatal(err)
			}

			_, resp, err := conn.Read(b.Context())
			if err != nil {
				b.Fatal(err)
			}

			totalBytes += int64(len(req) + len(resp))
		}
		b.ReportMetric(float64(totalBytes)/float64(b.N), "wire-B/op")
	})
}
