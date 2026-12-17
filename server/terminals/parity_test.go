package terminals

import (
	"bytes"
	"encoding/json"
	"flag"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

var update = flag.Bool("update", false, "rewrite testdata/parity.json")

type parityCase struct {
	Name     string `json:"name"`
	Cols     uint16 `json:"cols"`
	Rows     uint16 `json:"rows"`
	Input    []byte `json:"input"`
	Tail     []byte `json:"tail"`
	Snapshot []byte `json:"snapshot"`
}

func parityCases() []parityCase {
	var scroll strings.Builder

	for i := range 300 {
		fmt.Fprintf(&scroll, "\x1b[3%dm%05d\x1b[0m \x1b[1mbuild\x1b[0m step %d\r\n", 1+i%6, i, i)
	}

	return []parityCase{
		{Name: "plain", Cols: 80, Rows: 24, Input: []byte("hello\r\nworld")},
		{
			Name: "styles",
			Cols: 40,
			Rows: 8,
			Input: []byte("\x1b[1;31mbold red\x1b[0m \x1b[38;5;208m256\x1b[0m \x1b[38;2;10;200;30mrgb\x1b[0m" +
				"\r\n\x1b[4:3mcurly\x1b[0m \x1b[7minverse\x1b[0m \U0001F44D\U0001F3FD wide 漢字" +
				"\r\n\x1b]8;;https://ghostty.org\x1b\\link\x1b]8;;\x1b\\ after\x1b[5;12H*"),
		},
		{Name: "scrollback", Cols: 80, Rows: 24, Input: []byte(scroll.String())},
		{Name: "wrapped", Cols: 20, Rows: 4, Input: []byte("0123456789abcdefghij-wrapped\r\nshort")},
		{
			Name:  "alternate",
			Cols:  40,
			Rows:  6,
			Input: []byte("primary line\r\n\x1b[?1049h\x1b[?1002h\x1b[?1007h\x1b[H\x1b[2Jalternate\x1b[3;5Hx"),
			Tail:  []byte("y"),
		},
		{Name: "split-csi", Cols: 20, Rows: 3, Input: []byte("plain \x1b[3"), Tail: []byte("1mred\x1b[0m done")},
		{Name: "split-utf8", Cols: 20, Rows: 3, Input: []byte("euro \xe2\x82"), Tail: []byte("\xac!")},
		{
			Name:  "split-osc",
			Cols:  40,
			Rows:  3,
			Input: []byte("a \x1b]8;;https://exa"),
			Tail:  []byte("mple.com\x1b\\link\x1b]8;;\x1b\\ b"),
		},
	}
}

// TestParityFixtures checks testdata/parity.json against the snapshots a terminal's screen gives
// for each case's input. The desktop restores each snapshot in its own emulator, writes the tail
// to it and to one that read the input, and checks both draw the same screen
// (apps/desktop/src/renderer/terminal/vt/test/snapshot.test.ts).
func TestParityFixtures(t *testing.T) {
	t.Parallel()

	cases := parityCases()

	for i := range cases {
		c := &cases[i]
		screen, err := newScreen(c.Cols, c.Rows)
		if err != nil {
			t.Fatal(err)
		}

		screen.VTWrite(c.Input)
		c.Snapshot, err = (&terminal{screen: screen}).snapshotInto(nil)
		screen.Close()
		if err != nil {
			t.Fatalf("%s: %v", c.Name, err)
		}
	}

	got, err := json.MarshalIndent(cases, "", "  ")
	if err != nil {
		t.Fatal(err)
	}

	got = append(got, '\n')
	path := filepath.Join("testdata", "parity.json")

	if *update {
		if err := os.WriteFile(path, got, 0o644); err != nil {
			t.Fatal(err)
		}

		return
	}

	want, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}

	if !bytes.Equal(got, want) {
		t.Fatalf("%s is stale; run sh scripts/vt.sh go test ./terminals -run TestParityFixtures -update", path)
	}
}
