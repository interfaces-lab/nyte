//go:build darwin || linux

package terminals_test

import (
	"bytes"
	"strings"
	"testing"

	"go.mitchellh.com/libghostty"

	"github.com/interfaces-lab/nyte/server/internal/nytetest"
)

type backfill struct {
	t       *testing.T
	source  bytes.Buffer
	decoder *libghostty.SnapshotDecoder
	screen  *libghostty.Terminal
	ends    []int
	done    bool
}

func (b *backfill) Read(p []byte) (int, error) {
	n, _ := b.source.Read(p)

	return n, nil
}

func restoreScreen(t *testing.T, v *viewer) *backfill {
	t.Helper()

	b := &backfill{t: t, ends: []int{v.screen}}
	b.source.Write(v.snapshot)

	decoder, err := libghostty.NewSnapshotDecoder(b)
	if err != nil {
		t.Fatal(err)
	}

	t.Cleanup(decoder.Close)

	screen, err := decoder.Ready()
	if err != nil {
		t.Fatalf("the SCREEN of %d bytes didn't restore: %v", v.screen, err)
	}

	t.Cleanup(screen.Close)

	b.decoder, b.screen = decoder, screen

	return b
}

func (b *backfill) history(chunk []byte, whole int) {
	b.t.Helper()

	b.source.Write(chunk)
	b.ends = append(b.ends, b.ends[len(b.ends)-1]+len(chunk))

	upTo := b.ends[len(b.ends)-2]
	if b.ends[len(b.ends)-1] == whole {
		upTo = whole
	}

	for !b.done {
		offset, err := b.decoder.SourceOffset()
		if err != nil {
			b.t.Fatal(err)
		}

		if int(offset) >= upTo && upTo < whole {
			return
		}

		more, err := b.decoder.Next()
		if err != nil {
			b.t.Fatalf("decoding the scrollback at %d of %d bytes: %v", offset, whole, err)
		}

		b.done = !more
	}
}

func follow(t *testing.T, v *viewer, b *backfill, until func() bool) {
	t.Helper()

	for !b.done || !until() {
		before := len(v.snapshot)
		out := len(v.out)

		switch v.next() {
		case 0x15:
			b.history(v.snapshot[before:], v.whole)
		case 0x11:
			b.screen.VTWrite(v.out[out:])
		}
	}
}

func plain(t *testing.T, screen *libghostty.Terminal) string {
	t.Helper()

	formatter, err := libghostty.NewFormatter(screen, libghostty.WithFormatterFormat(libghostty.FormatterFormatPlain), libghostty.WithFormatterTrim(true))
	if err != nil {
		t.Fatal(err)
	}

	defer formatter.Close()

	text, err := formatter.FormatString()
	if err != nil {
		t.Fatal(err)
	}

	return text
}

func printedLongAgo(t *testing.T, owner *nytetest.Client, term string) {
	t.Helper()

	early := connect(t, owner, term, "watcher", "Watcher", epochOf(t, owner, term), 0)
	early.until("the end of the numbers", func() bool { return bytes.Contains(early.out, []byte("done\r\n")) })
}

const styledLines = `i=0; while [ $i -lt 20000 ]; do printf '\033[3%dmline\033[0m \033[1m%d\033[0m \033[4mpath/to/file.go:%d\033[0m\n' $((i%8)) $i $i; i=$((i+1)); done; echo done; cat`

func TestAStreamedLaneSendsTheScreenFirstAndTheScrollbackBehindIt(t *testing.T) {
	t.Parallel()

	owner := nytetest.New(t).Owner()
	term := newID()

	owner.Call("terminals.start", params{"id": term, "folder": t.TempDir(), "command": styledLines, "columns": 120, "rows": 40}).AssertOK()
	printedLongAgo(t, owner, term)

	v := dial(t, owner, params{"stream_history": true}, term, "phone", "iPhone", 0, -1)
	if v.next() != 0x14 || v.screen*4 > v.whole {
		t.Fatalf("a streamed lane began with frame %#x holding %d of %d bytes, want SCREEN with at most a quarter", v.frames[0], v.screen, v.whole)
	}

	b := restoreScreen(t, v)
	shown := plain(t, b.screen)

	owner.Call("terminals.write", params{"id": term, "data": "typed\n"}).AssertOK()
	follow(t, v, b, func() bool { return bytes.Contains(v.out, []byte("typed\r\ntyped\r\n")) })

	whole := screenOf(t, v.snapshot, string(v.out))
	if got := plain(t, b.screen); got != whole {
		t.Errorf("restored a piece at a time, the terminal shows %d bytes ending %q; restored at once, %d bytes ending %q", len(got), tail([]byte(got)), len(whole), tail([]byte(whole)))
	}

	oldest, _, _ := strings.Cut(whole, "\n")
	if !strings.Contains(shown, "done") || strings.Contains(shown, oldest) {
		t.Errorf("the SCREEN alone shows %d bytes ending %q, want the last lines without the oldest kept, %q", len(shown), tail([]byte(shown)), oldest)
	}

	if histories := bytes.Count(v.frames, []byte{0x15}); histories < 2 {
		t.Errorf("the scrollback came in %d HISTORY frames, want it cut into several", histories)
	}
}

func TestAWiderSizeWaitsForTheScrollback(t *testing.T) {
	t.Parallel()

	owner := nytetest.New(t).Owner()
	term := newID()

	owner.Call("terminals.start", params{"id": term, "folder": t.TempDir(), "command": styledLines, "columns": 120, "rows": 40}).AssertOK()
	printedLongAgo(t, owner, term)

	v := dial(t, owner, params{"stream_history": true}, term, "studio", "Studio", 0, -1)
	v.until("the first SIZE", func() bool { return v.sizes > 0 })

	phone := connect(t, owner, term, "phone", "iPhone", 0, -1)
	phone.want(50, 20, 1)

	v.until("the phone's SIZE", func() bool {
		if v.size.columns == 50 && len(v.snapshot) < v.whole {
			t.Fatalf("SIZE of 50 columns came with %d of %d snapshot bytes sent", len(v.snapshot), v.whole)
		}

		return v.size.columns == 50
	})
}
