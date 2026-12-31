package ports_test

import (
	"bufio"
	"errors"
	"fmt"
	"io"
	"net"
	"os"
	"slices"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/interfaces-lab/nyte/server/client"
	"github.com/interfaces-lab/nyte/server/connections"
	"github.com/interfaces-lab/nyte/server/internal/data"
	"github.com/interfaces-lab/nyte/server/internal/nytetest"
	"github.com/interfaces-lab/nyte/server/modules/ports"
)

type params = nytetest.Params

func listenTCP(t *testing.T) (net.Listener, int) {
	t.Helper()
	listener, err := (&net.ListenConfig{}).Listen(t.Context(), "tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = listener.Close() })
	return listener, listener.Addr().(*net.TCPAddr).Port
}

func open(t *testing.T, owner *nytetest.Client, port int) *data.Stream {
	t.Helper()
	ticket := owner.Call("ports.forward", params{"port": port}).String("ticket")
	stream, err := data.Dial(t.Context(), connections.Client(owner.Socket()), "ws://nyte"+data.Path, ticket)
	if err != nil {
		t.Fatalf("redeeming ticket for port %d: %v", port, err)
	}
	t.Cleanup(func() { _ = stream.Close() })
	return stream
}

func TestTheListShowsAListenerUntilItCloses(t *testing.T) {
	t.Parallel()

	owner := nytetest.New(t).Owner()
	listener, port := listenTCP(t)
	want := ports.Port{Port: port, Address: "127.0.0.1", PID: os.Getpid(), Command: strings.Join(os.Args, " ")}

	watch := owner.Watch("ports.watch", nil)
	if !slices.Contains(watch.Next().Decode[ports.Listening]("").Ports, want) {
		t.Fatalf("first event missing %+v", want)
	}
	if err := listener.Close(); err != nil {
		t.Fatal(err)
	}
	watch.Until(func(event *nytetest.JSON) bool {
		now := event.Decode[ports.Listening]("")
		return !slices.ContainsFunc(now.Ports, func(p ports.Port) bool { return p.Port == want.Port })
	})
}

func TestAForwardCarriesBytesBothWays(t *testing.T) {
	t.Parallel()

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

		stream := open(t, nytetest.New(t).Owner(), port)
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

		stream := open(t, nytetest.New(t).Owner(), port)
		_, err := stream.Read(make([]byte, 1))
		if reset, ok := errors.AsType[*data.ResetError](err); !ok || !strings.Contains(reset.Reason, "refused") {
			t.Errorf("read closed port = %v, want ResetError containing refused", err)
		}
	})
}

func TestAForwardBelongsToTheConnectionThatAskedForIt(t *testing.T) {
	t.Parallel()

	owner := nytetest.New(t).Owner()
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

	asker, err := client.Dial(t.Context(), owner.Socket())
	if err != nil {
		t.Fatal(err)
	}

	var unused, used ports.Forward
	for _, forward := range []*ports.Forward{&unused, &used} {
		if err := asker.Call(t.Context(), "ports.forward", params{"port": port}, forward); err != nil {
			t.Fatal(err)
		}
	}

	stream, err := data.Dial(t.Context(), connections.Client(owner.Socket()), "ws://nyte"+data.Path, used.Ticket)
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
		_, err := stream.Read(make([]byte, 1))
		ended <- err
	}()

	select {
	case err := <-ended:
		if _, ok := errors.AsType[*data.ResetError](err); !ok {
			t.Errorf("read after owner closed = %v, want ResetError", err)
		}
	case <-time.After(10 * time.Second):
		t.Fatal("stream still open 10s after owner closed")
	}

	if late, err := data.Dial(t.Context(), connections.Client(owner.Socket()), "ws://nyte"+data.Path, unused.Ticket); !errors.Is(err, data.ErrRejectedTicket) {
		if late != nil {
			late.Reset("test ended")
		}
		t.Errorf("redeem after owner closed = %v, want %v", err, data.ErrRejectedTicket)
	}
}
