package keepalive

import (
	"bytes"
	"context"
	"io"
	"net"
	"testing"
	"time"
)

func TestAWriteStalledAcrossASleepGetsAnotherWindow(t *testing.T) {
	t.Parallel()

	near, far := net.Pipe()
	t.Cleanup(func() { _ = far.Close() })

	slept := make(chan struct{}, 1)
	ctx, cancel := context.WithCancel(t.Context())
	conn := &watched{Conn: near, start: time.Now(), limit: 10 * time.Millisecond, asleep: Dozing(Limits{}, slept).asleep, ctx: ctx, cancel: cancel}
	t.Cleanup(func() { _ = conn.Close() })

	payload := bytes.Repeat([]byte("a"), 3*piece)
	wrote := make(chan error, 1)
	go func() {
		_, err := conn.Write(payload)
		wrote <- err
	}()

	// net.Pipe holds nothing, so the write stalls until far reads.
	for range 6 {
		select {
		case <-slept:
		case err := <-wrote:
			t.Fatalf("the write ended (%v) before the peer read, want it waiting through the sleep", err)
		}
	}

	read, err := io.ReadAll(io.LimitReader(far, int64(len(payload))))
	if err != nil || len(read) != len(payload) {
		t.Fatalf("the peer read %d bytes (%v), want %d", len(read), err, len(payload))
	}
	if err := <-wrote; err != nil {
		t.Errorf("a write that stalled while the machine slept failed with %v, want it to finish once the peer read", err)
	}
}
