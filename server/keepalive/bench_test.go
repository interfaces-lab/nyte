package keepalive_test

import (
	"bytes"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/coder/websocket"

	"github.com/interfaces-lab/nyte/server/keepalive"
)

func benchKeepaliveWrite(b *testing.B, size int) {
	b.Helper()

	payload := bytes.Repeat([]byte("a"), size)
	done := make(chan struct{})
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		ws, err := keepalive.Accept(w, r, nil, keepalive.Limits{Quiet: time.Hour, Answer: time.Second, Stall: 5 * time.Second})
		if err != nil {
			b.Errorf("Accept: %v", err)
			return
		}
		defer func() { _ = ws.CloseNow() }()

		for {
			select {
			case <-done:
				return
			default:
			}
			if _, _, err := ws.Read(r.Context()); err != nil {
				return
			}
			if err := keepalive.Write(r.Context(), ws, websocket.MessageBinary, payload); err != nil {
				return
			}
		}
	}))
	b.Cleanup(func() {
		close(done)
		srv.Close()
	})

	ws, _, err := websocket.Dial(b.Context(), "ws"+strings.TrimPrefix(srv.URL, "http"), nil) //nolint:bodyclose // The connection owns the response of an upgrade.
	if err != nil {
		b.Fatal(err)
	}
	b.Cleanup(func() { _ = ws.CloseNow() })
	ws.SetReadLimit(int64(max(size, 64<<10)))

	trigger := []byte("x")
	b.ReportAllocs()
	b.ResetTimer()
	for b.Loop() {
		if err := ws.Write(b.Context(), websocket.MessageBinary, trigger); err != nil {
			b.Fatal(err)
		}
		if _, _, err := ws.Read(b.Context()); err != nil {
			b.Fatal(err)
		}
	}
}

func BenchmarkWriteSmall(b *testing.B) { benchKeepaliveWrite(b, 256) }
func BenchmarkWriteLarge(b *testing.B) { benchKeepaliveWrite(b, 100<<10) }
