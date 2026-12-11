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

func TestWriteFragmentsLargeMessagesAndIdleReadDoesNotStall(t *testing.T) {
	t.Parallel()

	payload := bytes.Repeat([]byte("a"), 100<<10)
	got := make(chan []byte, 1)

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		ws, err := keepalive.Accept(w, r, nil, keepalive.Limits{Quiet: time.Hour, Answer: time.Second, Stall: 5 * time.Second})
		if err != nil {
			t.Errorf("Accept: %v", err)
			return
		}
		defer func() { _ = ws.CloseNow() }()

		_, msg, err := ws.Read(r.Context())
		if err != nil {
			t.Errorf("Read: %v", err)
			return
		}
		got <- msg
		if err := keepalive.Write(r.Context(), ws, websocket.MessageBinary, payload); err != nil {
			t.Errorf("Write: %v", err)
		}
	}))
	t.Cleanup(srv.Close)

	ws, _, err := websocket.Dial(t.Context(), "ws"+strings.TrimPrefix(srv.URL, "http"), nil) //nolint:bodyclose // The connection owns the response of an upgrade.
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = ws.CloseNow() })
	ws.SetReadLimit(int64(len(payload)))

	err = ws.Write(t.Context(), websocket.MessageText, []byte("ping"))
	if err != nil {
		t.Fatal(err)
	}
	if string(<-got) != "ping" {
		t.Fatalf("server did not receive initial message")
	}

	kind, echoed, err := ws.Read(t.Context())
	if err != nil {
		t.Fatal(err)
	}
	if kind != websocket.MessageBinary || !bytes.Equal(echoed, payload) {
		t.Fatalf("got kind=%v len=%d, want binary len=%d", kind, len(echoed), len(payload))
	}
}
