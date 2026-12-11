package connections

import (
	"bytes"
	"context"
	"encoding/json/jsontext"
	"encoding/json/v2"
	"io"
	"log/slog"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/coder/websocket"

	"github.com/interfaces-lab/nyte/server/api"
)

type benchText struct {
	api.Object
	Text string `json:"text"`
}

func benchSocket(b *testing.B) string {
	b.Helper()
	dir, err := os.MkdirTemp("/tmp", "nyte-") //nolint:usetesting // TempDir is too long for a Unix socket path.
	if err != nil {
		b.Fatal(err)
	}
	b.Cleanup(func() { _ = os.RemoveAll(dir) })
	return filepath.Join(dir, "s")
}

func startBenchServer(b *testing.B, methods ...api.Method) string {
	b.Helper()
	socket := benchSocket(b)
	ctx, stop := context.WithCancel(context.Background())
	served := make(chan error, 1)
	go func() {
		served <- Serve(ctx, api.NewRegistry(methods...), slog.New(slog.DiscardHandler), Socket{Path: socket, Admit: Owner})
	}()
	b.Cleanup(func() {
		stop()
		if err := <-served; err != nil {
			b.Errorf("server stopped: %v", err)
		}
	})
	return socket
}

func dialBench(b *testing.B, socket string, services ...string) *websocket.Conn {
	b.Helper()
	var (
		conn *websocket.Conn
		err  error
	)
	for range 5000 {
		if conn, err = Dial(b.Context(), socket, services...); err == nil {
			b.Cleanup(func() { _ = conn.CloseNow() })
			return conn
		}
		time.Sleep(time.Millisecond)
	}
	b.Fatal(err)
	return nil
}

func readInto(ctx context.Context, conn *websocket.Conn, dst []byte) (websocket.MessageType, []byte, error) {
	kind, r, err := conn.Reader(ctx)
	if err != nil {
		return 0, dst[:0], err
	}
	buf := dst[:0]
	for {
		if len(buf) == cap(buf) {
			grown := make([]byte, len(buf), max(cap(buf)*2, 512))
			copy(grown, buf)
			buf = grown
		}
		n, readErr := r.Read(buf[len(buf):cap(buf)])
		buf = buf[:len(buf)+n]
		if readErr == io.EOF {
			return kind, buf, nil
		}
		if readErr != nil {
			return 0, buf[:0], readErr
		}
	}
}

func BenchmarkControlDispatch(b *testing.B) {
	noop := api.Define("test.noop", "Answer empty.", func(context.Context, api.Owner, api.None) (api.None, error) {
		return api.None{}, nil
	})
	echo := api.Define("test.echo", "Say it back.", func(_ context.Context, _ api.Owner, p benchText) (benchText, error) {
		return p, nil
	})
	socket := startBenchServer(b, noop, echo)
	conn := dialBench(b, socket)
	readBuf := make([]byte, 0, 512)

	roundTrip := func(b *testing.B, kind websocket.MessageType, req []byte) {
		b.Helper()
		var totalBytes int64
		ctx := context.Background()
		b.ReportAllocs()
		b.ResetTimer()
		for b.Loop() {
			if err := conn.Write(ctx, kind, req); err != nil {
				b.Fatal(err)
			}
			var err error
			_, readBuf, err = readInto(ctx, conn, readBuf)
			if err != nil {
				b.Fatal(err)
			}
			totalBytes += int64(len(req) + len(readBuf))
		}
		b.ReportMetric(float64(totalBytes)/float64(b.N), "wire-B/op")
	}

	defineSlot := func(b *testing.B, id, slot uint64, method string, params jsontext.Value) {
		b.Helper()
		if err := conn.Write(b.Context(), websocket.MessageBinary, EncodeBinaryRequest(id, slot, method, params, true)); err != nil {
			b.Fatal(err)
		}
		var err error
		if _, readBuf, err = readInto(b.Context(), conn, readBuf); err != nil {
			b.Fatal(err)
		}
	}

	b.Run("binary_noop", func(b *testing.B) {
		defineSlot(b, 1, 1, "test.noop", nil)
		roundTrip(b, websocket.MessageBinary, EncodeBinaryRequest(2, 1, "test.noop", nil, false))
	})

	b.Run("binary_echo", func(b *testing.B) {
		params := jsontext.Value(`{"text":"hello"}`)
		defineSlot(b, 3, 2, "test.echo", params)
		roundTrip(b, websocket.MessageBinary, EncodeBinaryRequest(4, 2, "test.echo", params, false))
	})

	b.Run("text_noop", func(b *testing.B) {
		roundTrip(b, websocket.MessageText, []byte(`{"type":"request","id":"1","method":"test.noop","params":{}}`))
	})
}

func BenchmarkWireEncodeDecode(b *testing.B) {
	b.Run("binary_request_ref", func(b *testing.B) {
		slots := map[uint64]string{1: "test.noop"}
		params := jsontext.Value(`{"text":"hello"}`)
		b.ReportAllocs()
		b.ResetTimer()
		for b.Loop() {
			raw := EncodeBinaryRequest(42, 1, "test.noop", params, false)
			key, call, err := decodeBinaryClientFrame(raw, slots)
			if err != nil || key.number != 42 || call.Type != FrameRequest || call.Method != "test.noop" {
				b.Fatalf("decode failed: key=%+v call=%+v err=%v", key, call, err)
			}
		}
	})

	b.Run("binary_reply", func(b *testing.B) {
		payload := jsontext.Value(`{"text":"hello"}`)
		buf := make([]byte, 0, 256)
		b.ReportAllocs()
		b.ResetTimer()
		for b.Loop() {
			encoded := appendBinaryReply(buf[:0], TagResponse, 42, payload, nil)
			frame, err := DecodeBinaryFrame(encoded)
			if err != nil || frame.ID != 42 || len(frame.Payload) != len(payload) {
				b.Fatalf("decode failed: frame=%+v err=%v", frame, err)
			}
		}
	})

	b.Run("text_request_reply", func(b *testing.B) {
		rawReq := []byte(`{"type":"request","id":"42","method":"test.echo","params":{"text":"hello"}}`)
		payload := jsontext.Value(`{"text":"hello"}`)
		b.ReportAllocs()
		b.ResetTimer()
		for b.Loop() {
			var call inbound
			if err := json.Unmarshal(rawReq, &call); err != nil || call.Method != "test.echo" {
				b.Fatalf("decode failed: call=%+v err=%v", call, err)
			}
			buf := textPool.Get().(*bytes.Buffer)
			buf.Reset()
			if err := json.MarshalWrite(buf, Frame{Type: FrameResponse, ID: call.ID, Result: payload}); err != nil {
				b.Fatal(err)
			}
			if buf.Len() == 0 {
				b.Fatal("empty encoded frame")
			}
			textPool.Put(buf)
		}
	})
}

func BenchmarkCallbackRoundTrip(b *testing.B) {
	service := api.NewService[api.Owner]("echo", "Say things back.")
	say := api.DefineCallback[benchText, benchText](service, "echo.say", "Say it back.")
	var answerer api.Answerer
	capture := api.Define("test.capture", "Capture serving peer.", func(ctx context.Context, _ api.Owner, _ api.None) (api.None, error) {
		peer, ok := service.Peer(ctx)
		if !ok {
			return api.None{}, &api.Error{Code: api.CodeConflict, Message: "not serving"}
		}
		answerer = peer
		return api.None{}, nil
	})

	socket := startBenchServer(b, service.Method(), capture)
	_, changed := service.Served()
	conn := dialBench(b, socket, "echo")
	<-changed

	readBuf := make([]byte, 0, 512)
	if err := conn.Write(b.Context(), websocket.MessageBinary, EncodeBinaryRequest(1, 0, "test.capture", nil, false)); err != nil {
		b.Fatal(err)
	}
	if _, got, err := readInto(b.Context(), conn, readBuf); err != nil || len(got) == 0 {
		b.Fatalf("capture failed: err=%v", err)
	}

	done := make(chan struct{})
	go func() {
		defer close(done)
		in := make([]byte, 0, 512)
		out := make([]byte, 0, 256)
		idKey := []byte(`"id":"`)
		for {
			var err error
			_, in, err = readInto(context.Background(), conn, in)
			if err != nil {
				return
			}
			_, rest, found := bytes.Cut(in, idKey)
			if !found {
				return
			}
			idBytes, _, found := bytes.Cut(rest, []byte{'"'})
			if !found {
				return
			}
			out = append(out[:0], `{"type":"response","id":"`...)
			out = append(out, idBytes...)
			out = append(out, `","result":{"text":"hi"}}`...)
			if err = conn.Write(context.Background(), websocket.MessageText, out); err != nil {
				return
			}
		}
	}()
	b.Cleanup(func() {
		_ = conn.CloseNow()
		<-done
	})

	ctx := b.Context()
	b.Run("define_callback", func(b *testing.B) {
		b.ReportAllocs()
		b.ResetTimer()
		for b.Loop() {
			res, err := say.Call(ctx, benchText{Text: "hi"}, nil)
			if err != nil || res.Text != "hi" {
				b.Fatalf("callback failed: res=%+v err=%v", res, err)
			}
		}
	})

	b.Run("session_answer", func(b *testing.B) {
		params := jsontext.Value(`{"text":"hi"}`)
		b.ReportAllocs()
		b.ResetTimer()
		for b.Loop() {
			res, err := answerer.Answer(ctx, "echo.say", params, nil)
			if err != nil || len(res) == 0 {
				b.Fatalf("answer failed: res=%s err=%v", res, err)
			}
		}
	})
}
