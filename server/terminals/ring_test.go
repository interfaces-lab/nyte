package terminals

import (
	"bytes"
	"testing"
)

func TestRingBufGrowthWrapAndOversized(t *testing.T) {
	t.Parallel()

	r := newRingBuf(64)
	if r.len() != 0 {
		t.Fatalf("empty ring len = %d, want 0", r.len())
	}

	r.write([]byte("hello "))
	r.write([]byte("world"))
	if got := string(r.appendRange(nil, 0, r.len())); got != "hello world" {
		t.Fatalf("got %q, want %q", got, "hello world")
	}

	// Fill past limit so wrap-around occurs multiple times.
	var want []byte
	want = append(want, "hello world"...)
	for i := range 20 {
		piece := bytes.Repeat([]byte{byte('a' + i)}, 11)
		r.write(piece)
		want = append(want, piece...)
		if len(want) > 64 {
			want = want[len(want)-64:]
		}
		if r.len() != len(want) {
			t.Fatalf("step %d: len = %d, want %d", i, r.len(), len(want))
		}
		got := r.appendRange(nil, 0, r.len())
		if !bytes.Equal(got, want) {
			t.Fatalf("step %d: got %q, want %q", i, got, want)
		}
		if len(want) >= 55 {
			sub := r.appendRange(nil, 10, 55)
			if !bytes.Equal(sub, want[10:55]) {
				t.Fatalf("step %d subrange: got %q, want %q", i, sub, want[10:55])
			}
		}
	}

	// Single write larger than limit keeps only the trailing limit bytes.
	huge := bytes.Repeat([]byte("0123456789"), 20) // 200 bytes
	r.write(huge)
	if r.len() != 64 {
		t.Fatalf("after huge write len = %d, want 64", r.len())
	}
	if got := r.appendRange(nil, 0, r.len()); !bytes.Equal(got, huge[len(huge)-64:]) {
		t.Fatalf("after huge write got %q, want %q", got, huge[len(huge)-64:])
	}
}
