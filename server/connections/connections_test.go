package connections_test

import (
	"bufio"
	"context"
	"encoding/base64"
	"encoding/binary"
	"encoding/json/v2"
	"errors"
	"io"
	"log/slog"
	"math/rand/v2"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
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
			connections.Socket{Path: socket, Admit: connections.Owner})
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
			connections.Socket{Path: socket, Admit: connections.Owner})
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

// serveAdmitting serves registry on a socket of its own whose callers admit
// lets in, logging to log, and answers the socket.
func serveAdmitting(t *testing.T, admit connections.Admit, log *slog.Logger, methods ...api.Method) string {
	t.Helper()

	sockets, err := os.MkdirTemp("/tmp", "na-") //nolint:usetesting // t.TempDir is too long for a Unix socket path.
	if err != nil {
		t.Fatal(err)
	}

	t.Cleanup(func() { _ = os.RemoveAll(sockets) })

	socket := filepath.Join(sockets, "s")
	serving, stop := context.WithCancel(context.Background())
	served := make(chan error, 1)

	go func() {
		served <- connections.Serve(serving, api.NewRegistry(methods...), log, connections.Socket{Path: socket, Admit: admit})
	}()

	t.Cleanup(func() {
		stop()

		if err := <-served; err != nil {
			t.Errorf("the server stopped with %v", err)
		}
	})

	// The socket's file is there from bind, a moment before it listens, so
	// only a connection that goes through says it is serving.
	for deadline := time.Now().Add(within); ; time.Sleep(time.Millisecond) {
		if conn, err := (&net.Dialer{}).DialContext(t.Context(), "unix", socket); err == nil {
			_ = conn.Close()

			return socket
		}

		if time.Now().After(deadline) {
			t.Fatalf("the server never listened on %s", socket)
		}
	}
}

// get asks for path over plain HTTP on the socket and answers the status
// and the body.
func get(t *testing.T, client *http.Client, path string) (int, string) {
	t.Helper()

	request, err := http.NewRequestWithContext(t.Context(), http.MethodGet, "http://nyte"+path, http.NoBody)
	if err != nil {
		t.Fatal(err)
	}

	answer, err := client.Do(request)
	if err != nil {
		t.Fatal(err)
	}

	defer func() { _ = answer.Body.Close() }()

	body, err := io.ReadAll(answer.Body)
	if err != nil {
		t.Fatal(err)
	}

	return answer.StatusCode, string(body)
}

// TestAConnectionItsAdmissionRefusesIsNotServed has an admission that can't
// say who is calling. Nothing is served, not the API and not its manifest.
func TestAConnectionItsAdmissionRefusesIsNotServed(t *testing.T) {
	t.Parallel()

	socket := serveAdmitting(t, func(*http.Request, uint64) (api.Caller, error) {
		return nil, errors.New("the caller couldn't be told")
	}, slog.New(slog.DiscardHandler), api.Define("test.echo", "Say it back.", echo))

	if status, body := get(t, connections.Client(socket), "/api/help"); status != http.StatusForbidden || !strings.Contains(body, `"denied"`) || !strings.Contains(body, "the caller couldn't be told") {
		t.Errorf("/api/help for a caller who can't be told answered %d %s, want 403 denied with why", status, body)
	}

	if conn, answer, err := websocket.Dial(t.Context(), "ws://nyte/api/control", &websocket.DialOptions{HTTPClient: connections.Client(socket)}); err == nil { //nolint:bodyclose // The connection owns the response of an upgrade, and a refusal's body is already read.
		_ = conn.CloseNow()

		t.Error("a caller who can't be told opened the control WebSocket")
	} else if answer == nil || answer.StatusCode != http.StatusForbidden {
		t.Errorf("the control WebSocket for a caller who can't be told answered %v, want 403", err)
	}
}

// TestTheOwnerIsAdmittedOnlyOnTheirOwnSocket serves Owner's admission on a
// socket anyone could open. Owner can't tell who is calling there, so it
// lets nobody in.
func TestTheOwnerIsAdmittedOnlyOnTheirOwnSocket(t *testing.T) {
	t.Parallel()

	sockets, err := os.MkdirTemp("/tmp", "na-") //nolint:usetesting // t.TempDir is too long for a Unix socket path.
	if err != nil {
		t.Fatal(err)
	}

	t.Cleanup(func() { _ = os.RemoveAll(sockets) })

	path := filepath.Join(sockets, "s")

	listener, err := (&net.ListenConfig{}).Listen(t.Context(), "unix", path)
	if err != nil {
		t.Fatal(err)
	}

	handler := connections.NewHandler(t.Context(), api.NewRegistry(), slog.New(slog.DiscardHandler), connections.Owner, nil)
	server := &http.Server{Handler: handler, ReadHeaderTimeout: time.Second}

	go func() { _ = server.Serve(listener) }()

	t.Cleanup(func() { _ = server.Close() })

	if status, body := get(t, connections.Client(path), "/api/help"); status != http.StatusForbidden {
		t.Errorf("the owner's admission on a socket anyone can open answered %d %s, want 403", status, body)
	}

	socket := serveAdmitting(t, connections.Owner, slog.New(slog.DiscardHandler))

	if status, body := get(t, connections.Client(socket), "/api/help"); status != http.StatusOK {
		t.Errorf("the owner's admission on the owner's socket answered %d %s, want 200", status, body)
	}
}

// TestACallFromADeviceIsLoggedWithIt admits the owner from a device on
// their tailnet and has a call fail. The log names the device and its login.
func TestACallFromADeviceIsLoggedWithIt(t *testing.T) {
	t.Parallel()

	logged := newRecords()
	phone := &api.Device{Name: "phone", Login: "ada@example.com"}

	socket := serveAdmitting(t, func(*http.Request, uint64) (api.Caller, error) {
		return api.Owner{Device: phone}, nil
	}, slog.New(logged), api.Define("test.fail", "Fail inside the server.", func(context.Context, api.Owner, api.None) (api.None, error) {
		return api.None{}, errors.New("the disk is on fire")
	}))

	conn := dial(t, socket)

	send(t, conn, websocket.MessageText, `{"type":"request","id":"a","method":"test.fail"}`)

	if got := next(t, conn); got != "error a internal" {
		t.Fatalf("the failing call answered %q", got)
	}

	failures := logged.errors()
	if len(failures) != 1 {
		t.Fatalf("the server logged %d errors, want 1", len(failures))
	}

	attrs := map[string]string{}

	failures[0].Attrs(func(attr slog.Attr) bool {
		attrs[attr.Key] = attr.Value.String()

		return true
	})

	if attrs["device"] != phone.Name || attrs["login"] != phone.Login {
		t.Errorf("the failure from a device was logged with %v, want its device and login", attrs)
	}
}

// TestACallSentWhileTheServerStopsIsRefusedUnrun keeps the server stopping
// with a call that takes its time to end, and sends another call meanwhile.
// It is answered canceled and never runs, so a client that keeps sending
// can't hold the server open.
func TestACallSentWhileTheServerStopsIsRefusedUnrun(t *testing.T) {
	t.Parallel()

	stopping, release := make(chan struct{}), make(chan struct{})

	var ran atomic.Int32

	socket, stop := serve(t,
		api.Stream("test.linger", "Send one event, and once canceled wait to be let go.", func(ctx context.Context, _ api.Owner, _ api.None, emit func(text) error) (api.None, error) {
			if err := emit(text{Text: "held"}); err != nil {
				return api.None{}, err
			}

			<-ctx.Done()
			close(stopping)
			<-release

			return api.None{}, ctx.Err()
		}),
		api.Define("test.count", "Count a call.", func(context.Context, api.Owner, api.None) (api.None, error) {
			ran.Add(1)

			return api.None{}, nil
		}),
	)

	conn := dial(t, socket)

	write := func(frame string) {
		t.Helper()

		if err := conn.Write(t.Context(), websocket.MessageText, []byte(frame)); err != nil {
			t.Fatal(err)
		}
	}

	read := func() string {
		t.Helper()

		_, raw, err := conn.Read(t.Context())
		if err != nil {
			return "closed: " + closeReason(err)
		}

		var frame connections.Frame
		if err := json.Unmarshal(raw, &frame); err != nil {
			t.Fatalf("the server sent %s: %v", raw, err)
		}

		if frame.Error != nil {
			return frame.Type + " " + frame.ID + " " + string(frame.Error.Code) + ": " + frame.Error.Message
		}

		return frame.Type + " " + frame.ID
	}

	write(`{"type":"request","id":"a","method":"test.linger"}`)

	if got := read(); got != "event a" {
		t.Fatalf("the server sent %q, want a's event", got)
	}

	stopped := make(chan error, 1)

	go func() { stopped <- stop() }()

	<-stopping

	write(`{"type":"request","id":"b","method":"test.count"}`)

	if got, want := read(), "response b canceled: test.count wasn't started because the server is stopping"; got != want {
		t.Errorf("a call sent while the server stops was answered %q, want %q", got, want)
	}

	close(release)

	for _, want := range []string{"response a canceled: test.linger ended early because the server is stopping", "closed: the server is stopping"} {
		if got := read(); got != want {
			t.Errorf("the server sent %q, want %q", got, want)
		}
	}

	if err := <-stopped; err != nil {
		t.Errorf("the server stopped with %v", err)
	}

	if n := ran.Load(); n != 0 {
		t.Errorf("a call sent while the server stopped ran %d times, want never", n)
	}
}

// TestTheServerStopsWhenACallIgnoresTheStop has a call that never looks at
// its context. The server waits for it only so long, then closes its
// connection and returns.
func TestTheServerStopsWhenACallIgnoresTheStop(t *testing.T) {
	t.Parallel()

	entered, release := make(chan struct{}), make(chan struct{})

	socket, stop := serve(t, api.Define("test.block", "Wait to be let go, whatever the context says.", func(context.Context, api.Owner, api.None) (api.None, error) {
		close(entered)
		<-release

		return api.None{}, nil
	}))

	t.Cleanup(func() { close(release) })

	conn := dial(t, socket)

	if err := conn.Write(t.Context(), websocket.MessageText, []byte(`{"type":"request","id":"a","method":"test.block"}`)); err != nil {
		t.Fatal(err)
	}

	<-entered

	stopped := make(chan error, 1)

	go func() { stopped <- stop() }()

	select {
	case err := <-stopped:
		if err != nil {
			t.Errorf("the server stopped with %v", err)
		}
	case <-time.After(within):
		t.Fatalf("the server was still stopping %v later, waiting on a call that ignores its context", within)
	}

	if _, _, err := conn.Read(t.Context()); err == nil {
		t.Error("the connection of a call the server gave up on is still open")
	}
}

// within is how long a test waits for something it expects to happen.
const within = 10 * time.Second

// phone is a client's end of a connection that can go silent, as a phone
// does when it sleeps or walks out of Wi-Fi: from then on nothing the server
// sends reaches it, and nothing it writes arrives.
type phone struct {
	net.Conn

	asleep atomic.Bool
}

func (p *phone) sleep() {
	p.asleep.Store(true)
}

func (p *phone) Read(b []byte) (int, error) {
	for {
		n, err := p.Conn.Read(b)
		if err != nil || !p.asleep.Load() {
			return n, err
		}
	}
}

func (p *phone) Write(b []byte) (int, error) {
	if p.asleep.Load() {
		return len(b), nil
	}

	return p.Conn.Write(b)
}

// dialPhone opens the control WebSocket through a phone, which pings is
// told of each ping the server sends.
func dialPhone(t *testing.T, socket string, pings chan<- struct{}) (*websocket.Conn, *phone) {
	t.Helper()

	var end *phone

	client := &http.Client{Transport: &http.Transport{
		DialContext: func(ctx context.Context, _, _ string) (net.Conn, error) {
			conn, err := (&net.Dialer{}).DialContext(ctx, "unix", socket)
			if err != nil {
				return nil, err
			}

			end = &phone{Conn: conn}

			return end, nil
		},
	}}

	dial(t, socket)

	conn, _, err := websocket.Dial(t.Context(), "ws://nyte/api/control", &websocket.DialOptions{ //nolint:bodyclose // The connection owns the response of an upgrade.
		HTTPClient: client,
		OnPingReceived: func(context.Context, []byte) bool {
			select {
			case pings <- struct{}{}:
			default:
			}

			return true
		},
	})
	if err != nil {
		t.Fatal(err)
	}

	t.Cleanup(func() { _ = conn.CloseNow() })

	return conn, end
}

// TestASilentClientIsDroppedAndItsCallsCanceled has a client go silent with
// a call in progress. The server pings it, hears nothing back, and cancels
// the call, instead of waiting for TCP to give up.
func TestASilentClientIsDroppedAndItsCallsCanceled(t *testing.T) {
	t.Parallel()

	ended := make(chan struct{})

	socket, _ := serve(t, api.Stream("test.hold", "Send one event, then wait to be canceled.", func(ctx context.Context, _ api.Owner, _ api.None, emit func(text) error) (api.None, error) {
		if err := emit(text{Text: "held"}); err != nil {
			return api.None{}, err
		}

		<-ctx.Done()
		close(ended)

		return api.None{}, ctx.Err()
	}))

	conn, end := dialPhone(t, socket, nil)

	if err := conn.Write(t.Context(), websocket.MessageText, []byte(`{"type":"request","id":"a","method":"test.hold"}`)); err != nil {
		t.Fatal(err)
	}

	if _, _, err := conn.Read(t.Context()); err != nil {
		t.Fatal(err)
	}

	end.sleep()

	select {
	case <-ended:
	case <-time.After(within):
		t.Fatalf("a call from a client that went silent was still running %v later", within)
	}
}

// TestAQuietClientThatAnswersPingsStaysConnected has a client say nothing
// for several pings. It answers each, so its call keeps running and the
// connection still serves.
func TestAQuietClientThatAnswersPingsStaysConnected(t *testing.T) {
	t.Parallel()

	socket, _ := serve(t,
		api.Define("test.echo", "Say it back.", echo),
		api.Stream("test.wait", "Say it back as an event, then wait to be canceled.", wait),
	)

	pings := make(chan struct{}, 1)
	conn, _ := dialPhone(t, socket, pings)

	frames := make(chan connections.Frame, 4)

	go func() {
		for {
			_, raw, err := conn.Read(context.Background())
			if err != nil {
				close(frames)

				return
			}

			var frame connections.Frame
			if err := json.Unmarshal(raw, &frame); err != nil {
				t.Errorf("the server sent %s: %v", raw, err)
			}

			frames <- frame
		}
	}()

	next := func() connections.Frame {
		t.Helper()

		select {
		case frame, ok := <-frames:
			if !ok {
				t.Fatal("the server closed a connection whose client answered every ping")
			}

			return frame
		case <-time.After(within):
			t.Fatalf("no frame within %v", within)

			return connections.Frame{}
		}
	}

	if err := conn.Write(t.Context(), websocket.MessageText, []byte(`{"type":"request","id":"a","method":"test.wait","params":{"text":"hi"}}`)); err != nil {
		t.Fatal(err)
	}

	if frame := next(); frame.Type != connections.FrameEvent {
		t.Fatalf("the first frame was %+v, want the event", frame)
	}

	for range 3 {
		select {
		case <-pings:
		case <-time.After(within):
			t.Fatalf("a quiet client wasn't pinged within %v", within)
		}
	}

	if err := conn.Write(t.Context(), websocket.MessageText, []byte(`{"type":"request","id":"b","method":"test.echo","params":{"text":"still here"}}`)); err != nil {
		t.Fatal(err)
	}

	if frame := next(); frame.ID != "b" || string(frame.Result) != `{"text":"still here"}` {
		t.Errorf("after three pings the connection answered %+v, want b's echo", frame)
	}

	if err := conn.Write(t.Context(), websocket.MessageText, []byte(`{"type":"cancel","id":"a"}`)); err != nil {
		t.Fatal(err)
	}

	if frame := next(); frame.ID != "a" || frame.Error == nil || frame.Error.Code != api.CodeCanceled {
		t.Errorf("canceling the call held through three pings answered %+v, want it canceled", frame)
	}
}

// next reads the next frame from the server and describes it, or says how
// the connection ended.
func next(t *testing.T, conn *websocket.Conn) string {
	t.Helper()

	ctx, cancel := context.WithTimeout(t.Context(), within)
	defer cancel()

	kind, raw, err := conn.Read(ctx)
	if err != nil {
		return "closed: " + closeReason(err)
	}

	return describe(t, kind, raw)
}

func send(t *testing.T, conn *websocket.Conn, kind websocket.MessageType, frame string) {
	t.Helper()

	if err := conn.Write(t.Context(), kind, []byte(frame)); err != nil {
		t.Fatal(err)
	}
}

// TestACallPastTheLimitInFlightIsRefused fills a connection with calls that
// wait, then sends one more. It is refused, and the connection still serves
// the calls it holds.
func TestACallPastTheLimitInFlightIsRefused(t *testing.T) {
	t.Parallel()

	socket, _ := serve(t, api.Define("test.hold", "Wait to be canceled.", func(ctx context.Context, _ api.Owner, _ api.None) (api.None, error) {
		<-ctx.Done()

		return api.None{}, ctx.Err()
	}))

	conn := dial(t, socket)

	for i := range 1025 {
		send(t, conn, websocket.MessageText, `{"type":"request","id":"`+strconv.Itoa(i)+`","method":"test.hold"}`)
	}

	if got, want := next(t, conn), "error 1024 conflict"; got != want {
		t.Errorf("call 1025 on a connection holding 1024 got %q, want %q", got, want)
	}

	send(t, conn, websocket.MessageText, `{"type":"cancel","id":"0"}`)

	if got, want := next(t, conn), "error 0 canceled"; got != want {
		t.Errorf("canceling a call the full connection holds answered %q, want %q", got, want)
	}
}

// TestMethodSlotsAndNamesAreBounded defines every method slot a connection
// may have and one more, and names a method longer than any can be. Each
// is refused as malformed, and the slots defined still work.
func TestMethodSlotsAndNamesAreBounded(t *testing.T) {
	t.Parallel()

	socket, _ := serve(t, api.Define("test.echo", "Say it back.", echo))
	conn := dial(t, socket)
	params := []byte(`{"text":"hi"}`)

	for slot := range uint64(256) {
		send(t, conn, websocket.MessageBinary, string(connections.EncodeBinaryRequest(slot+1, slot+1, "test.echo", params, true)))

		if got := next(t, conn); got != "response "+strconv.FormatUint(slot+1, 10)+` {"text":"hi"}` {
			t.Fatalf("defining slot %d answered %q", slot+1, got)
		}
	}

	long := "test." + strings.Repeat("a", 124)

	for _, c := range []struct {
		name  string
		kind  websocket.MessageType
		frame string
		want  string
	}{
		{"a slot past the last", websocket.MessageBinary, string(connections.EncodeBinaryRequest(1000, 257, "test.echo", params, true)), "error 1000 bad_request"},
		{"a slot already defined", websocket.MessageBinary, string(connections.EncodeBinaryRequest(1001, 7, "", params, false)), `response 1001 {"text":"hi"}`},
		{"a long name in a slot", websocket.MessageBinary, string(connections.EncodeBinaryRequest(1002, 8, long, params, true)), "error 1002 bad_request"},
		{"a long name without one", websocket.MessageBinary, string(connections.EncodeBinaryRequest(1003, 0, long, params, false)), "error 1003 bad_request"},
		{"a long name in text", websocket.MessageText, `{"type":"request","id":"x","method":"` + long + `"}`, "error x bad_request"},
		{"the slot the long name was refused", websocket.MessageBinary, string(connections.EncodeBinaryRequest(1004, 8, "", params, false)), `response 1004 {"text":"hi"}`},
	} {
		send(t, conn, c.kind, c.frame)

		if got := next(t, conn); got != c.want {
			t.Errorf("%s answered %q, want %q", c.name, got, c.want)
		}
	}
}

// TestACallEndedByItsListenerSaysSo serves the API through a listener of its
// own, as the tailnet does, and stops listening while a call runs. The
// server goes on, so neither the call's answer nor the connection's goodbye
// may say it is stopping.
func TestACallEndedByItsListenerSaysSo(t *testing.T) {
	t.Parallel()

	sockets, err := os.MkdirTemp("/tmp", "nc-") //nolint:usetesting // t.TempDir is too long for a Unix socket path.
	if err != nil {
		t.Fatal(err)
	}

	t.Cleanup(func() { _ = os.RemoveAll(sockets) })

	path := filepath.Join(sockets, "s")

	listener, err := (&net.ListenConfig{}).Listen(t.Context(), "unix", path)
	if err != nil {
		t.Fatal(err)
	}

	registry := api.NewRegistry(api.Stream("test.wait", "Say it back as an event, then wait to be canceled.", wait))
	handler := connections.NewHandler(t.Context(), registry, slog.New(slog.NewTextHandler(io.Discard, nil)), func(*http.Request, uint64) (api.Caller, error) { return api.Owner{}, nil }, nil)

	listening, stopListening := context.WithCancel(context.Background())
	server := &http.Server{Handler: handler, ReadHeaderTimeout: time.Second, BaseContext: func(net.Listener) context.Context { return listening }}

	go func() { _ = server.Serve(listener) }()

	t.Cleanup(func() {
		_ = server.Close()

		handler.Wait()
	})

	conn := dial(t, path)

	send(t, conn, websocket.MessageText, `{"type":"request","id":"a","method":"test.wait","params":{"text":"hi"}}`)

	if got := next(t, conn); got != `event a {"text":"hi"}` {
		t.Fatalf("the call answered %q, want its event", got)
	}

	stopListening()

	const why = "the server stopped listening where this connection came in"

	var answer connections.Frame

	if _, raw, err := conn.Read(t.Context()); err != nil {
		t.Fatalf("the call wasn't answered: %v", err)
	} else if err := json.Unmarshal(raw, &answer); err != nil {
		t.Fatal(err)
	}

	if answer.Error == nil || answer.Error.Code != api.CodeCanceled || answer.Error.Message != "test.wait ended early because "+why {
		t.Errorf("after its listener stopped the call was answered %+v, want it canceled because %s", answer.Error, why)
	}

	if got, want := next(t, conn), "closed: "+why; got != want {
		t.Errorf("after its listener stopped the connection ended %q, want %q", got, want)
	}
}

// TestAMalformedFrameNeverAnswersARunningCall sends a frame that can't be
// read under the id of a call still running. Answering it would end that
// call for its client while the server still runs it and answers again, so
// the connection closes instead. Under a free id, it is answered.
func TestAMalformedFrameNeverAnswersARunningCall(t *testing.T) {
	t.Parallel()

	socket, _ := serve(t, api.Stream("test.wait", "Say it back as an event, then wait to be canceled.", wait))

	unknownSlot := func(id uint64) []byte {
		frame := binary.AppendUvarint([]byte{connections.TagRequestRef}, id)

		return binary.AppendUvarint(frame, 999)
	}

	cases := []struct {
		name string
		send [][]byte
		want []string
	}{
		{
			name: "binary, under a running id",
			send: [][]byte{connections.EncodeBinaryRequest(5, 1, "test.wait", []byte(`{"text":"hi"}`), true), nil, unknownSlot(5)},
			want: []string{`event 5 {"text":"hi"}`, "closed 1008: a malformed frame named a request still running"},
		},
		{
			name: "binary, under a free id",
			send: [][]byte{connections.EncodeBinaryRequest(5, 1, "test.wait", []byte(`{"text":"hi"}`), true), nil, unknownSlot(6)},
			want: []string{`event 5 {"text":"hi"}`, "error 6 bad_request"},
		},
		{
			name: "text, under a running id",
			send: [][]byte{[]byte(`{"type":"request","id":"a","method":"test.wait","params":{"text":"hi"}}`), nil, []byte(`{"type":"hello","id":"a"}`)},
			want: []string{`event a {"text":"hi"}`, "closed 1008: a malformed frame named a request still running"},
		},
	}

	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			t.Parallel()

			conn := dial(t, socket)

			var got []string

			read := func() {
				kind, raw, err := conn.Read(t.Context())
				if err != nil {
					got = append(got, "closed "+closeCode(err)+": "+closeReason(err))

					return
				}

				got = append(got, describe(t, kind, raw))
			}

			for _, frame := range c.send {
				if frame == nil {
					read()

					continue
				}

				kind := websocket.MessageBinary
				if frame[0] == '{' {
					kind = websocket.MessageText
				}

				if err := conn.Write(t.Context(), kind, frame); err != nil {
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

// TestTextAndBinaryIDsAreTheirOwn runs a text call whose id reads like a
// binary one, then a binary call with that number. Neither is a reuse of
// the other's id.
func TestTextAndBinaryIDsAreTheirOwn(t *testing.T) {
	t.Parallel()

	socket, _ := serve(t,
		api.Define("test.echo", "Say it back.", echo),
		api.Stream("test.wait", "Say it back as an event, then wait to be canceled.", wait),
	)

	conn := dial(t, socket)

	if err := conn.Write(t.Context(), websocket.MessageText, []byte(`{"type":"request","id":"b:5","method":"test.wait","params":{"text":"text"}}`)); err != nil {
		t.Fatal(err)
	}

	if kind, raw, err := conn.Read(t.Context()); err != nil || describe(t, kind, raw) != `event b:5 {"text":"text"}` {
		t.Fatalf("the text call answered %s, %v; want its event", raw, err)
	}

	if err := conn.Write(t.Context(), websocket.MessageBinary, connections.EncodeBinaryRequest(5, 0, "test.echo", []byte(`{"text":"binary"}`), false)); err != nil {
		t.Fatal(err)
	}

	kind, raw, err := conn.Read(t.Context())
	if err != nil {
		t.Fatalf("a binary call numbered 5 beside the text call b:5 got %v (%s), want its answer", err, closeReason(err))
	}

	if got := describe(t, kind, raw); got != `response 5 {"text":"binary"}` {
		t.Errorf("a binary call numbered 5 beside the text call b:5 got %q, want its echo", got)
	}
}

// describe writes a frame from the server as a line a test can compare.
func describe(t *testing.T, kind websocket.MessageType, raw []byte) string {
	t.Helper()

	if kind == websocket.MessageText {
		var frame connections.Frame
		if err := json.Unmarshal(raw, &frame); err != nil {
			t.Fatalf("the server sent %s: %v", raw, err)
		}

		switch {
		case frame.Error != nil:
			return "error " + frame.ID + " " + string(frame.Error.Code)
		case frame.Type == connections.FrameEvent:
			return "event " + frame.ID + " " + string(frame.Event)
		default:
			return "response " + frame.ID + " " + string(frame.Result)
		}
	}

	frame, err := connections.DecodeBinaryFrame(raw)
	if err != nil {
		t.Fatalf("the server sent %x: %v", raw, err)
	}

	id := strconv.FormatUint(frame.ID, 10)

	switch frame.Tag {
	case connections.TagError:
		return "error " + id + " " + string(frame.Error.Code)
	case connections.TagEvent:
		return "event " + id + " " + string(frame.Payload)
	default:
		return "response " + id + " " + string(frame.Payload)
	}
}

func closeCode(err error) string {
	return strconv.Itoa(int(websocket.CloseStatus(err)))
}

// records keeps what a server logs.
type records struct {
	kept  *kept
	attrs []slog.Attr
}

type kept struct {
	mu      sync.Mutex
	records []slog.Record
}

func newRecords() *records { return &records{kept: &kept{}} }

func (r *records) Enabled(context.Context, slog.Level) bool { return true }

func (r *records) Handle(_ context.Context, record slog.Record) error {
	record = record.Clone()
	record.AddAttrs(r.attrs...)

	r.kept.mu.Lock()
	defer r.kept.mu.Unlock()

	r.kept.records = append(r.kept.records, record)

	return nil
}

func (r *records) WithAttrs(attrs []slog.Attr) slog.Handler {
	return &records{kept: r.kept, attrs: append(slices.Clone(r.attrs), attrs...)}
}

func (r *records) WithGroup(string) slog.Handler { return r }

func (r *records) errors() []slog.Record {
	r.kept.mu.Lock()
	defer r.kept.mu.Unlock()

	return slices.DeleteFunc(slices.Clone(r.kept.records), func(record slog.Record) bool { return record.Level < slog.LevelError })
}

// TestAnInternalErrorIsLoggedOnce has one call fail inside the server and
// others be refused or canceled. Only the failure is logged, once, with the
// method and how long it ran: the caller's message is the only other trace.
func TestAnInternalErrorIsLoggedOnce(t *testing.T) {
	t.Parallel()

	sockets, err := os.MkdirTemp("/tmp", "nr-") //nolint:usetesting // t.TempDir is too long for a Unix socket path.
	if err != nil {
		t.Fatal(err)
	}

	t.Cleanup(func() { _ = os.RemoveAll(sockets) })

	socket := filepath.Join(sockets, "s")
	logged := newRecords()
	serving, stop := context.WithCancel(context.Background())
	served := make(chan error, 1)

	registry := api.NewRegistry(
		api.Define("test.fail", "Fail inside the server.", func(context.Context, api.Owner, api.None) (api.None, error) {
			return api.None{}, errors.New("the disk is on fire")
		}),
		api.Stream("test.wait", "Say it back as an event, then wait to be canceled.", wait),
	)

	go func() {
		served <- connections.Serve(serving, registry, slog.New(logged), connections.Socket{Path: socket, Admit: connections.Owner})
	}()

	t.Cleanup(func() {
		stop()

		if err := <-served; err != nil {
			t.Errorf("the server stopped with %v", err)
		}
	})

	conn := dial(t, socket)

	for _, c := range []struct{ frames, want []string }{
		{[]string{`{"type":"request","id":"a","method":"test.fail"}`}, []string{"error a internal"}},
		{[]string{`{"type":"request","id":"b","method":"test.wait","params":{"wrong":1}}`}, []string{"error b bad_request"}},
		{[]string{`{"type":"request","id":"c","method":"test.wait","params":{"text":"hi"}}`, `{"type":"cancel","id":"c"}`}, []string{`event c {"text":"hi"}`, "error c canceled"}},
	} {
		for _, frame := range c.frames {
			send(t, conn, websocket.MessageText, frame)
		}

		for _, want := range c.want {
			if got := next(t, conn); got != want {
				t.Fatalf("the server sent %q, want %q", got, want)
			}
		}
	}

	failures := logged.errors()
	if len(failures) != 1 {
		t.Fatalf("the server logged %d errors, want the one internal failure", len(failures))
	}

	attrs := map[string]slog.Value{}

	failures[0].Attrs(func(attr slog.Attr) bool {
		attrs[attr.Key] = attr.Value

		return true
	})

	if attrs["method"].String() != "test.fail" || attrs["duration"].Kind() != slog.KindDuration || attrs["error"].String() != "test.fail: the disk is on fire" {
		t.Errorf("the failure was logged as %q with %v, want its method, its duration and its error", failures[0].Message, attrs)
	}
}

// TestAnIdleHTTPConnectionIsClosed makes one plain HTTP request and keeps
// the connection open after it. The server closes it once it has idled,
// instead of holding it for as long as the client likes.
func TestAnIdleHTTPConnectionIsClosed(t *testing.T) {
	t.Parallel()

	socket, _ := serve(t)
	dial(t, socket)

	conn, err := (&net.Dialer{}).DialContext(t.Context(), "unix", socket)
	if err != nil {
		t.Fatal(err)
	}

	t.Cleanup(func() { _ = conn.Close() })

	if _, writeErr := conn.Write([]byte("GET /api/help HTTP/1.1\r\nHost: nyte\r\n\r\n")); writeErr != nil {
		t.Fatal(writeErr)
	}

	reader := bufio.NewReader(conn)

	answer, err := http.ReadResponse(reader, nil)
	if err != nil {
		t.Fatal(err)
	}

	if _, err := io.Copy(io.Discard, answer.Body); err != nil {
		t.Fatal(err)
	}

	_ = answer.Body.Close()

	if err := conn.SetReadDeadline(time.Now().Add(within)); err != nil {
		t.Fatal(err)
	}

	if _, err := reader.ReadByte(); !errors.Is(err, io.EOF) {
		t.Errorf("an idle HTTP connection read %v, want the server to have closed it", err)
	}
}

// dialThrough opens the control WebSocket over a connection wrap makes of
// the socket's, compressed as every client's is.
func dialThrough(t *testing.T, socket string, wrap func(net.Conn) net.Conn) *websocket.Conn {
	t.Helper()

	dial(t, socket)

	client := &http.Client{Transport: &http.Transport{
		DialContext: func(ctx context.Context, _, _ string) (net.Conn, error) {
			conn, err := (&net.Dialer{}).DialContext(ctx, "unix", socket)
			if err != nil {
				return nil, err
			}

			return wrap(conn), nil
		},
	}}

	conn, _, err := websocket.Dial(t.Context(), "ws://nyte/api/control", &websocket.DialOptions{ //nolint:bodyclose // The connection owns the response of an upgrade.
		HTTPClient:           client,
		CompressionMode:      websocket.CompressionContextTakeover,
		CompressionThreshold: 512,
	})
	if err != nil {
		t.Fatal(err)
	}

	conn.SetReadLimit(-1)
	t.Cleanup(func() { _ = conn.CloseNow() })

	return conn
}

// slowLink reads at most 16 KiB every 10 ms, about 1.6 MB/s, as a phone on
// a poor link does.
type slowLink struct {
	net.Conn

	tick *time.Ticker
}

func (l *slowLink) Read(b []byte) (int, error) {
	<-l.tick.C

	return l.Conn.Read(b[:min(len(b), 16<<10)])
}

// deaf stops reading once deafened, as a client whose reader is wedged does,
// until it is closed.
type deaf struct {
	net.Conn

	deafened atomic.Bool
	once     sync.Once
	closed   chan struct{}
}

func (d *deaf) Read(b []byte) (int, error) {
	if d.deafened.Load() {
		<-d.closed

		return 0, net.ErrClosed
	}

	return d.Conn.Read(b)
}

func (d *deaf) Close() error {
	d.once.Do(func() { close(d.closed) })

	return d.Conn.Close()
}

// big is an event of 2 MiB that compression barely shrinks.
var big = func() text {
	random := make([]byte, 3<<19)
	_, _ = rand.NewChaCha8([32]byte{}).Read(random)

	return text{Text: base64.StdEncoding.EncodeToString(random)}
}()

// TestALargeEventOnASlowLinkArrivesWhole sends an event that takes longer
// to cross a slow link than a write may go without progress. Bytes keep
// moving, so the connection stays up and the event arrives whole.
func TestALargeEventOnASlowLinkArrivesWhole(t *testing.T) {
	t.Parallel()

	socket, _ := serve(t, api.Stream("test.big", "Send one large event.", func(_ context.Context, _ api.Owner, _ api.None, emit func(text) error) (api.None, error) {
		return api.None{}, emit(big)
	}))

	tick := time.NewTicker(10 * time.Millisecond)
	t.Cleanup(tick.Stop)

	conn := dialThrough(t, socket, func(conn net.Conn) net.Conn { return &slowLink{Conn: conn, tick: tick} })

	send(t, conn, websocket.MessageText, `{"type":"request","id":"a","method":"test.big"}`)

	started := time.Now()

	if got, want := next(t, conn), `event a {"text":"`+big.Text+`"}`; got != want {
		t.Fatalf("a 2 MiB event over a slow link arrived as %.80q…, want it whole", got)
	}

	if got := next(t, conn); got != "response a {}" {
		t.Errorf("after the event the call answered %.80q, want its empty result", got)
	}

	t.Logf("the event took %v", time.Since(started))
}

// TestAClientThatStopsReadingIsDropped sends a large event to a client that
// reads nothing. The write stalls, and the server drops the client instead
// of waiting on it.
func TestAClientThatStopsReadingIsDropped(t *testing.T) {
	t.Parallel()

	emitted := make(chan error, 1)

	socket, _ := serve(t, api.Stream("test.big", "Send one large event.", func(_ context.Context, _ api.Owner, _ api.None, emit func(text) error) (api.None, error) {
		err := emit(big)
		emitted <- err

		return api.None{}, err
	}))

	var end *deaf

	conn := dialThrough(t, socket, func(conn net.Conn) net.Conn {
		end = &deaf{Conn: conn, closed: make(chan struct{})}

		return end
	})

	end.deafened.Store(true)
	send(t, conn, websocket.MessageText, `{"type":"request","id":"a","method":"test.big"}`)

	select {
	case err := <-emitted:
		if err == nil {
			t.Error("a 2 MiB event to a client that reads nothing went out")
		}
	case <-time.After(within):
		t.Fatalf("the server was still writing to a client that reads nothing %v later", within)
	}
}

// TestOrderedCallsAreAnsweredInTheOrderSent holds the first of two ordered
// calls. The second waits for it to be answered, while a call that isn't
// ordered is answered at once.
func TestOrderedCallsAreAnsweredInTheOrderSent(t *testing.T) {
	t.Parallel()

	release := make(chan struct{})
	answer := func(context.Context, api.Owner, api.None) (api.None, error) { return api.None{}, nil }

	socket, _ := serve(t,
		api.Define("test.first", "Wait to be released.", func(ctx context.Context, _ api.Owner, _ api.None) (api.None, error) {
			select {
			case <-release:
			case <-ctx.Done():
			}

			return api.None{}, nil
		}, api.Ordered),
		api.Define("test.second", "Answer at once.", answer, api.Ordered),
		api.Define("test.other", "Answer at once.", answer),
	)

	conn := dial(t, socket)

	for _, method := range []string{"first", "second", "other"} {
		send(t, conn, websocket.MessageText, `{"type":"request","id":"`+method+`","method":"test.`+method+`"}`)
	}

	if got, want := next(t, conn), "response other {}"; got != want {
		t.Errorf("while an ordered call waited, a call that isn't ordered was answered %q, want %q", got, want)
	}

	close(release)

	for _, want := range []string{"response first {}", "response second {}"} {
		if got := next(t, conn); got != want {
			t.Errorf("the ordered calls were answered %q, want %q next", got, want)
		}
	}
}
