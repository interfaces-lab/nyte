package terminals

import (
	"bytes"
	"sync"
	"testing"
	"time"

	"go.mitchellh.com/libghostty"
)

func newBenchTerminal(b *testing.B) *terminal {
	b.Helper()

	screen, err := libghostty.NewTerminal(
		libghostty.WithSize(120, 40),
		libghostty.WithMaxScrollbackBytes(logLimit),
		libghostty.WithContinuationMaxBytes(continuationLimit),
	)
	if err != nil {
		b.Fatal(err)
	}
	b.Cleanup(func() {
		// screen closed by closeResources below
	})

	term := &terminal{
		Terminal: Terminal{Columns: 120, Rows: 40, Epoch: 1},
		ring:     newRingBuf(logLimit),
		screen:   screen,
		wrote:    make(chan struct{}),
		cols:     120,
		rows:     40,
		settle:   time.AfterFunc(time.Hour, func() {}),
	}
	b.Cleanup(func() {
		term.stopSettle()
		term.mu.Lock()
		term.closeResources()
		term.mu.Unlock()
	})

	return term
}

func BenchmarkRecordFlood(b *testing.B) {
	term := newBenchTerminal(b)
	chunk := bytes.Repeat([]byte("0123456789abcdef0123456789abcdef\r\n"), 120) // ~4 KiB per PTY read

	b.SetBytes(int64(len(chunk)))
	b.ReportAllocs()
	b.ResetTimer()
	for range b.N {
		term.record(chunk)
	}
}

func BenchmarkParallelTerminalsRecord(b *testing.B) {
	const numTerms = 4
	mgr := New(nil, nil, nil)
	terms := make([]*terminal, numTerms)
	for i := range terms {
		terms[i] = newBenchTerminal(b)
	}
	chunk := bytes.Repeat([]byte("line output from parallel build worker\r\n"), 200) // 8 KiB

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
	term := newBenchTerminal(b)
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
	term := newBenchTerminal(b)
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
