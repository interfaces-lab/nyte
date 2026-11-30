package data

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"log/slog"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/coder/websocket"

	"github.com/interfaces-lab/nyte/server/proto"
)

func TestBidirectionalHandleUploadAndAbort(t *testing.T) {
	tickets := NewTickets()
	srv := NewServer(t.Context(), tickets, slog.New(slog.NewTextHandler(io.Discard, nil)))
	httpSrv := httptest.NewServer(srv)
	t.Cleanup(httpSrv.Close)

	wsURL := "ws" + strings.TrimPrefix(httpSrv.URL, "http")

	t.Run("streams chunks to EOF and replies ok", func(t *testing.T) {
		var received []byte
		key, _ := tickets.Issue(Scope{
			Client:      "c_1",
			Subprotocol: proto.DataBytesV1,
			Handle: func(ctx context.Context, ws *websocket.Conn) {
				for {
					kind, frame, err := ws.Read(ctx)
					if err != nil {
						return
					}
					if kind != websocket.MessageBinary {
						return
					}
					if len(frame) == 0 {
						break
					}
					received = append(received, frame...)
				}
				resp, _ := json.Marshal(map[string]int{"bytes": len(received)})
				_ = ws.Write(ctx, websocket.MessageText, resp)
				_ = ws.Close(websocket.StatusNormalClosure, "done")
			},
		})

		ws, resp, err := websocket.Dial(t.Context(), wsURL, &websocket.DialOptions{
			Subprotocols: []string{proto.DataBytesV1},
		})
		if err != nil {
			t.Fatalf("dial: %v", err)
		}
		if resp != nil && resp.Body != nil {
			_ = resp.Body.Close()
		}
		defer func() { _ = ws.CloseNow() }()

		if err = ws.Write(t.Context(), websocket.MessageBinary, (proto.Handshake{Frame: proto.FrameHello, Key: key}).Encode()); err != nil {
			t.Fatalf("hello: %v", err)
		}
		kind, frame, err := ws.Read(t.Context())
		if err != nil || kind != websocket.MessageBinary {
			t.Fatalf("welcome read: kind=%v err=%v", kind, err)
		}
		if _, err = proto.DecodeDataWelcome(frame); err != nil {
			t.Fatalf("decode welcome: %v", err)
		}

		want := bytes.Repeat([]byte("nyte-img-"), 1000)
		for offset := 0; offset < len(want); offset += 1024 {
			end := min(offset+1024, len(want))
			if err = ws.Write(t.Context(), websocket.MessageBinary, want[offset:end]); err != nil {
				t.Fatalf("write chunk: %v", err)
			}
		}
		if err = ws.Write(t.Context(), websocket.MessageBinary, nil); err != nil {
			t.Fatalf("write eof: %v", err)
		}

		kind, reply, err := ws.Read(t.Context())
		if err != nil || kind != websocket.MessageText {
			t.Fatalf("reply read: kind=%v err=%v", kind, err)
		}
		var parsed struct {
			Bytes int `json:"bytes"`
		}
		if err = json.Unmarshal(reply, &parsed); err != nil {
			t.Fatalf("unmarshal reply: %v", err)
		}
		if parsed.Bytes != len(want) || !bytes.Equal(received, want) {
			t.Fatalf("got %d bytes, want %d", parsed.Bytes, len(want))
		}
	})

	t.Run("disconnect before EOF aborts without committing", func(t *testing.T) {
		committed := make(chan bool, 1)
		key, _ := tickets.Issue(Scope{
			Client:      "c_1",
			Subprotocol: proto.DataBytesV1,
			Handle: func(ctx context.Context, ws *websocket.Conn) {
				for {
					_, frame, err := ws.Read(ctx)
					if err != nil {
						committed <- false
						return
					}
					if len(frame) == 0 {
						committed <- true
						return
					}
				}
			},
		})

		ws, resp, err := websocket.Dial(t.Context(), wsURL, &websocket.DialOptions{
			Subprotocols: []string{proto.DataBytesV1},
		})
		if err != nil {
			t.Fatalf("dial: %v", err)
		}
		if resp != nil && resp.Body != nil {
			_ = resp.Body.Close()
		}
		_ = ws.Write(t.Context(), websocket.MessageBinary, (proto.Handshake{Frame: proto.FrameHello, Key: key}).Encode())
		if _, _, err = ws.Read(t.Context()); err != nil {
			t.Fatalf("welcome: %v", err)
		}
		_ = ws.Write(t.Context(), websocket.MessageBinary, []byte("partial"))
		_ = ws.CloseNow()

		if <-committed {
			t.Fatalf("abrupt disconnect committed upload")
		}
	})
}
