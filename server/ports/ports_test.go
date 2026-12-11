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
	"github.com/interfaces-lab/nyte/server/client"
	"github.com/interfaces-lab/nyte/server/connections"
	"github.com/interfaces-lab/nyte/server/data"
	"github.com/interfaces-lab/nyte/server/ports"
)

type params = map[string]any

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

	serving, stopServing := context.WithCancel(context.Background())
	channel := data.New(serving, data.TicketTTL)
	reg := api.NewRegistry(ports.New(channel).Methods()...)

	log := slog.New(slog.NewTextHandler(t.Output(), &slog.HandlerOptions{Level: slog.LevelWarn}))
	socket := filepath.Join(sockets, "o")
	served := make(chan error, 1)
	go func() {
		served <- connections.Serve(serving, reg, log, connections.Socket{
			Path:   socket,
			Admit:  connections.Owner,
			Routes: map[string]http.Handler{"GET " + data.Path: channel},
		})
	}()
	t.Cleanup(func() {
		stopServing()
		channel.Close()
		if err := <-served; err != nil {
			t.Errorf("server stopped with %v", err)
		}
	})

	for deadline := time.Now().Add(10 * time.Second); ; {
		owner, err := client.Dial(t.Context(), socket)
		if err == nil {
			t.Cleanup(func() { _ = owner.Close() })
			return rig{owner: owner, socket: socket}
		}
		if time.Now().After(deadline) {
			t.Fatalf("server never listened on %s: %v", socket, err)
		}
		time.Sleep(time.Millisecond)
	}
}

func listenTCP(t *testing.T) (net.Listener, int) {
	t.Helper()
	listener, err := (&net.ListenConfig{}).Listen(t.Context(), "tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = listener.Close() })
	return listener, listener.Addr().(*net.TCPAddr).Port
}

func (r rig) open(t *testing.T, port int) *data.Stream {
	t.Helper()
	var forward ports.Forward
	if err := r.owner.Call(t.Context(), "ports.forward", params{"port": port}, &forward); err != nil {
		t.Fatalf("ports.forward %d: %v", port, err)
	}
	stream, err := data.Dial(t.Context(), connections.Client(r.socket), "ws://nyte"+data.Path, forward.Ticket)
	if err != nil {
		t.Fatalf("redeeming ticket for port %d: %v", port, err)
	}
	t.Cleanup(func() { _ = stream.Close() })
	return stream
}

func TestTheListShowsAListenerUntilItCloses(t *testing.T) {
	t.Parallel()

	r := start(t)
	listener, port := listenTCP(t)
	want := ports.Port{Port: port, Address: "127.0.0.1", PID: os.Getpid(), Command: strings.Join(os.Args, " ")}

	var listed ports.Listening
	if err := r.owner.Call(t.Context(), "ports.list", nil, &listed); err != nil {
		t.Fatal(err)
	}
	if !listed.Complete || !slices.Contains(listed.Ports, want) {
		t.Errorf("ports.list = complete:%t (%d ports), want complete containing %+v", listed.Complete, len(listed.Ports), want)
	}

	seen := false
	err := r.owner.Stream(t.Context(), "ports.watch", nil, func(event jsontext.Value) error {
		var now ports.Listening
		if decodeErr := json.Unmarshal(event, &now); decodeErr != nil {
			return decodeErr
		}
		switch {
		case !seen && !slices.Contains(now.Ports, want):
			return fmt.Errorf("first event missing %+v", want)
		case !seen:
			seen = true
			return listener.Close()
		case now.Complete && !slices.ContainsFunc(now.Ports, func(p ports.Port) bool { return p.Port == want.Port }):
			return io.EOF
		}
		return nil
	}, nil)
	if !errors.Is(err, io.EOF) {
		t.Errorf("watch ended with %v, want EOF after listener closed", err)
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

		body := bytes.Repeat([]byte("0123456789abcdef"), 5*data.Window/16)
		stream := r.open(t, target.Listener.Addr().(*net.TCPAddr).Port)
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
			t.Errorf("status=%s sha=%s len=%d; want 200 %x %d", response.Status, response.Header.Get("Body-Sha256"), len(echoed), sum, 2*len(body))
		}
	})

	t.Run("a half-close each way", func(t *testing.T) {
		t.Parallel()

		target, port := listenTCP(t)
		go func() {
			conn, err := target.Accept()
			if err != nil {
				return
			}
			defer func() { _ = conn.Close() }()
			got, _ := io.Copy(io.Discard, conn)
			_, _ = fmt.Fprintf(conn, "got %d bytes", got)
		}()

		stream := r.open(t, port)
		sent := 3 * data.Window
		if _, err := stream.Write(make([]byte, sent)); err != nil {
			t.Fatal(err)
		}
		if err := stream.CloseWrite(); err != nil {
			t.Fatal(err)
		}

		answer, err := io.ReadAll(stream)
		if want := "got " + strconv.Itoa(sent) + " bytes"; err != nil || string(answer) != want {
			t.Errorf("read %q, %v; want %q", answer, err, want)
		}
		if err := stream.Close(); err != nil {
			t.Errorf("Close: %v", err)
		}
	})

	t.Run("a port nothing listens on", func(t *testing.T) {
		t.Parallel()

		closed, port := listenTCP(t)
		_ = closed.Close()

		stream := r.open(t, port)
		_, err := stream.Read(make([]byte, 1))
		if reset, ok := errors.AsType[*data.ResetError](err); !ok || !strings.Contains(reset.Reason, "refused") {
			t.Errorf("read closed port = %v, want ResetError containing refused", err)
		}
	})

	t.Run("a port out of range", func(t *testing.T) {
		t.Parallel()

		refused := r.owner.Call(t.Context(), "ports.forward", params{"port": 70000}, nil)
		if bad, ok := errors.AsType[*api.Error](refused); !ok || bad.Code != api.CodeBadRequest {
			t.Errorf("ports.forward(70000) = %v, want bad_request", refused)
		}
	})
}

func TestAForwardBelongsToTheConnectionThatAskedForIt(t *testing.T) {
	t.Parallel()

	r := start(t)
	target, port := listenTCP(t)
	go func() {
		for {
			conn, err := target.Accept()
			if err != nil {
				return
			}
			go func() {
				_, _ = io.Copy(conn, conn)
				_ = conn.Close()
			}()
		}
	}()

	asker, err := client.Dial(t.Context(), r.socket)
	if err != nil {
		t.Fatal(err)
	}

	var unused, used ports.Forward
	for _, forward := range []*ports.Forward{&unused, &used} {
		if callErr := asker.Call(t.Context(), "ports.forward", params{"port": port}, forward); callErr != nil {
			t.Fatal(callErr)
		}
	}

	stream, err := data.Dial(t.Context(), connections.Client(r.socket), "ws://nyte"+data.Path, used.Ticket)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { stream.Reset("test ended") })

	if _, err := stream.Write([]byte("hi\n")); err != nil {
		t.Fatal(err)
	}
	if line, err := bufio.NewReader(stream).ReadString('\n'); err != nil || line != "hi\n" {
		t.Fatalf("echo = %q, %v", line, err)
	}
	if err := asker.Close(); err != nil {
		t.Fatal(err)
	}

	ended := make(chan error, 1)
	go func() {
		_, readErr := stream.Read(make([]byte, 1))
		ended <- readErr
	}()

	select {
	case err := <-ended:
		if _, ok := errors.AsType[*data.ResetError](err); !ok {
			t.Errorf("read after owner closed = %v, want ResetError", err)
		}
	case <-time.After(10 * time.Second):
		t.Fatal("stream still open 10s after owner closed")
	}

	if late, err := data.Dial(t.Context(), connections.Client(r.socket), "ws://nyte"+data.Path, unused.Ticket); !errors.Is(err, data.ErrRejectedTicket) {
		if late != nil {
			late.Reset("test ended")
		}
		t.Errorf("redeem after owner closed = %v, want %v", err, data.ErrRejectedTicket)
	}
}
