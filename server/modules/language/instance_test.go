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
		if err := in.receive(t.Context(), bufio.NewReader(strings.NewReader(frame))); !errors.Is(err, io.EOF) {
			t.Fatalf("receive returned %v, want io.EOF", err)
		}
		synctest.Wait()
		if got := out.String(); got != "" {
			t.Fatalf("null-id notification produced reply %q, want none", got)
		}
	})
}
