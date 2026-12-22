package workspace

import (
	"math/rand/v2"
	"strings"
	"testing"
)

func TestReplacingTurnsOneTextIntoTheOther(t *testing.T) {
	random := rand.New(rand.NewPCG(1, 2)) //nolint:gosec // G404: a repeatable test.
	lines := []string{"a\n", "b\n", "aa\n", "\n", "é😀\n", "x\r\n", "a", "b"}
	text := func() string {
		var made strings.Builder
		for range random.IntN(6) {
			made.WriteString(lines[random.IntN(len(lines))])
		}
		return made.String()
	}
	for range 200_000 {
		from, to := text(), text()
		if got, _, err := splice("text", from, replacing(from, to)); err != nil || got != to {
			t.Fatalf("replacing(%q, %q) = %+v, which makes %q (%v)", from, to, replacing(from, to), got, err)
		}
	}

	whole := strings.Repeat("line\n", 10_000)
	edits := replacing(whole+"old\n"+whole, whole+"new\nmore\n"+whole)
	if len(edits) != 1 || edits[0].Text != "new\nmore\n" || edits[0].Range.Start.Line != 10_000 || edits[0].Range.End.Line != 10_001 {
		t.Errorf("one line of 20,001 changed, and the edit is %+v", edits)
	}
}
