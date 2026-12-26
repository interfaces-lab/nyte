package terminals

import (
	"bytes"
	"fmt"
	"testing"
)

func printed(tb testing.TB, output []byte) *terminal {
	tb.Helper()

	screen, err := newScreen(120, 40)
	if err != nil {
		tb.Fatal(err)
	}

	term := &terminal{Columns: 120, Rows: 40, Epoch: 1, screen: screen, ring: newRingBuf(logLimit), wrote: make(chan struct{})}
	tb.Cleanup(term.closeResources)
	term.record(output)

	return term
}

func passingTests(lines int) []byte {
	var output bytes.Buffer
	for i := range lines {
		fmt.Fprintf(&output, "\x1b[32mok\x1b[0m  github.com/example/pkg%d  %d.%03ds\r\n", i, i%9, i%1000)
	}

	return output.Bytes()
}

func TestAFinishedScreenIsTheScreenItWas(t *testing.T) {
	t.Parallel()

	term := printed(t, passingTests(5000))

	wantText, err := term.text()
	if err != nil {
		t.Fatal(err)
	}

	wantFrame, err := term.laneFrame(nil, &lane{at: -1}, &shown{}, "here")
	if err != nil {
		t.Fatal(err)
	}

	term.finishScreen()

	if term.screen != nil || term.finished == nil {
		t.Fatalf("a finished terminal has the screen %v and the packed screen %v; want only the packed one", term.screen, term.finished)
	}

	text, err := term.text()
	if err != nil || text != wantText {
		t.Errorf("a finished terminal reads as %d bytes of text and %v, want the same %d bytes as before", len(text), err, len(wantText))
	}

	frame, err := term.laneFrame(nil, &lane{at: -1}, &shown{}, "here")
	if err != nil || !bytes.Equal(frame, wantFrame) {
		t.Errorf("a finished terminal sends a snapshot of %d bytes and %v, want the same %d bytes as before", len(frame), err, len(wantFrame))
	}
}

func TestAFinishedScreenHoldsAFractionOfARunningOne(t *testing.T) {
	t.Parallel()

	term := printed(t, passingTests(20000))
	running := term.screenBytes()
	term.finishScreen()

	if finished := term.screenBytes(); finished == 0 || finished > running/10 {
		t.Errorf("a finished screen holds %d bytes, want some and at most a tenth of the %d it held running", finished, running)
	}
}

func TestAFinishedLogReadsAsItWasPrinted(t *testing.T) {
	t.Parallel()

	for _, lines := range []int{0, 1, 5000, 100000} {
		term := printed(t, passingTests(lines))
		size, held := term.logLen(), term.logBytes()
		ranges := [][2]int{{0, size}, {0, 1}, {size - 1, size}, {packedBlock - 3, packedBlock + 3}, {packedBlock, 2 * packedBlock}, {10, 3*packedBlock + 10}}

		var want [][]byte
		for _, r := range ranges {
			chunk, err := term.appendLog(nil, r[0], r[1])
			if err != nil {
				t.Fatal(err)
			}
			want = append(want, chunk)
		}

		term.finishLog()

		if term.logLen() != size {
			t.Errorf("a finished log of %d lines keeps %d bytes, want the %d it had", lines, term.logLen(), size)
		}
		if lines > 1 && term.logBytes() > held/3 {
			t.Errorf("a finished log of %d lines holds %d bytes, want at most a third of the %d it held", lines, term.logBytes(), held)
		}
		for i, r := range ranges {
			if got, err := term.appendLog(nil, r[0], r[1]); err != nil || !bytes.Equal(got, want[i]) {
				t.Errorf("bytes %d to %d of %d finished lines are %d bytes and %v, want the same %d as before", r[0], r[1], lines, len(got), err, len(want[i]))
			}
		}
	}
}

func TestAScreenThatCantBePackedStaysReadable(t *testing.T) {
	t.Parallel()

	unfinished := append([]byte("before\r\n\x1b]0;"), bytes.Repeat([]byte("a"), continuationLimit+1)...)
	term := printed(t, unfinished)

	if _, err := term.screen.Snapshot(); err == nil {
		t.Skip("libghostty snapshots a sequence this long")
	}

	term.finishScreen()

	if text, err := term.text(); err != nil || text != "before" {
		t.Errorf("the terminal reads %q and %v, want what it printed before the sequence", text, err)
	}
}
