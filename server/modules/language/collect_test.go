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
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/interfaces-lab/nyte/server/workspace"
)

type noopReviewer struct{}

func (noopReviewer) Reviewing(string) bool                         { return false }
func (noopReviewer) Saved(context.Context, string, []byte, []byte) {}
func (noopReviewer) Moved(context.Context, string, string)         {}
func (noopReviewer) Removed(context.Context, string)               {}

func testInstance(t *testing.T, dir string) (s *Server, in *instance, fromServer *io.PipeWriter, toServer *bufio.Reader, cleanup func()) {
	t.Helper()
	stdoutR, stdoutW := io.Pipe()
	stdinR, stdinW := io.Pipe()
	in = &instance{
		server:    &servers[0],
		root:      dir,
		folder:    dir,
		files:     workspace.New(dir, noopReviewer{}),
		done:      make(chan struct{}),
		ready:     make(chan struct{}),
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
	s = &Server{in: in, folder: dir, release: func() {}}
	recvDone := make(chan struct{})
	go func() {
		defer close(recvDone)
		_ = in.receive(context.Background(), bufio.NewReader(stdoutR))
	}()
	cleanup = func() {
		_ = stdoutW.Close()
		_ = stdinW.Close()
		_ = stdinR.Close()
		<-recvDone
		_ = stdoutR.Close()
	}
	return s, in, stdoutW, bufio.NewReader(stdinR), cleanup
}

func writeFrame(w io.Writer, v any) error {
	body, err := json.Marshal(v)
	if err != nil {
		return err
	}
	_, err = fmt.Fprintf(w, "Content-Length: %d\r\n\r\n%s", len(body), body)
	return err
}

func frameBytes(v any) []byte {
	var buf bytes.Buffer
	if err := writeFrame(&buf, v); err != nil {
		panic(err)
	}
	return buf.Bytes()
}

func readTestFrame(r *bufio.Reader) (message, error) {
	body, err := frame(r)
	if err != nil {
		return message{}, err
	}
	var m message
	if err := json.Unmarshal(body, &m); err != nil {
		return message{}, err
	}
	return m, nil
}

func applyEditParams(file, text string) map[string]any {
	return map[string]any{
		"edit": map[string]any{
			"changes": map[string]any{
				fileURI(file): []any{
					map[string]any{
						"range": map[string]any{
							"start": map[string]any{"line": 0, "character": 0},
							"end":   map[string]any{"line": 0, "character": 6},
						},
						"newText": text,
					},
				},
			},
		},
	}
}

func TestCollectDecidesEditOwnershipInReceiveOrder(t *testing.T) {
	t.Parallel()

	t.Run("burst preserves order and leaves file untouched", func(t *testing.T) {
		t.Parallel()
		for i := range 50 {
			dir := t.TempDir()
			file := filepath.Join(dir, "a.go")
			if err := os.WriteFile(file, []byte("before\n"), 0o644); err != nil {
				t.Fatal(err)
			}
			s, _, fromServer, toServer, cleanup := testInstance(t, dir)

			repliesDone := make(chan struct{})
			go func() {
				defer close(repliesDone)
				req, err := readTestFrame(toServer)
				if err != nil {
					return
				}
				var burst bytes.Buffer
				burst.Write(frameBytes(outMessage{ID: "edit-1", Method: "workspace/applyEdit", Params: applyEditParams(file, "first")}))
				burst.Write(frameBytes(outMessage{ID: "edit-2", Method: "workspace/applyEdit", Params: applyEditParams(file, "second")}))
				burst.Write(frameBytes(outMessage{ID: req.ID, Result: jsontext.Value("null")}))
				_, _ = fromServer.Write(burst.Bytes())
				// Drain both applyEdit replies so any uncollected handler finishes before disk check.
				for range 2 {
					if _, err := readTestFrame(toServer); err != nil {
						return
					}
				}
			}()

			_, edits, err := s.Collect(t.Context(), "workspace/executeCommand", map[string]any{"command": "run"})
			cleanup()
			<-repliesDone
			if err != nil {
				t.Fatalf("iter %d: Collect returned %v", i, err)
			}
			gotBytes, err := os.ReadFile(file)
			if err != nil {
				t.Fatal(err)
			}
			if string(gotBytes) != "before\n" {
				t.Fatalf("iter %d: file changed to %q, want %q", i, string(gotBytes), "before\n")
			}
			if len(edits) != 2 {
				t.Fatalf("iter %d: got %d collected edits, want 2", i, len(edits))
			}
			p1, err := s.Plan(edits[0])
			if err != nil || len(p1) != 1 || p1[0].After != "first\n" {
				t.Fatalf("iter %d: first edit planned %+v (%v), want after \"first\\n\"", i, p1, err)
			}
			p2, err := s.Plan(edits[1])
			if err != nil || len(p2) != 1 || p2[0].After != "second\n" {
				t.Fatalf("iter %d: second edit planned %+v (%v), want after \"second\\n\"", i, p2, err)
			}
		}
	})

	t.Run("cancellation leaves burst edit untouched", func(t *testing.T) {
		t.Parallel()
		for i := range 50 {
			dir := t.TempDir()
			file := filepath.Join(dir, "a.go")
			if err := os.WriteFile(file, []byte("before\n"), 0o644); err != nil {
				t.Fatal(err)
			}
			s, _, fromServer, toServer, cleanup := testInstance(t, dir)
			ctx, cancel := context.WithCancel(t.Context())

			repliesDone := make(chan struct{})
			go func() {
				defer close(repliesDone)
				req, err := readTestFrame(toServer)
				if err != nil {
					return
				}
				cancel()
				// Consume $/cancelRequest if sent before replying.
				var burst bytes.Buffer
				burst.Write(frameBytes(outMessage{ID: "edit-cancel", Method: "workspace/applyEdit", Params: applyEditParams(file, "leaked")}))
				burst.Write(frameBytes(outMessage{ID: req.ID, Result: jsontext.Value("null")}))
				_, _ = fromServer.Write(burst.Bytes())
				seenReply := false
				for !seenReply {
					m, err := readTestFrame(toServer)
					if err != nil {
						return
					}
					if m.Method == "" && strings.Contains(string(m.ID), "edit-cancel") {
						seenReply = true
					}
				}
			}()

			_, _, err := s.Collect(ctx, "workspace/executeCommand", map[string]any{"command": "run"})
			cleanup()
			<-repliesDone
			if !errors.Is(err, context.Canceled) {
				t.Fatalf("iter %d: Collect returned %v, want context.Canceled", i, err)
			}
			gotBytes, err := os.ReadFile(file)
			if err != nil {
				t.Fatal(err)
			}
			if string(gotBytes) != "before\n" {
				t.Fatalf("iter %d: file changed to %q on canceled Collect, want %q", i, string(gotBytes), "before\n")
			}
		}
	})
}
