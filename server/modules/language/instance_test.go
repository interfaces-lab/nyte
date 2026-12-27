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
	"runtime"
	"strings"
	"sync"
	"testing"
	"testing/synctest"
	"time"
	"unicode/utf8"

	"github.com/interfaces-lab/nyte/server/internal/tree"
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
	l := &Language{}
	in := &instance{
		l:          l,
		server:     srv,
		root:       dir,
		folder:     dir,
		files:      workspace.New(dir, nil),
		ready:      make(chan struct{}),
		configured: make(chan struct{}),
		done:       make(chan struct{}),
		dead:       make(chan struct{}),
		calm:       make(chan struct{}),
		line:       newLineage(&texts{of: map[int]text{}}),
		stdin:      stdinW,
		shown:      map[string]shown{},
		told:       make(chan struct{}),
		state:      StateReady,
		waiting:    map[int64]chan message{},
		pushed:     map[string]*pushed{},
		holds:      map[string]int{},
		refreshed:  make(chan struct{}),
		watchers:   map[string][]watcher{},
		dynamic:    map[string]string{},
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
	return &Server{l: l, in: in, folder: dir, release: func() {}}, func() {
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

func TestSupposeDrainsInFlightAndBlocksUnrelatedRequests(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	file := filepath.Join(dir, "a.go")
	if err := os.WriteFile(file, []byte("REAL\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	files := workspace.New(dir, nil)
	defer func() { _ = files.Close() }()
	var (
		mu         sync.Mutex
		text       = "REAL\n"
		hoverCount int
		gates      = [2]chan struct{}{make(chan struct{}), make(chan struct{})}
		seen       = [2]chan struct{}{make(chan struct{}), make(chan struct{})}
		supMoved   = make(chan struct{}, 1)
	)
	srv := servers[0]
	srv.views = viewing{}
	s, stop := pipeServer(&srv, dir, func(m message, send func(outMessage)) {
		switch m.Method {
		case "textDocument/didChange":
			var p struct {
				ContentChanges []struct {
					Text string `json:"text"`
				} `json:"contentChanges"`
			}
			_ = json.Unmarshal(m.Params, &p)
			mu.Lock()
			text = p.ContentChanges[0].Text
			mu.Unlock()
			select {
			case supMoved <- struct{}{}:
			default:
			}
		case "textDocument/hover":
			mu.Lock()
			idx := hoverCount
			hoverCount++
			mu.Unlock()
			if idx < 2 {
				close(seen[idx])
				go func() {
					<-gates[idx]
					mu.Lock()
					cur := text
					mu.Unlock()
					send(outMessage{ID: m.ID, Result: cur})
				}()
				return
			}
			mu.Lock()
			cur := text
			mu.Unlock()
			send(outMessage{ID: m.ID, Result: cur})
		}
	})
	defer stop()
	s.in.files = files
	s.in.shown["a.go"] = shown{number: 1}
	hover := func(ctx context.Context) string {
		raw, err := s.Request(ctx, "textDocument/hover", nil)
		if err != nil {
			t.Errorf("hover failed: %v", err)
		}
		var got string
		_ = json.Unmarshal(raw, &got)
		return got
	}

	ctx := t.Context()
	h1, hSup, hBlocked := make(chan string, 1), make(chan string, 1), make(chan string, 1)
	supDone, wholeDone := make(chan error, 1), make(chan error, 1)
	go func() { h1 <- hover(ctx) }()
	<-seen[0]
	go func() {
		supDone <- s.Suppose(ctx, map[string]string{file: "HYPOTHETICAL\n"}, func(ctx context.Context) error {
			hSup <- hover(ctx)
			return nil
		})
	}()
	// Yield so an unguarded Suppose sends didChange before hover1 completes.
	for range 10 {
		runtime.Gosched()
	}
	select {
	case <-supMoved:
		close(gates[0])
		close(gates[1])
		<-h1
		if err := <-supDone; err != nil {
			t.Errorf("Suppose failed: %v", err)
		}
		t.Fatal("Suppose sent didChange while normal hover was still in flight")
	default:
	}
	close(gates[0])
	if got := <-h1; got != "REAL\n" {
		close(gates[1])
		if err := <-supDone; err != nil {
			t.Errorf("Suppose failed: %v", err)
		}
		t.Fatalf("in-flight normal hover saw %q, want %q", got, "REAL\n")
	}
	<-seen[1]
	go func() { hBlocked <- hover(ctx) }()
	go func() { _, _, err := s.Whole(ctx); wholeDone <- err }()
	for range 10 {
		runtime.Gosched()
	}
	close(gates[1])
	if err := <-supDone; err != nil {
		t.Fatalf("Suppose failed: %v", err)
	}
	if got := <-hSup; got != "HYPOTHETICAL\n" {
		t.Fatalf("Suppose hover saw %q, want %q", got, "HYPOTHETICAL\n")
	}
	if got := <-hBlocked; got != "REAL\n" {
		t.Fatalf("blocked hover saw %q, want %q", got, "REAL\n")
	}
	if err := <-wholeDone; err != nil {
		t.Fatalf("Whole failed: %v", err)
	}
}

func TestConcurrentToldCallsOnSameFileBothSucceed(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	file := filepath.Join(dir, "a.c")
	if err := os.WriteFile(file, []byte("int main(void) { return 0; }\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	files := workspace.New(dir, nil)
	defer func() { _ = files.Close() }()
	var (
		mu          sync.Mutex
		openCount   int
		latestVer   int
		open1Seen   = make(chan struct{})
		publishGate = make(chan struct{})
	)
	s, stop := pipeServer(&servers[3], dir, func(m message, send func(outMessage)) {
		if m.Method != "textDocument/didOpen" {
			return
		}
		var p struct {
			Doc struct {
				URI     string `json:"uri"`
				Version int    `json:"version"`
			} `json:"textDocument"`
		}
		_ = json.Unmarshal(m.Params, &p)
		mu.Lock()
		openCount++
		n := openCount
		latestVer = p.Doc.Version
		mu.Unlock()
		publish := func(ver int) {
			send(outMessage{Method: "textDocument/publishDiagnostics", Params: map[string]any{
				"uri": p.Doc.URI, "version": ver, "diagnostics": []any{},
			}})
		}
		if n == 1 {
			close(open1Seen)
			go func() {
				<-publishGate
				mu.Lock()
				still := latestVer == p.Doc.Version
				mu.Unlock()
				if still {
					publish(p.Doc.Version)
				}
			}()
			return
		}
		publish(p.Doc.Version)
	})
	defer stop()
	s.in.files = files

	type result struct {
		ok  bool
		err error
	}
	ctx1, cancel1 := context.WithCancel(t.Context())
	defer cancel1()
	done1, done2 := make(chan result, 1), make(chan result, 1)
	go func() {
		_, ok, err := s.Told(ctx1, file)
		done1 <- result{ok, err}
	}()
	<-open1Seen
	go func() {
		_, ok, err := s.Told(t.Context(), file)
		done2 <- result{ok, err}
	}()
	for range 10 {
		runtime.Gosched()
	}
	close(publishGate)
	select {
	case r1 := <-done1:
		r2 := <-done2
		if !r1.ok || r1.err != nil || !r2.ok || r2.err != nil {
			t.Fatalf("concurrent Told calls got r1=%+v r2=%+v, want both ok", r1, r2)
		}
	case <-done2:
		cancel1()
		<-done1
		t.Fatal("second Told superseded the first publish before it arrived")
	}
}

func TestAServerWhoseLaunchCouldNotBeRecordedIsShutDownAsOneThatFailed(t *testing.T) {
	t.Parallel()
	dir := filepath.Join(t.TempDir(), "trees")
	trees, err := tree.OpenLedger(dir, stopWithin)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.Remove(dir); err != nil {
		t.Fatal(err)
	}
	in := launch(t.Context(), nil, &servers[0], []string{"true"}, t.TempDir(), t.TempDir(), nil, trees, newLineage(&texts{of: map[int]text{}}))
	if state, message := in.status(); state != StateFailed || message == "" {
		t.Errorf("the server is %s, %q, want it failed with why", state, message)
	}
	in.shutdown(t.Context())
}

func TestWhatAServerSaidIsTextWhateverItWrote(t *testing.T) {
	t.Parallel()
	var said tail
	_, _ = said.Write([]byte("\xff" + strings.Repeat("é", saidLimit)))
	_, _ = said.Write([]byte("!"))
	if got := said.String(); !utf8.ValidString(got) || !strings.HasSuffix(got, "é!") {
		t.Errorf("a server's last words end %q, want them valid text", got[max(0, len(got)-8):])
	}
}

// unreviewed is a review that is of no file.
type unreviewed struct{ workspace.Reviewer }

func (unreviewed) Reviewing(string) bool { return false }

func TestAnEditThatWasMadeIsNotSaidToHaveChangedNothing(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	file := filepath.Join(dir, "a.go")
	if err := os.WriteFile(file, []byte("old\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	files := workspace.New(dir, unreviewed{})
	defer func() { _ = files.Close() }()
	in := &instance{server: &servers[0], root: dir, folder: dir, files: files, shown: map[string]shown{}}
	ctx, cancel := context.WithCancel(t.Context())
	cancel()
	err := in.edit(ctx, jsontext.Value(`{"changes":{"`+fileURI(file)+`":[{"range":{"start":{"line":0,"character":0},"end":{"line":0,"character":3}},"newText":"new"}]}}`))
	text, _ := os.ReadFile(file)
	if string(text) != "new\n" {
		t.Fatalf("the canceled edit left %q, want it made", text)
	}
	if err == nil || strings.Contains(err.Error(), "nothing was changed") {
		t.Errorf("an edit that was made and whose folder could not be listed answers %v", err)
	}
}

func TestARenameThatIsCanceledBeforeItIsAppliedChangesNothing(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	file := filepath.Join(dir, "a.go")
	if err := os.WriteFile(file, []byte("old\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	files := workspace.New(dir, unreviewed{})
	defer func() { _ = files.Close() }()
	s := &Server{in: &instance{server: &servers[0], root: dir, folder: dir, files: files, shown: map[string]shown{}}, folder: dir, began: time.Now()}
	edit, err := ReadEdit(jsontext.Value(`{"changes":{"` + fileURI(file) + `":[{"range":{"start":{"line":0,"character":0},"end":{"line":0,"character":3}},"newText":"new"}]}}`))
	if err != nil {
		t.Fatal(err)
	}
	planned, err := s.Plan(edit)
	if err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithCancel(t.Context())
	cancel()
	if err := s.Apply(ctx, edit, planned); !errors.Is(err, context.Canceled) {
		t.Errorf("applied after it was canceled, the edit answers %v", err)
	}
	if text, _ := os.ReadFile(file); string(text) != "old\n" {
		t.Errorf("the file is %q, want it as it was", text)
	}
}

func TestANameIsFoundAsAWholeWordWhateverItsLetters(t *testing.T) {
	t.Parallel()
	for name, want := range map[string]int{"café": 2, "$store": 1, "$": 1, "store": 1} {
		if got := written("café cafés xcafé (café) $store store $ $$", name); len(got) != want {
			t.Errorf("%s is written at %v, want %d places", name, got, want)
		}
	}
}

func TestCompletionsAreAskedForWithoutACharacterTheServerDoesNotKnow(t *testing.T) {
	t.Parallel()
	for character, want := range map[string]string{
		".": `{"textDocument":{"uri":"file:///a.ts"},"position":{"line":0},"context":{"triggerKind":2,"triggerCharacter":"."}}`,
		":": `{"context":{"triggerKind":1},"position":{"line":0},"textDocument":{"uri":"file:///a.ts"}}`,
	} {
		asked := `{"textDocument":{"uri":"file:///a.ts"},"position":{"line":0},"context":{"triggerKind":2,"triggerCharacter":"` + character + `"}}`
		sent, err := triggered(jsontext.Value(asked), jsontext.Value(`{"triggerCharacters":["."]}`))
		if err != nil {
			t.Fatal(err)
		}
		if raw, _ := json.Marshal(sent, json.Deterministic(true)); string(raw) != want {
			t.Errorf("asked for by %q, the server is sent %s, want %s", character, raw, want)
		}
	}
}
