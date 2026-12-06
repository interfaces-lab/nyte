package ports_test

import (
	"bufio"
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json/jsontext"
	"encoding/json/v2"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/app"
	"github.com/interfaces-lab/nyte/server/client"
	"github.com/interfaces-lab/nyte/server/connections"
	"github.com/interfaces-lab/nyte/server/data"
	"github.com/interfaces-lab/nyte/server/ports"
)

type params = map[string]any

// rig is a server on a real socket with the owner connected to it.
type rig struct {
	owner  *client.Client
	socket string
}

func start(t *testing.T) rig {
	t.Helper()

	sockets, err := os.MkdirTemp("/tmp", "np-") //nolint:usetesting // t.TempDir is too long for a Unix socket path.
	if err != nil {
		t.Fatal(err)
	}

	t.Cleanup(func() { _ = os.RemoveAll(sockets) })

	server, err := app.New(t.Context(), app.Options{Version: "test", Build: "test", Database: filepath.Join(t.TempDir(), "nyte.db"), Workspace: t.TempDir(), Attachments: t.TempDir(), Stop: func() {}})
	if err != nil {
		t.Fatal(err)
	}

	log := slog.New(slog.NewTextHandler(t.Output(), &slog.HandlerOptions{Level: slog.LevelWarn}))
	socket := filepath.Join(sockets, "o")
	serving, stopServing := context.WithCancel(context.Background())
	served := make(chan error, 1)

	go func() {
		served <- connections.Serve(serving, server.API, log, connections.Socket{Path: socket, Caller: func(uint64) api.Caller { return api.Owner{} }, Routes: server.Routes})
	}()

	t.Cleanup(func() {
		stopServing()

		if err := errors.Join(<-served, server.Close()); err != nil {
			t.Errorf("the server stopped with %v", err)
		}
	})

	deadline := time.Now().Add(10 * time.Second)

	for {
		owner, err := client.Dial(t.Context(), socket)
		if err == nil {
			t.Cleanup(func() { _ = owner.Close() })

			return rig{owner: owner, socket: socket}
		}

		if time.Now().After(deadline) {
			t.Fatalf("the server never listened on %s: %v", socket, err)
		}

		time.Sleep(time.Millisecond)
	}
}

// open asks the server for a stream to a port on its machine and opens it.
func (r rig) open(t *testing.T, port int) *data.Stream {
	t.Helper()

	var forward ports.Forward

	if err := r.owner.Call(t.Context(), "ports.forward", params{"port": port}, &forward); err != nil {
		t.Fatalf("ports.forward %d: %v", port, err)
	}

	stream, err := data.Dial(t.Context(), connections.Client(r.socket), "ws://nyte"+data.Path, forward.Ticket)
	if err != nil {
		t.Fatalf("redeeming the ticket for port %d: %v", port, err)
	}

	t.Cleanup(func() { _ = stream.Close() })

	return stream
}

func portOf(t *testing.T, address net.Addr) int {
	t.Helper()

	return address.(*net.TCPAddr).Port
}

func TestTheListShowsAListenerUntilItCloses(t *testing.T) {
	t.Parallel()

	r := start(t)

	listener, err := (&net.ListenConfig{}).Listen(t.Context(), "tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}

	want := ports.Port{Port: portOf(t, listener.Addr()), Address: "127.0.0.1", PID: os.Getpid(), Command: strings.Join(os.Args, " ")}

	var listed ports.Listening

	if err = r.owner.Call(t.Context(), "ports.list", nil, &listed); err != nil {
		t.Fatal(err)
	}

	if !listed.Complete || !slices.Contains(listed.Ports, want) {
		t.Errorf("ports.list answered complete %t and %d ports, want it complete and holding %+v", listed.Complete, len(listed.Ports), want)
	}

	// The first event is the list as it is; the listener closes once the
	// watch has seen it, and the watch ends when a whole list leaves it out.
	seen := false

	err = r.owner.Stream(t.Context(), "ports.watch", nil, func(event jsontext.Value) error {
		var now ports.Listening

		if decodeErr := json.Unmarshal(event, &now); decodeErr != nil {
			return decodeErr
		}

		switch {
		case !seen && !slices.Contains(now.Ports, want):
			return fmt.Errorf("the watch's first event doesn't hold %+v", want)
		case !seen:
			seen = true

			return listener.Close()
		case now.Complete && !slices.ContainsFunc(now.Ports, func(p ports.Port) bool { return p.Port == want.Port }):
			return io.EOF
		}

		return nil
	}, nil)
	if !errors.Is(err, io.EOF) {
		t.Errorf("the watch ended with %v, want it to report the listener closed", err)
	}
}

func TestAForwardCarriesBytesBothWays(t *testing.T) {
	t.Parallel()

	r := start(t)

	t.Run("an HTTP request and a large body", func(t *testing.T) {
		t.Parallel()

		target := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, req *http.Request) {
			body, err := io.ReadAll(req.Body)
			if err != nil {
				http.Error(w, err.Error(), http.StatusBadRequest)

				return
			}

			sum := sha256.Sum256(body)
			w.Header().Set("Body-Sha256", hex.EncodeToString(sum[:]))
			_, _ = w.Write(bytes.Repeat(body, 2))
		}))
		t.Cleanup(target.Close)

		// Several windows each way, while the other side is busy elsewhere.
		body := bytes.Repeat([]byte("0123456789abcdef"), 5*data.Window/16)
		stream := r.open(t, portOf(t, target.Listener.Addr()))
		request := fmt.Sprintf("POST / HTTP/1.1\r\nHost: test\r\nContent-Length: %d\r\nConnection: close\r\n\r\n", len(body))

		if _, err := stream.Write(append([]byte(request), body...)); err != nil {
			t.Fatal(err)
		}

		response, err := http.ReadResponse(bufio.NewReader(stream), nil)
		if err != nil {
			t.Fatal(err)
		}

		defer func() { _ = response.Body.Close() }()

		echoed, err := io.ReadAll(response.Body)
		if err != nil {
			t.Fatal(err)
		}

		if sum := sha256.Sum256(body); response.StatusCode != http.StatusOK || response.Header.Get("Body-Sha256") != hex.EncodeToString(sum[:]) || !bytes.Equal(echoed, bytes.Repeat(body, 2)) {
			t.Errorf("the request came through as %s with %s, and %d bytes came back; want %x and twice the %d bytes sent", response.Status, response.Header.Get("Body-Sha256"), len(echoed), sum, len(body))
		}
	})

	t.Run("a half-close each way", func(t *testing.T) {
		t.Parallel()

		target, err := (&net.ListenConfig{}).Listen(t.Context(), "tcp", "127.0.0.1:0")
		if err != nil {
			t.Fatal(err)
		}

		t.Cleanup(func() { _ = target.Close() })

		// The target reads until the other side has ended its writing, then
		// answers with how much it got and ends its own.
		go func() {
			conn, acceptErr := target.Accept()
			if acceptErr != nil {
				return
			}

			defer func() { _ = conn.Close() }()

			got, _ := io.Copy(io.Discard, conn)
			_, _ = fmt.Fprintf(conn, "got %d bytes", got)
		}()

		stream := r.open(t, portOf(t, target.Addr()))
		sent := 3 * data.Window

		if _, err = stream.Write(make([]byte, sent)); err != nil {
			t.Fatal(err)
		}

		if err = stream.CloseWrite(); err != nil {
			t.Fatal(err)
		}

		answer, err := io.ReadAll(stream)
		if want := "got " + strconv.Itoa(sent) + " bytes"; err != nil || string(answer) != want {
			t.Errorf("after the half-close the stream read %q, %v; want %q and the end", answer, err, want)
		}

		if err := stream.Close(); err != nil {
			t.Errorf("closing the finished stream answered %v", err)
		}
	})

	t.Run("a port nothing listens on", func(t *testing.T) {
		t.Parallel()

		closed, err := (&net.ListenConfig{}).Listen(t.Context(), "tcp", "127.0.0.1:0")
		if err != nil {
			t.Fatal(err)
		}

		port := portOf(t, closed.Addr())
		_ = closed.Close()

		stream := r.open(t, port)

		_, err = stream.Read(make([]byte, 1))
		if reset, ok := errors.AsType[*data.ResetError](err); !ok || !strings.Contains(reset.Reason, "refused") {
			t.Errorf("reading a stream to a closed port answered %v, want a reset saying the connection was refused", err)
		}
	})

	t.Run("a port out of range", func(t *testing.T) {
		t.Parallel()

		refused := r.owner.Call(t.Context(), "ports.forward", params{"port": 70000}, nil)
		if bad, ok := errors.AsType[*api.Error](refused); !ok || bad.Code != api.CodeBadRequest {
			t.Errorf("ports.forward to port 70000 answered %v, want bad_request", refused)
		}
	})
}
