package data_test

import (
	"bytes"
	"context"
	"errors"
	"io"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/coder/websocket"

	"github.com/interfaces-lab/nyte/server/connections"
	"github.com/interfaces-lab/nyte/server/data"
)

// serve puts a data server on a Unix socket of its own and returns the
// client that reaches it.
func serve(t *testing.T, ttl time.Duration) (*data.Server, *http.Client) {
	t.Helper()

	sockets, err := os.MkdirTemp("/tmp", "nd-") //nolint:usetesting // t.TempDir is too long for a Unix socket path.
	if err != nil {
		t.Fatal(err)
	}

	t.Cleanup(func() { _ = os.RemoveAll(sockets) })

	path := filepath.Join(sockets, "s")

	listener, err := (&net.ListenConfig{}).Listen(t.Context(), "unix", path)
	if err != nil {
		t.Fatal(err)
	}

	server := data.New(context.Background(), ttl)
	mux := http.NewServeMux()
	mux.Handle("GET "+data.Path, server)

	httpServer := &http.Server{Handler: mux, ReadHeaderTimeout: time.Second}
	served := make(chan error, 1)

	go func() { served <- httpServer.Serve(listener) }()

	t.Cleanup(func() {
		server.Close()

		if err := errors.Join(httpServer.Close(), <-served); !errors.Is(err, http.ErrServerClosed) {
			t.Errorf("the data server stopped with %v", err)
		}
	})

	return server, connections.Client(path)
}

const address = "ws://nyte" + data.Path

func TestATicketOpensOneStreamOnceAndOnlyBeforeItExpires(t *testing.T) {
	t.Parallel()

	t.Run("a second redeem", func(t *testing.T) {
		t.Parallel()

		server, client := serve(t, data.TicketTTL)
		opened := make(chan struct{}, 2)

		ticket, expires := server.Issue(func(context.Context, *data.Stream) { opened <- struct{}{} })
		if until := time.Until(expires); until <= 0 || until > data.TicketTTL {
			t.Errorf("the ticket expires in %v, want within %v", until, data.TicketTTL)
		}

		first, err := data.Dial(t.Context(), client, address, ticket.String())
		if err != nil {
			t.Fatalf("the first redeem failed: %v", err)
		}

		defer func() { _ = first.Close() }()

		if _, err := data.Dial(t.Context(), client, address, ticket.String()); !errors.Is(err, data.RejectTicket) {
			t.Errorf("the second redeem answered %v, want %v", err, data.RejectTicket)
		}

		<-opened

		if len(opened) != 0 {
			t.Error("the ticket opened its stream twice")
		}
	})

	t.Run("an expired ticket", func(t *testing.T) {
		t.Parallel()

		// A nanosecond has passed by the time the handshake is read.
		server, client := serve(t, time.Nanosecond)
		ticket, _ := server.Issue(func(context.Context, *data.Stream) { t.Error("an expired ticket opened its stream") })

		if _, err := data.Dial(t.Context(), client, address, ticket.String()); !errors.Is(err, data.RejectTicket) {
			t.Errorf("redeeming an expired ticket answered %v, want %v", err, data.RejectTicket)
		}
	})
}

// Each side ends its writing on its own, and reads what the other sent until
// that side ends its own, as a TCP half-close does. More than a window goes
// each way, so each side's writing waits on the other's reading.
func TestEachSideEndsItsWritingAndReadsOn(t *testing.T) {
	t.Parallel()

	server, client := serve(t, data.TicketTTL)
	up, down := bytes.Repeat([]byte("up."), data.Window), bytes.Repeat([]byte("down"), data.Window)
	got := make(chan []byte, 1)

	ticket, _ := server.Issue(func(_ context.Context, stream *data.Stream) {
		read, err := io.ReadAll(stream)
		if err != nil {
			t.Errorf("the server read %v", err)
		}

		got <- read

		if _, err := stream.Write(down); err != nil {
			t.Errorf("the server wrote %v", err)
		}

		if err := stream.CloseWrite(); err != nil {
			t.Errorf("the server ended its writing with %v", err)
		}
	})

	stream, err := data.Dial(t.Context(), client, address, ticket.String())
	if err != nil {
		t.Fatal(err)
	}

	if _, err = stream.Write(up); err != nil {
		t.Fatal(err)
	}

	if err = stream.CloseWrite(); err != nil {
		t.Fatal(err)
	}

	back, err := io.ReadAll(stream)
	if err != nil {
		t.Fatalf("after ending its writing the client read %v", err)
	}

	if !bytes.Equal(<-got, up) || !bytes.Equal(back, down) {
		t.Error("the bytes that arrived aren't the bytes sent")
	}

	if err := stream.Close(); err != nil {
		t.Errorf("closing a finished stream answered %v", err)
	}
}

func TestASideThatSendsPastTheWindowIsReset(t *testing.T) {
	t.Parallel()

	server, client := serve(t, data.TicketTTL)
	reset := make(chan error, 1)

	// The server doesn't read, so nothing it was sent is acknowledged.
	ticket, _ := server.Issue(func(ctx context.Context, stream *data.Stream) {
		<-ctx.Done()

		_, err := stream.Write([]byte("x"))
		reset <- err
	})

	ws, _, err := websocket.Dial(t.Context(), address, &websocket.DialOptions{HTTPClient: client, Subprotocols: []string{data.Bytes}}) //nolint:bodyclose // The connection owns the response of an upgrade.
	if err != nil {
		t.Fatal(err)
	}

	defer func() { _ = ws.CloseNow() }()

	if err := ws.Write(t.Context(), websocket.MessageBinary, append([]byte{0x01}, ticket[:]...)); err != nil {
		t.Fatal(err)
	}

	if _, welcome, err := ws.Read(t.Context()); err != nil || !bytes.Equal(welcome, []byte{0x81}) {
		t.Fatalf("the handshake answered %x, %v", welcome, err)
	}

	chunk := append([]byte{0x04}, make([]byte, data.MaxChunk)...)

	for range data.Window / data.MaxChunk {
		if err := ws.Write(t.Context(), websocket.MessageBinary, chunk); err != nil {
			t.Fatal(err)
		}
	}

	if err := ws.Write(t.Context(), websocket.MessageBinary, []byte{0x04, 'x'}); err != nil {
		t.Fatal(err)
	}

	if _, _, err := ws.Read(t.Context()); websocket.CloseStatus(err) != data.CloseReset {
		t.Errorf("sending past the window ended with %v, want the close code %d", err, data.CloseReset)
	}

	if err, ok := errors.AsType[*data.ResetError](<-reset); !ok {
		t.Errorf("the server's side of the stream ended with %v, want a reset", err)
	}
}
