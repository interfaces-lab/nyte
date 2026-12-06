package vt

import (
	"bytes"
	"fmt"
	"runtime"
	"runtime/debug"
	"testing"
)

func buildLog(lines int) []byte {
	var b bytes.Buffer

	for i := range lines {
		fmt.Fprintf(&b, "\x1b[2m%6d\x1b[0m \x1b[3%dm[build]\x1b[0m compiling packages/core/src/file-%d.ts\r\n", i, 1+i%6, i)
	}

	return b.Bytes()
}

func plainText(size int) []byte {
	line := "The quick brown fox jumps over the lazy dog; 0123456789 abcdefghijklmnopqrstuv\r\n"

	return bytes.Repeat([]byte(line), size/len(line)+1)[:size]
}

func truecolorCells(size int) []byte {
	var b bytes.Buffer

	for i := 0; b.Len() < size; i++ {
		fmt.Fprintf(&b, "\x1b[38;2;%d;%d;%dm\x1b[48;2;%d;%d;%dm▀", i%256, (i/3)%256, (i/7)%256, (i/5)%256, i%251, (i/11)%256)

		if i%80 == 79 {
			b.WriteString("\x1b[0m\r\n")
		}
	}

	return b.Bytes()
}

func cursorStorm(size int) []byte {
	var b bytes.Buffer

	for i := 0; b.Len() < size; i++ {
		fmt.Fprintf(&b, "\x1b[%d;%dH\x1b[1;3%dm%c", 1+(i*7)%24, 1+(i*13)%80, i%8, 'a'+i%26)
	}

	return b.Bytes()
}

func BenchmarkWrite(b *testing.B) {
	const size = 4 << 20

	inputs := []struct {
		name  string
		data  []byte
		chunk int
	}{
		{"plain/32KiB", plainText(size), 32 << 10},
		{"build-log/32KiB", buildLog(size / 70), 32 << 10},
		{"build-log/1KiB", buildLog(size / 70), 1 << 10},
		{"build-log/64B", buildLog(size / 70), 64},
		{"truecolor/32KiB", truecolorCells(size), 32 << 10},
		{"cursor-storm/32KiB", cursorStorm(size), 32 << 10},
	}

	for _, in := range inputs {
		b.Run(in.name, func(b *testing.B) {
			term, err := New(Size{Cols: 80, Rows: 24}, Options{})
			if err != nil {
				b.Fatal(err)
			}
			defer func() { _ = term.Close() }()

			b.SetBytes(int64(len(in.data)))

			for b.Loop() {
				for p := in.data; len(p) > 0; {
					n := min(in.chunk, len(p))
					term.Write(p[:n])
					p = p[n:]
				}
			}
		})
	}
}

func BenchmarkSnapshot(b *testing.B) {
	screens := []struct {
		name  string
		lines int
	}{
		{"80x24", 24},
		{"80x24+10k-scrollback", 10_000 + 24},
	}

	for _, s := range screens {
		b.Run(s.name, func(b *testing.B) {
			term, err := New(Size{Cols: 80, Rows: 24}, Options{})
			if err != nil {
				b.Fatal(err)
			}
			defer func() { _ = term.Close() }()

			term.Write(buildLog(s.lines))

			snap, err := term.Snapshot()
			if err != nil {
				b.Fatal(err)
			}

			for b.Loop() {
				if _, err := term.Snapshot(); err != nil {
					b.Fatal(err)
				}
			}

			b.ReportMetric(float64(len(snap)), "snapshot-B")
		})
	}
}

func BenchmarkIdleMemory(b *testing.B) {
	const terminals = 48

	for _, lines := range []int{24, 10_000} {
		b.Run(fmt.Sprintf("%d-lines", lines), func(b *testing.B) {
			output := buildLog(lines)

			for b.Loop() {
				base := measure(b, nil)
				terms := make([]*Terminal, terminals)

				for i := range terms {
					term, err := New(Size{Cols: 80, Rows: 24}, Options{})
					if err != nil {
						b.Fatal(err)
					}

					term.Write(output)
					terms[i] = term
				}

				warm := measure(b, terms)

				for _, term := range terms {
					term.Compress()
				}

				compressed := measure(b, terms)

				for _, term := range terms {
					if _, err := term.Snapshot(); err != nil {
						b.Fatal(err)
					}
				}

				attached := measure(b, terms)

				for _, term := range terms {
					_ = term.Close()
				}

				per := func(m memory, field func(memory) int64) float64 {
					return float64(field(m)-field(base)) / terminals / 1024
				}
				vtResident := func(m memory) int64 { return m.vt }
				rss := func(m memory) int64 { return m.rss }
				footprint := func(m memory) int64 { return m.footprint }

				b.ReportMetric(per(warm, vtResident), "vt-KiB/term")
				b.ReportMetric(per(compressed, vtResident), "vt-compressed-KiB/term")
				b.ReportMetric(per(warm, rss), "rss-KiB/term")
				b.ReportMetric(per(compressed, rss), "rss-compressed-KiB/term")
				b.ReportMetric(per(attached, rss), "rss-after-snapshot-KiB/term")

				if base.footprint > 0 {
					b.ReportMetric(per(warm, footprint), "footprint-KiB/term")
					b.ReportMetric(per(compressed, footprint), "footprint-compressed-KiB/term")
				}

				b.ReportMetric(0, "ns/op")
			}
		})
	}
}

type memory struct {
	vt, rss, footprint int64
}

func measure(b *testing.B, terms []*Terminal) memory {
	b.Helper()

	runtime.GC()
	debug.FreeOSMemory()
	m := processMemory(b)

	for _, t := range terms {
		t.mu.Lock()
		usage, err := t.term.MemoryUsage()
		t.mu.Unlock()
		if err != nil {
			b.Fatal(err)
		}

		m.vt += int64(usage.Total().ResidentBytes)
	}

	return m
}
