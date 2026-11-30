package control

import (
	"context"
	"encoding/json"
	"io"
	"log/slog"
	"testing"

	"github.com/interfaces-lab/nyte/server/blocks"
	"github.com/interfaces-lab/nyte/server/blocks/terminal"
	"github.com/interfaces-lab/nyte/server/internal/data"
	"github.com/interfaces-lab/nyte/server/internal/registry"
	"github.com/interfaces-lab/nyte/server/internal/session"
	"github.com/interfaces-lab/nyte/server/internal/store"
	"github.com/interfaces-lab/nyte/server/proto"
)

func BenchmarkConnEvent(b *testing.B) {
	cn := newConn(nil)
	ev := proto.SessionEvent{
		Session: "sess-1",
		Event: proto.SessionEventBody{
			Kind:     proto.EventBlock,
			Block:    "blk-1",
			Revision: 7,
			Data:     json.RawMessage(`{"state":"running","pid":1234}`),
		},
	}
	b.ReportAllocs()
	for b.Loop() {
		cn.event(ev)
		cn.mu.Lock()
		cn.queue = cn.queue[:0]
		cn.queued = 0
		cn.mu.Unlock()
	}
}

func BenchmarkConnRuntimeEvent(b *testing.B) {
	cn := newConn(nil)
	frame := json.RawMessage(`{"type":"delta","turn":"t1","text":"hello world from kernel"}`)
	b.ReportAllocs()
	for b.Loop() {
		cn.runtimeEvent(frame)
		cn.mu.Lock()
		cn.queue = cn.queue[:0]
		cn.queued = 0
		cn.mu.Unlock()
	}
}

func BenchmarkConnRespond(b *testing.B) {
	cn := newConn(nil)
	payload := proto.Ticket{
		Ticket:      "abcdefghijklmnop",
		Subprotocol: proto.DataTerminalV1,
	}
	b.ReportAllocs()
	for b.Loop() {
		cn.respond("req-42", 128, payload, nil)
		cn.mu.Lock()
		cn.queue = cn.queue[:0]
		cn.queued = 0
		cn.mu.Unlock()
	}
}

func BenchmarkConnRespondEmpty(b *testing.B) {
	cn := newConn(nil)
	b.ReportAllocs()
	for b.Loop() {
		cn.respond("req-42", 128, proto.Empty{}, nil)
		cn.mu.Lock()
		cn.queue = cn.queue[:0]
		cn.queued = 0
		cn.mu.Unlock()
	}
}

type noopStore struct{}

func (noopStore) SaveSession(context.Context, store.SessionRecord) error      { return nil }
func (noopStore) LoadSessions(context.Context) ([]store.SessionRecord, error) { return nil, nil }

type benchBlock struct{}

func (benchBlock) Event(context.Context, proto.BlockInput) error { return nil }
func (benchBlock) Method(context.Context, string, json.RawMessage) (json.RawMessage, error) {
	return json.RawMessage(`{}`), nil
}
func (benchBlock) Close() error { return nil }

type benchCreator struct{}

func (benchCreator) Schema() proto.CreatorSchema { return terminal.Creator{}.Schema() }
func (benchCreator) Create(context.Context, blocks.CreateParams) (blocks.Block, error) {
	return benchBlock{}, nil
}

func setupBenchControlServer(b *testing.B) (*Server, *client, proto.SessionID, proto.BlockID) {
	b.Helper()
	log := slog.New(slog.NewTextHandler(io.Discard, nil))
	reg := registry.New()
	if err := reg.Register(benchCreator{}); err != nil {
		b.Fatal(err)
	}
	mgr := session.New(reg, noopStore{}, log)
	srv := NewServer(Options{
		Sessions: mgr,
		Registry: reg,
		Tickets:  data.NewTickets(),
		Version:  "bench",
		Log:      log,
	})
	c := &client{id: "c_bench"}
	view := mgr.CreateSession(context.Background(), "bench")
	if _, err := mgr.Join(c, []proto.SessionID{view.Session}); err != nil {
		b.Fatal(err)
	}
	created, err := mgr.CreateBlock(context.Background(), c.id, proto.BlockCreateParams{
		Session: view.Session,
		Creator: terminal.Name,
	})
	if err != nil {
		b.Fatal(err)
	}
	return srv, c, view.Session, created.Block.ID
}

func BenchmarkServerCallBlockEvent(b *testing.B) {
	srv, c, sessID, blkID := setupBenchControlServer(b)
	payload, _ := json.Marshal(proto.BlockEventParams{
		Session: sessID,
		Block:   blkID,
		Event:   proto.BlockInput{Name: "input", Data: json.RawMessage(`"a"`)},
	})
	req := proto.Request{Type: proto.TypeRequest, ID: "1", Method: proto.MethodBlockEvent, Payload: payload}
	ctx := context.Background()

	b.ReportAllocs()
	for b.Loop() {
		if _, err := srv.call(ctx, c, req); err != nil {
			b.Fatal(err)
		}
	}
}

func BenchmarkServerCallBlockMethod(b *testing.B) {
	srv, c, sessID, blkID := setupBenchControlServer(b)
	payload, _ := json.Marshal(proto.BlockMethodParams{
		Session: sessID,
		Block:   blkID,
		Method:  "resize",
		Params:  json.RawMessage(`{"rows":40,"cols":120}`),
	})
	req := proto.Request{Type: proto.TypeRequest, ID: "1", Method: proto.MethodBlockMethod, Payload: payload}
	ctx := context.Background()

	b.ReportAllocs()
	for b.Loop() {
		if _, err := srv.call(ctx, c, req); err != nil {
			b.Fatal(err)
		}
	}
}

func BenchmarkDeliverRuntimeParallel(b *testing.B) {
	srv, _, _, _ := setupBenchControlServer(b)
	cn := newConn(nil)
	c := &client{id: "c_par"}
	c.conn.Store(cn)
	srv.mu.Lock()
	srv.clients[c.id] = c
	srv.publishClientsLocked()
	srv.mu.Unlock()
	frame := json.RawMessage(`{"type":"delta","text":"hi"}`)

	b.ReportAllocs()
	b.RunParallel(func(pb *testing.PB) {
		for pb.Next() {
			srv.deliverRuntime(c.id, frame)
			cn.mu.Lock()
			if len(cn.queue) > 64 {
				cn.queue = cn.queue[:0]
				cn.queued = 0
			}
			cn.mu.Unlock()
		}
	})
}
