package workspace

import (
	"math/rand/v2"
	"strings"
	"testing"
	"unicode/utf8"
)

func refOffset(text string, at Position) int {
	if at.Line < 0 {
		return -1
	}
	i := 0
	for range at.Line {
		end := strings.IndexByte(text[i:], '\n')
		if end < 0 {
			return -1
		}
		i += end + 1
	}
	for counted := 0; counted < at.Character && i < len(text) && text[i] != '\n'; {
		r, size := utf8.DecodeRuneInString(text[i:])
		counted++
		if r > 0xFFFF {
			counted++
		}
		i += size
	}
	return i
}

func TestDocumentBufferEditsAndRollback(t *testing.T) {
	t.Parallel()
	const base = "alpha\nbeta 😀 日本\ngamma\n"
	dir := benchmarkDir(t, "doc.txt", base)
	w := New(Options{Dir: t.TempDir()})
	defer func() { _ = w.Close() }()

	doc, _, done, err := w.document(dir, "doc.txt")
	if err != nil {
		t.Fatal(err)
	}
	defer done()

	rng := rand.New(rand.NewPCG(42, 99))
	ref := base
	samples := []string{"", "x", "hello", "😀", "日本", "\n", "a\nb\nc", "line1\n😀\n"}

	for step := range 400 {
		lines := strings.Count(ref, "\n") + 1
		l1, l2 := rng.IntN(lines), rng.IntN(lines)
		if l1 > l2 {
			l1, l2 = l2, l1
		}
		c1, c2 := rng.IntN(20), rng.IntN(20)
		startPos, endPos := Position{Line: l1, Character: c1}, Position{Line: l2, Character: c2}
		rs, re := refOffset(ref, startPos), refOffset(ref, endPos)
		if rs > re {
			startPos, endPos = endPos, startPos
			rs, re = re, rs
		}
		ins := samples[rng.IntN(len(samples))]
		edit := Edit{Range: &Span{Start: startPos, End: endPos}, Text: ins}

		doc.mu.Lock()
		applyErr := doc.apply([]Edit{edit}, "fuzz")
		got := doc.text()
		dirty := doc.dirty
		doc.mu.Unlock()
		if applyErr != nil {
			t.Fatalf("step %d: apply failed: %v", step, applyErr)
		}
		ref = ref[:rs] + ins + ref[re:]
		if got != ref {
			t.Fatalf("step %d: text mismatch\ngot:  %q\nwant: %q", step, got, ref)
		}
		if dirty != (ref != base) {
			t.Fatalf("step %d: dirty=%t, want %t", step, dirty, ref != base)
		}
	}

	doc.mu.Lock()
	if err := doc.apply([]Edit{{Text: base}}, "reset"); err != nil {
		doc.mu.Unlock()
		t.Fatal(err)
	}
	if doc.dirty {
		doc.mu.Unlock()
		t.Fatalf("after reset to base, dirty=true")
	}
	if err := doc.apply([]Edit{
		{Range: &Span{Start: Position{Line: 0, Character: 0}, End: Position{Line: 0, Character: 5}}, Text: "ALPHA"},
		{Range: &Span{Start: Position{Line: 99, Character: 0}, End: Position{Line: 99, Character: 1}}, Text: "bad"},
	}, "atomic"); err == nil {
		doc.mu.Unlock()
		t.Fatalf("expected invalid span error in multi-edit")
	}
	if got := doc.text(); got != base || doc.dirty {
		doc.mu.Unlock()
		t.Fatalf("after failed multi-edit, text=%q dirty=%t, want %q dirty=false", got, doc.dirty, base)
	}
	ver := doc.version
	doc.mu.Unlock()

	revs, _ := doc.since(1)
	if len(revs) != 1 || !revs[0].Snapshot || revs[0].Version != ver || revs[0].Text != base {
		t.Fatalf("since(1) after >%d edits = %+v, want snapshot at %d", documentLog, revs, ver)
	}
}

// FuzzDocumentBuffer runs an edit script on the gap buffer behind an open
// document, from a 64 KB text and with inserts up to 16 KB, so the gap moves
// across many lines and regrows, and checks its text and the offset of every
// line against a plain string after each edit.
//
// Each edit takes 8 bytes of the input: the start and end line (2 bytes each,
// little-endian), the start and end character, and the insert's length in
// 64-byte steps.
func FuzzDocumentBuffer(f *testing.F) {
	var base strings.Builder
	for i := 0; base.Len() < 64<<10; i++ {
		base.WriteString(strings.Repeat("word ", i%17))
		if i%5 == 0 {
			base.WriteString("😀 日本")
		}
		base.WriteByte('\n')
	}
	f.Add([]byte{0, 0, 0, 0, 0, 0, 0, 1})
	f.Add([]byte{10, 0, 3, 0, 20, 0, 0, 255, 200, 0, 1, 0, 7, 3, 0, 0})
	f.Add([]byte{255, 3, 0, 0, 0, 0, 0, 255, 0, 0, 0, 0, 0, 0, 0, 255, 0, 0, 0, 0, 255, 3, 0, 0})
	f.Add([]byte{1, 0, 0, 0, 0, 0, 200, 0, 5, 0, 0, 0, 5, 0, 9, 0})

	f.Fuzz(func(t *testing.T, script []byte) {
		ref := base.String()
		var b textBuf
		b.reset(ref)
		rng := rand.New(rand.NewPCG(uint64(len(script)), 1))
		for step := 0; len(script) >= 8; step++ {
			op := script[:8]
			script = script[8:]
			lines := strings.Count(ref, "\n") + 1
			from := Position{Line: (int(op[0]) | int(op[1])<<8) % lines, Character: int(op[4])}
			to := Position{Line: (int(op[2]) | int(op[3])<<8) % lines, Character: int(op[5])}
			start, end := b.offset(from), b.offset(to)
			if start != refOffset(ref, from) || end != refOffset(ref, to) {
				t.Fatalf("step %d: offsets of %+v and %+v are %d and %d, want %d and %d", step, from, to, start, end, refOffset(ref, from), refOffset(ref, to))
			}
			if start > end {
				start, end = end, start
			}
			ins := insertText(rng, 64*int(op[6])+int(op[7])%64)

			b.replace(start, end, ins)
			ref = ref[:start] + ins + ref[end:]

			if got := b.slice(0, b.len()); got != ref {
				t.Fatalf("step %d: the buffer holds %d bytes that differ from the %d expected", step, len(got), len(ref))
			}
			if len(b.newlines) != strings.Count(ref, "\n") {
				t.Fatalf("step %d: %d newlines indexed, want %d", step, len(b.newlines), strings.Count(ref, "\n"))
			}
			start = 0
			for line := range len(b.newlines) + 2 {
				for _, character := range []int{0, 3, 1 << 20} {
					want := -1
					if start >= 0 {
						want = start + refOffset(ref[start:], Position{Character: character})
					}
					if got := b.offset(Position{Line: line, Character: character}); got != want {
						t.Fatalf("step %d: offset of line %d, character %d = %d, want %d", step, line, character, got, want)
					}
				}
				if start >= 0 {
					if next := strings.IndexByte(ref[start:], '\n'); next >= 0 {
						start += next + 1
					} else {
						start = -1
					}
				}
			}
		}
	})
}

func insertText(rng *rand.Rand, size int) string {
	pieces := []string{"a", "bc", "\n", "😀", "日本", " ", "\n\n", "x\ny"}
	var out strings.Builder
	for out.Len() < size {
		out.WriteString(pieces[rng.IntN(len(pieces))])
	}
	if !utf8.ValidString(out.String()) {
		panic("insertText wrote invalid UTF-8")
	}
	return out.String()
}
