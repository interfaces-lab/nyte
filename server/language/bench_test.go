package language

import (
	"bufio"
	"bytes"
	"errors"
	"fmt"
	"io"
	"strings"
	"sync"
	"testing"
	"testing/synctest"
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
		if err := in.receive(bufio.NewReader(strings.NewReader(frame))); !errors.Is(err, io.EOF) {
			t.Fatalf("receive returned %v, want io.EOF", err)
		}
		synctest.Wait()
		if got := out.String(); got != "" {
			t.Fatalf("null-id notification produced reply %q, want none", got)
		}
	})
}

func TestReceiveFramingAndLazyDiagnosticsWake(t *testing.T) {
	t.Parallel()

	in := &instance{
		server:  &servers[0],
		stdin:   nopWriteCloser{io.Discard},
		waiting: map[int64]chan message{},
		pushed:  map[string]*pushed{},
	}
	_, woken := in.published("file:///a.go")

	// Include params-before-method ordering and a large >64KB response body.
	big := strings.Repeat("x", 64<<10+128)
	ch := make(chan message, 1)
	in.waiting[7] = ch

	var stream bytes.Buffer
	for _, body := range []string{
		`{"jsonrpc":"2.0","params":{"uri":"file:///a.go","diagnostics":[{"message":"err"}]},"method":"textDocument/publishDiagnostics"}`,
		fmt.Sprintf(`{"jsonrpc":"2.0","id":7,"result":%q}`, big),
	} {
		fmt.Fprintf(&stream, "content-length: %d\r\n\r\n%s", len(body), body)
	}

	if err := in.receive(bufio.NewReader(&stream)); !errors.Is(err, io.EOF) {
		t.Fatalf("receive returned %v, want io.EOF", err)
	}
	select {
	case <-woken:
	default:
		t.Fatal("diagnostics watcher was not woken")
	}
	diags, _ := in.published("file:///a.go")
	if len(diags) != 1 || !strings.Contains(string(diags[0]), `"err"`) {
		t.Fatalf("published diagnostics = %q, want one err", diags)
	}
	if got := <-ch; len(got.Result) != len(big)+2 {
		t.Fatalf("response len = %d, want %d", len(got.Result), len(big)+2)
	}
}

type nopWriteCloser struct{ io.Writer }

func (nopWriteCloser) Close() error { return nil }

func makeLSPStream(count int) []byte {
	var buf bytes.Buffer
	for i := range count {
		var body string
		if i%2 == 0 {
			body = fmt.Sprintf(`{"jsonrpc":"2.0","id":%d,"result":{"contents":{"kind":"markdown","value":"func Foo(x int) error"}}}`, i+1)
		} else {
			body = fmt.Sprintf(`{"jsonrpc":"2.0","method":"textDocument/publishDiagnostics","params":{"uri":"file:///workspace/file%d.go","diagnostics":[{"range":{"start":{"line":10,"character":2},"end":{"line":10,"character":8}},"severity":1,"message":"undefined: bar"}]}}`, i)
		}
		fmt.Fprintf(&buf, "Content-Length: %d\r\nContent-Type: application/vscode-jsonrpc; charset=utf-8\r\n\r\n%s", len(body), body)
	}
	return buf.Bytes()
}

func BenchmarkReceive(b *testing.B) {
	const batch = 64
	stream := makeLSPStream(batch)
	br := bufio.NewReaderSize(nil, 16<<10)
	in := &instance{
		server:  &servers[0],
		waiting: make(map[int64]chan message, batch),
		pushed:  make(map[string]*pushed, batch),
	}
	chans := make([]chan message, batch)
	for i := range chans {
		chans[i] = make(chan message, 1)
	}

	b.ReportAllocs()
	b.SetBytes(int64(len(stream)))
	for b.Loop() {
		for i := 0; i < batch; i += 2 {
			select {
			case <-chans[i]:
			default:
			}
			in.waiting[int64(i+1)] = chans[i]
		}
		br.Reset(bytes.NewReader(stream))
		if err := in.receive(br); !errors.Is(err, io.EOF) {
			b.Fatal(err)
		}
	}
}

func BenchmarkNotify(b *testing.B) {
	in := &instance{
		server: &servers[0],
		stdin:  nopWriteCloser{io.Discard},
	}
	text := strings.Repeat("package main\nfunc helper(x int) int { return x + 1 }\n", 20)
	params := map[string]any{
		"textDocument":   map[string]any{"uri": "file:///workspace/main.go", "version": 42},
		"contentChanges": []map[string]string{{"text": text}},
	}

	b.ReportAllocs()
	for b.Loop() {
		if err := in.notify("textDocument/didChange", params); err != nil {
			b.Fatal(err)
		}
	}
}
