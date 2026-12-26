package terminals

import (
	"bytes"
	"sync"
	"testing"

	"github.com/interfaces-lab/nyte/server/internal/agentenv"
)

func BenchmarkRecordFlood(b *testing.B) {
	term := printed(b, nil)
	chunk := bytes.Repeat([]byte("0123456789abcdef0123456789abcdef\r\n"), 120)

	b.SetBytes(int64(len(chunk)))
	b.ReportAllocs()
	b.ResetTimer()
	for range b.N {
		term.record(chunk)
	}
}

func BenchmarkParallelTerminalsRecord(b *testing.B) {
	const numTerms = 4
	mgr := New(nil, nil, nil, "", agentenv.Env{}, nil)
	terms := make([]*terminal, numTerms)
	for i := range terms {
		terms[i] = printed(b, nil)
	}
	chunk := bytes.Repeat([]byte("line output from parallel build worker\r\n"), 200)

	b.SetBytes(int64(len(chunk)) * numTerms)
	b.ReportAllocs()
	b.ResetTimer()

	for range b.N {
		var wg sync.WaitGroup
		for _, term := range terms {
			wg.Go(func() {
				mgr.recordLocked(term, chunk)
			})
		}
		wg.Wait()
	}
}

func (t *Terminals) recordLocked(term *terminal, chunk []byte) {
	term.mu.Lock()
	term.record(chunk)
	term.mu.Unlock()
}

func BenchmarkInputKeyEncode(b *testing.B) {
	term := printed(b, nil)
	parts := []InputPart{{Key: &Key{Name: "key_a", Mods: []Mod{ModCtrl}}}}

	b.ReportAllocs()
	b.ResetTimer()
	for range b.N {
		out, err := term.encode(parts)
		if err != nil || len(out) == 0 {
			b.Fatalf("encode failed: %v", err)
		}
	}
}

func BenchmarkLaneFrameData(b *testing.B) {
	term := printed(b, nil)
	chunk := bytes.Repeat([]byte("log line with ansi \x1b[32mgreen\x1b[0m text\r\n"), 500)
	for range 20 {
		term.record(chunk)
	}

	l := &lane{client: "c1", name: "mac", at: 0, acked: term.end}
	seen := shown{columns: 120, rows: 40, name: "mac", sized: true}
	var frame []byte

	b.SetBytes(eventLimit)
	b.ReportAllocs()
	b.ResetTimer()
	for range b.N {
		l.at = max(0, term.end-eventLimit)
		l.acked = term.end
		var err error
		frame, err = term.laneFrame(frame[:0], l, &seen, "mac")
		if err != nil || len(frame) == 0 {
			b.Fatalf("laneFrame failed: %v", err)
		}
	}
}
