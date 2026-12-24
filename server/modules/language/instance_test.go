package language

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json/jsontext"
	"encoding/json/v2"
	"errors"
	"fmt"
	"io"
	"runtime"
	"strings"
	"sync"
	"testing"
	"testing/synctest"

	"github.com/interfaces-lab/nyte/server/workspace"
)

type lockedBuffer struct {
	mu  sync.Mutex
	buf bytes.Buffer
}

func (b *lockedBuffer) Write(p []byte) (int, error) {
	b.mu.Lock()
	defer b.mu.Unlock()
	return b.buf.Write(p)
}

func (b *lockedBuffer) Close() error { return nil }

func (b *lockedBuffer) String() string {
	b.mu.Lock()
	defer b.mu.Unlock()
	return b.buf.String()
}

func TestNullIDNotificationGetsNoReply(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		out := &lockedBuffer{}
		in := &instance{
			server:  &servers[0],
			stdin:   out,
			waiting: map[int64]chan message{},
			pushed:  map[string]*pushed{},
		}
		body := `{"jsonrpc":"2.0","id":null,"method":"window/logMessage","params":{"type":3,"message":"hi"}}`
		frame := fmt.Sprintf("Content-Length: %d\r\n\r\n%s", len(body), body)
		if err := in.receive(t.Context(), bufio.NewReader(strings.NewReader(frame))); !errors.Is(err, io.EOF) {
			t.Fatalf("receive returned %v, want io.EOF", err)
		}
		synctest.Wait()
		if got := out.String(); got != "" {
			t.Fatalf("null-id notification produced reply %q, want none", got)
		}
	})
}

func pipeServer(srv *server, dir string, handle func(m message, send func(outMessage))) (*Server, func()) {
	stdoutR, stdoutW := io.Pipe()
	stdinR, stdinW := io.Pipe()
	in := &instance{
		server:    srv,
		root:      dir,
		folder:    dir,
		files:     workspace.New(dir, nil),
		ready:     make(chan struct{}),
		done:      make(chan struct{}),
		stdin:     stdinW,
		shown:     map[string]shown{},
		closed:    map[string]int{},
		state:     StateReady,
		waiting:   map[int64]chan message{},
		pushed:    map[string]*pushed{},
		holds:     map[string]int{},
		refreshed: make(chan struct{}),
		watchers:  map[string][]watcher{},
		dynamic:   map[string]string{},
	}
	close(in.ready)
	var writeMu sync.Mutex
	send := func(m outMessage) {
		m.JSONRPC = "2.0"
		body, _ := json.Marshal(m)
		writeMu.Lock()
		_, _ = fmt.Fprintf(stdoutW, "Content-Length: %d\r\n\r\n%s", len(body), body)
		writeMu.Unlock()
	}
	var wg sync.WaitGroup
	wg.Add(2)
	go func() {
		defer wg.Done()
		_ = in.receive(context.Background(), bufio.NewReader(stdoutR))
	}()
	go func() {
		defer wg.Done()
		r := bufio.NewReader(stdinR)
		for {
			body, err := frame(r)
			if err != nil {
				return
			}
			var m message
			if json.Unmarshal(body, &m) == nil {
				handle(m, send)
			}
		}
	}()
	return &Server{in: in, folder: dir, release: func() {}}, func() {
		_ = stdoutW.Close()
		_ = stdinW.Close()
		_ = stdinR.Close()
		wg.Wait()
		_ = stdoutR.Close()
	}
}

func TestCanceledQueuedCommandIsNotDispatched(t *testing.T) {
	t.Parallel()
	var (
		mu       sync.Mutex
		seen     []string
		heldID   jsontext.Value
		holdSeen = make(chan struct{})
		release  = make(chan struct{})
	)
	s, stop := pipeServer(&servers[0], t.TempDir(), func(m message, send func(outMessage)) {
		if m.Method != "workspace/executeCommand" {
			return
		}
		var p struct {
			Command string `json:"command"`
		}
		_ = json.Unmarshal(m.Params, &p)
		mu.Lock()
		seen = append(seen, p.Command)
		mu.Unlock()
		if p.Command == "hold" {
			heldID = m.ID
			close(holdSeen)
			go func() {
				<-release
				send(outMessage{ID: heldID, Result: jsontext.Value("null")})
			}()
			return
		}
		send(outMessage{ID: m.ID, Result: jsontext.Value("null")})
	})
	defer stop()

	ctxA := t.Context()
	ctxB, cancelB := context.WithCancel(t.Context())
	doneA := make(chan error, 1)
	go func() {
		_, _, err := s.Collect(ctxA, "workspace/executeCommand", map[string]any{"command": "hold"})
		doneA <- err
	}()
	<-holdSeen
	cancelB()
	if _, _, err := s.Collect(ctxB, "workspace/executeCommand", map[string]any{"command": "queued"}); !errors.Is(err, context.Canceled) {
		t.Fatalf("queued Collect returned %v, want context.Canceled", err)
	}
	runtime.Gosched()
	close(release)
	if err := <-doneA; err != nil {
		t.Fatalf("hold Collect returned %v", err)
	}
	if _, _, err := s.Collect(ctxA, "workspace/executeCommand", map[string]any{"command": "after"}); err != nil {
		t.Fatalf("after Collect returned %v", err)
	}
	mu.Lock()
	got := append([]string(nil), seen...)
	mu.Unlock()
	if len(got) != 2 || got[0] != "hold" || got[1] != "after" {
		t.Fatalf("server saw commands %v, want [hold after]", got)
	}
}
