package plugin

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"io"
	"testing"

	"github.com/interfaces-lab/nyte/server/blocks"
	"github.com/interfaces-lab/nyte/server/proto"
)

func BenchmarkProcessDispatchData(b *testing.B) {
	f := blocks.NewFanout()
	p := &Process{
		blocks: map[proto.BlockID]*block{
			"blk-1": {
				id:      "blk-1",
				streams: map[string]*blocks.Fanout{proto.DataTerminalV1: f},
			},
		},
	}
	params, _ := json.Marshal(DataParams{
		Block:       "blk-1",
		Subprotocol: proto.DataTerminalV1,
		Bytes:       []byte("hello world from plugin terminal stream\r\n"),
	})
	msg := Message{Method: NotifyData, Params: params}

	b.ReportAllocs()
	for b.Loop() {
		if err := p.dispatch(msg); err != nil {
			b.Fatal(err)
		}
	}
}

var benchParams = json.RawMessage(`{"block":"b_1234567890ab","input":{"name":"input","data":"ls -la\n"}}`)

func BenchmarkConnSend(b *testing.B) {
	conn := NewConn(io.Discard)
	b.ReportAllocs()
	for b.Loop() {
		if err := conn.send(42, MethodEvent, benchParams); err != nil {
			b.Fatal(err)
		}
	}
}

func BenchmarkReadFrame(b *testing.B) {
	var raw bytes.Buffer
	if err := NewConn(&raw).send(42, MethodEvent, benchParams); err != nil {
		b.Fatal(err)
	}
	frameBytes := raw.Bytes()
	var r bytes.Reader
	br := bufio.NewReader(&r)

	b.ReportAllocs()
	for b.Loop() {
		r.Reset(frameBytes)
		br.Reset(&r)
		if _, err := readFrame(br); err != nil {
			b.Fatal(err)
		}
	}
}

func BenchmarkConnCall(b *testing.B) {
	clientR, serverW := io.Pipe()
	serverR, clientW := io.Pipe()
	defer func() {
		_ = clientW.Close()
		_ = serverW.Close()
		_ = clientR.Close()
		_ = serverR.Close()
	}()

	conn := NewConn(clientW)
	serveDone := make(chan struct{})
	go func() {
		_ = conn.Serve(clientR, NotifyOnly(func(Message) {}))
		close(serveDone)
	}()

	go func() {
		peer := NewConn(serverW)
		br := bufio.NewReader(serverR)
		for {
			m, err := readFrame(br)
			if err != nil {
				return
			}
			if err := peer.reply(m.ID, m.Method, json.RawMessage(`{"ok":true}`), nil); err != nil {
				return
			}
		}
	}()

	ctx := context.Background()
	params := EventParams{
		Block: "b_1234567890ab",
		Input: proto.BlockInput{Name: "input", Data: json.RawMessage(`"hello"`)},
	}

	b.ReportAllocs()
	for b.Loop() {
		var res json.RawMessage
		if err := conn.Call(ctx, MethodEvent, params, &res); err != nil {
			b.Fatal(err)
		}
	}
	b.StopTimer()
	_ = clientW.Close()
	_ = serverW.Close()
	<-serveDone
}
