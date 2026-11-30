package runtime

import (
	"encoding/json"
	"io"
	"log/slog"
	"testing"

	"github.com/interfaces-lab/nyte/server/blocks"
	"github.com/interfaces-lab/nyte/server/blocks/plugin"
)

func BenchmarkRuntimeNotifyClientEvent(b *testing.B) {
	r := &Runtime{
		log:     slog.New(slog.NewTextHandler(io.Discard, nil)),
		streams: map[string]*stream{},
	}
	r.SetSink(func(string, json.RawMessage) {})
	params, _ := json.Marshal(eventParams{
		Client: "c_1234567890ab",
		Frame:  json.RawMessage(`{"type":"delta","turn":"t1","text":"hello world"}`),
	})
	msg := plugin.Message{Method: ipcClientEvent, Params: params}

	b.ReportAllocs()
	for b.Loop() {
		r.notify(msg)
	}
}

func BenchmarkRuntimeNotifyStreamDataFrames(b *testing.B) {
	r := &Runtime{
		log:     slog.New(slog.NewTextHandler(io.Discard, nil)),
		streams: map[string]*stream{},
	}
	s := &stream{
		runtime: r,
		id:      "s1",
		frames:  true,
		chunks:  make(chan blocks.Chunk, streamQueue),
		ended:   make(chan struct{}),
	}
	r.streams[s.id] = s
	params, _ := json.Marshal(dataParams{
		Stream: "s1",
		Frame:  json.RawMessage(`{"type":"delta","seq":99,"text":"streaming token output"}`),
	})
	msg := plugin.Message{Method: ipcStreamData, Params: params}

	b.ReportAllocs()
	for b.Loop() {
		r.notify(msg)
		<-s.chunks
	}
}

func BenchmarkRuntimeNotifyStreamDataBytes(b *testing.B) {
	r := &Runtime{
		log:     slog.New(slog.NewTextHandler(io.Discard, nil)),
		streams: map[string]*stream{},
	}
	s := &stream{
		runtime: r,
		id:      "s1",
		frames:  false,
		chunks:  make(chan blocks.Chunk, streamQueue),
		ended:   make(chan struct{}),
	}
	r.streams[s.id] = s
	params, _ := json.Marshal(dataParams{
		Stream: "s1",
		Bytes:  []byte("hello world from runtime byte stream payload\n"),
	})
	msg := plugin.Message{Method: ipcStreamData, Params: params}

	b.ReportAllocs()
	for b.Loop() {
		r.notify(msg)
		<-s.chunks
	}
}

func BenchmarkFrameRecord(b *testing.B) {
	raw := json.RawMessage(`{"type":"delta","seq":99,"text":"streaming token output"}`)
	b.ReportAllocs()
	for b.Loop() {
		_ = frameRecord("frame", raw)
	}
}
