package connections

import (
	"bytes"
	"encoding/json/jsontext"
	"encoding/json/v2"
	"testing"
)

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
