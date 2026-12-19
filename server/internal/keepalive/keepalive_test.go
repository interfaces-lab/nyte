package keepalive_test

import (
	"bytes"
	"net"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/coder/websocket"

	"github.com/interfaces-lab/nyte/server/internal/keepalive"
)

func TestWriteFragmentsLargeMessagesAndIdleReadDoesNotStall(t *testing.T) {
	t.Parallel()

	payload := bytes.Repeat([]byte("a"), 100<<10)
	got := make(chan []byte, 1)

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		session, err := keepalive.Accept(w, r, nil, keepalive.Limits{Quiet: time.Hour, Answer: time.Second, Stall: 5 * time.Second})
		if err != nil {
			t.Errorf("Accept: %v", err)
			return
		}
		defer session.Close()
		ws := session.Conn()

		_, msg, err := ws.Read(r.Context())
		if err != nil {
			t.Errorf("Read: %v", err)
			return
		}
		got <- msg
		if err := keepalive.Write(r.Context(), ws, websocket.MessageBinary, payload); err != nil {
			t.Errorf("Write: %v", err)
		}
	}))
	t.Cleanup(srv.Close)

	ws, _, err := websocket.Dial(t.Context(), "ws"+strings.TrimPrefix(srv.URL, "http"), nil) //nolint:bodyclose // The connection owns the response of an upgrade.
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = ws.CloseNow() })
	ws.SetReadLimit(int64(len(payload)))

	err = ws.Write(t.Context(), websocket.MessageText, []byte("ping"))
	if err != nil {
		t.Fatal(err)
	}
	if string(<-got) != "ping" {
		t.Fatalf("server did not receive initial message")
	}

	kind, echoed, err := ws.Read(t.Context())
	if err != nil {
		t.Fatal(err)
	}
	if kind != websocket.MessageBinary || !bytes.Equal(echoed, payload) {
		t.Fatalf("got kind=%v len=%d, want binary len=%d", kind, len(echoed), len(payload))
	}
}

func TestAPeerSilentAcrossASleepGetsAnotherWindowToAnswer(t *testing.T) {
	t.Parallel()

	slept := make(chan struct{}, 1)
	dropped := make(chan struct{})
	limits := keepalive.Dozing(keepalive.Limits{Quiet: 10 * time.Millisecond, Answer: 20 * time.Millisecond, Stall: 5 * time.Second}, slept)

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		session, err := keepalive.Accept(w, r, nil, limits)
		if err != nil {
			t.Errorf("Accept: %v", err)
			return
		}
		defer session.Close()
		ws := session.Conn()

		for {
			kind, msg, err := ws.Read(r.Context())
			if err != nil {
				close(dropped)
				return
			}
			if err := ws.Write(r.Context(), kind, msg); err != nil {
				return
			}
		}
	}))
	t.Cleanup(srv.Close)

	ws, _, err := websocket.Dial(t.Context(), "ws"+strings.TrimPrefix(srv.URL, "http"), nil) //nolint:bodyclose // The connection owns the response of an upgrade.
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = ws.CloseNow() })

	// The client reads nothing yet, so it answers no ping: it is asleep too.
	for range 3 {
		select {
		case <-slept:
		case <-dropped:
			t.Fatal("the server dropped a connection whose ping went unanswered while the machine slept")
		}
	}

	echoed := make(chan string, 1)
	go func() {
		_, msg, err := ws.Read(t.Context())
		if err == nil {
			echoed <- string(msg)
		}
		close(echoed)
	}()

	if err := ws.Write(t.Context(), websocket.MessageText, []byte("awake")); err != nil {
		t.Fatal(err)
	}
	if got := <-echoed; got != "awake" {
		t.Errorf("after waking the connection answered %q, want it to echo awake", got)
	}
}

// pacedConn is a connection whose writes each wait for a tick, as a slow
// network does.
type pacedConn struct {
	net.Conn
	tick *time.Ticker
}

func (c *pacedConn) Write(p []byte) (int, error) {
	<-c.tick.C
	return c.Conn.Write(p)
}

// pacedListener accepts connections as pacedConns that share tick.
type pacedListener struct {
	net.Listener
	tick *time.Ticker
}

func (l *pacedListener) Accept() (net.Conn, error) {
	conn, err := l.Listener.Accept()
	if err != nil {
		return nil, err
	}
	return &pacedConn{Conn: conn, tick: l.tick}, nil
}

func TestAnActivelyStreamingWriteIsNotDroppedByPing(t *testing.T) {
	t.Parallel()

	// Each 16 KiB piece takes one 25ms tick, so a 32 KiB fragment holds the
	// frame lock for about 50ms, longer than Answer (40ms). The write still
	// makes progress well inside Stall (500ms).
	tick := time.NewTicker(25 * time.Millisecond)
	t.Cleanup(tick.Stop)

	ln, err := (&net.ListenConfig{}).Listen(t.Context(), "tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}

	payload := bytes.Repeat([]byte("s"), 128<<10)
	writeErr := make(chan error, 1)
	srv := &httptest.Server{
		Listener: &pacedListener{Listener: ln, tick: tick},
		Config: &http.Server{Handler: http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			session, acceptErr := keepalive.Accept(w, r, nil, keepalive.Limits{
				Quiet:  15 * time.Millisecond,
				Answer: 40 * time.Millisecond,
				Stall:  500 * time.Millisecond,
			})
			if acceptErr != nil {
				writeErr <- acceptErr
				return
			}
			defer session.Close()
			ws := session.Conn()
			ws.CloseRead(r.Context())
			writeErr <- keepalive.Write(r.Context(), ws, websocket.MessageBinary, payload)
		})},
	}
	srv.Start()
	t.Cleanup(srv.Close)

	ws, _, err := websocket.Dial(t.Context(), "ws"+strings.TrimPrefix(srv.URL, "http"), nil) //nolint:bodyclose // The connection owns the response of an upgrade.
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = ws.CloseNow() })
	ws.SetReadLimit(int64(len(payload)))

	kind, got, err := ws.Read(t.Context())
	if err != nil {
		t.Fatalf("reading streamed payload failed (writeErr=%v): %v", <-writeErr, err)
	}
	if kind != websocket.MessageBinary || !bytes.Equal(got, payload) {
		t.Fatalf("got kind=%v len=%d, want binary len=%d (writeErr=%v)", kind, len(got), len(payload), <-writeErr)
	}
	if err := <-writeErr; err != nil {
		t.Fatalf("server Write failed: %v", err)
	}
}
