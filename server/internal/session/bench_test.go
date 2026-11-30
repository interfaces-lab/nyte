package session

import (
	"context"
	"encoding/json"
	"io"
	"log/slog"
	"testing"

	"github.com/interfaces-lab/nyte/server/blocks"
	"github.com/interfaces-lab/nyte/server/blocks/terminal"
	"github.com/interfaces-lab/nyte/server/internal/registry"
	"github.com/interfaces-lab/nyte/server/internal/store"
	"github.com/interfaces-lab/nyte/server/proto"
)

type noopSubscriber struct{}

func (noopSubscriber) Deliver(proto.SessionEvent) {}

func BenchmarkSessionAttachedParallel(b *testing.B) {
	m := New(nil, nil, nil)
	sub := noopSubscriber{}
	s := &session{
		id:          "sess-1",
		name:        "main",
		blocks:      map[proto.BlockID]*entry{},
		subscribers: []Subscriber{sub},
	}
	m.sessions[s.id] = s
	m.order = append(m.order, s.id)

	b.ReportAllocs()
	b.RunParallel(func(pb *testing.PB) {
		for pb.Next() {
			_ = m.Attached(sub, s.id)
		}
	})
}

func BenchmarkSessionPublish4Subs(b *testing.B) {
	subs := []*struct{ noopSubscriber }{{}, {}, {}, {}}
	s := &session{
		id:          "sess-1",
		name:        "main",
		blocks:      map[proto.BlockID]*entry{},
		subscribers: []Subscriber{subs[0], subs[1], subs[2], subs[3]},
	}
	body := proto.SessionEventBody{Kind: proto.EventViewChanged, Revision: 1}
	b.ReportAllocs()
	for b.Loop() {
		s.publish(body)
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

func BenchmarkSessionBlockMethodParallel(b *testing.B) {
	reg := registry.New()
	if err := reg.Register(benchCreator{}); err != nil {
		b.Fatal(err)
	}
	m := New(reg, noopStore{}, slog.New(slog.NewTextHandler(io.Discard, nil)))
	view := m.CreateSession(context.Background(), "bench")
	created, err := m.CreateBlock(context.Background(), "c1", proto.BlockCreateParams{
		Session: view.Session,
		Creator: terminal.Name,
	})
	if err != nil {
		b.Fatal(err)
	}
	params := proto.BlockMethodParams{
		Session: view.Session,
		Block:   created.Block.ID,
		Method:  "resize",
		Params:  json.RawMessage(`{"rows":40,"cols":120}`),
	}
	ctx := context.Background()

	b.ReportAllocs()
	b.RunParallel(func(pb *testing.PB) {
		for pb.Next() {
			if _, err := m.BlockMethod(ctx, params); err != nil {
				b.Fatal(err)
			}
		}
	})
}
