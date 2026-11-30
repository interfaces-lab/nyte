package data

import (
	"context"
	"math"
	"testing"

	"github.com/interfaces-lab/nyte/server/blocks"
	"github.com/interfaces-lab/nyte/server/proto"
)

type sliceStream struct {
	ch    *channel
	chunk blocks.Chunk
	rem   int
}

func (s *sliceStream) Next(context.Context) (blocks.Chunk, error) {
	if s.rem <= 0 {
		return blocks.Chunk{}, blocks.ErrClosed
	}
	s.rem--
	s.ch.ack(math.MaxUint64)
	return s.chunk, nil
}

func (s *sliceStream) Close() error { return nil }

func BenchmarkChannelPump4KB(b *testing.B) {
	payload := make([]byte, 4096)
	b.SetBytes(int64(len(payload)))
	b.ReportAllocs()
	b.ResetTimer()

	st := &sliceStream{chunk: blocks.Chunk{Bytes: payload}, rem: b.N}
	ch := newChannel(nil, st, proto.DataTerminalV1)
	st.ch = ch
	ch.pump(context.Background())
}

func BenchmarkChannelPumpWithMeta(b *testing.B) {
	payload := make([]byte, 4096)
	meta := []byte(`{"kind":"resize","rows":40,"cols":120}`)
	b.SetBytes(int64(len(payload) + len(meta)))
	b.ReportAllocs()
	b.ResetTimer()

	st := &sliceStream{chunk: blocks.Chunk{Bytes: payload, Meta: meta}, rem: b.N}
	ch := newChannel(nil, st, proto.DataTerminalV1)
	st.ch = ch
	ch.pump(context.Background())
}

func BenchmarkTicketsIssueRedeem(b *testing.B) {
	tickets := NewTickets()
	scope := Scope{Client: "c1", Subprotocol: proto.DataTerminalV1}
	for range 100 {
		tickets.Issue(scope)
	}
	b.ReportAllocs()
	b.ResetTimer()

	for range b.N {
		k, _ := tickets.Issue(scope)
		_, _ = tickets.Redeem(k, proto.DataTerminalV1)
	}
}
