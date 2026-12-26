package cli

import (
	"fmt"
	"math"
	"slices"
	"strings"
	"testing"

	"github.com/spf13/cobra"
)

func TestTheMoreUsesASymbolHasTheLessOfEachIsPrinted(t *testing.T) {
	t.Parallel()

	// A function of 40 lines with two lines of parameters and a use on line 30.
	lines := []string{"func long(a int,", "\tb int) {"}
	for n := 3; n < 40; n++ {
		lines = append(lines, fmt.Sprintf("\tline%d()", n))
	}
	lines = append(lines, "}")
	long := codeDeclaration{Path: "a.go", Kind: "function", Name: "long", Begins: 101, EndLine: 140, Code: strings.Join(lines, "\n"), Uses: []codeUse{{Line: 130}}}
	of := func(users, room int) string {
		r := codeResult{shown: shownCode{Users: make([]codeDeclaration, users)}, Answer: codeAnswer{State: "complete"}}
		for i := range r.shown.Users {
			r.shown.Users[i] = long
		}
		printed := codeScope{}.code([]codeResult{r}, true, room)[0]
		return printed.rows + printed.last
	}

	title := "a.go:101-140 function long, uses on 130\nfunc long(a int,\n\tb int) {\n"
	if got, want := of(1, codeLimit), title+"... 103-126\n\tline27()\n\tline28()\n\tline29()\n\tline30()\n\tline31()\n\tline32()\n\tline33()\n... 134-140\ncomplete: no declarations; 1 use in 1 place under .\n"; got != want {
		t.Errorf("one use is printed as\n%s\nwant\n%s", got, want)
	}
	if got, want := of(190, codeLimit), title+"... 103-129\n\tline30()\n... 131-140\n"; !strings.HasPrefix(got, want) || !strings.HasSuffix(got, "\ncomplete: no declarations; 190 uses in 190 places under .\n") {
		t.Errorf("190 uses start\n%.400s\nwant only the line of each\n%s", got, want)
	}
	if got := of(1000, codeLimit); len(got) > codeLimit+200 || !strings.Contains(got, "places under .; printed the first ") {
		t.Errorf("1000 uses print %d characters ending %q, want at most %d and how many are printed", len(got), got[len(got)-100:], codeLimit)
	}
	if got := of(1, math.MaxInt); !strings.Contains(got, strings.Join(lines, "\n")) {
		t.Errorf("--all prints\n%s\nwant all of the function", got)
	}
}

func TestSymbolsOfOneNameAreOneAnswerOnlyWhenTheyShareAUse(t *testing.T) {
	t.Parallel()

	// The first and the third share a use through the second. The fourth is
	// used on a line the first is used on, further along.
	uses := [][]string{{"x:1:1"}, {"x:1:1", "y:2:1"}, {"y:2:1"}, {"x:1:9"}, nil}
	groups := byFamily("Close", []string{"a.go:1:1", "b.go:1:1", "c.go:1:1", "d.go:1:1", "e.go:1:1"}, uses, func(family []int) (codeResult, error) {
		return codeResult{ID: fmt.Sprint(family)}, nil
	})
	got := make([]string, len(groups))
	for i, group := range groups {
		got[i] = group.asked + " " + group.result.ID
	}
	if want := []string{"Close at a.go:1:1, b.go:1:1, c.go:1:1 [0 1 2]", "Close at d.go:1:1 [3]", "Close at e.go:1:1 [4]"}; !slices.Equal(got, want) {
		t.Errorf("the symbols are answered as %q, want %q", got, want)
	}
}

func TestAGapOfNoRowKeepsTheAnswerWhole(t *testing.T) {
	t.Parallel()

	ofLast := codeUnchecked{What: "1 file in .", Why: "outside two"}
	r := codeResult{Answer: codeAnswer{State: "partial", Unchecked: []codeUnchecked{ofLast}}, shown: shownCode{
		Declarations: []codeDeclaration{{Name: "host"}, {Name: "host", Unchecked: []codeUnchecked{ofLast}}},
		Users:        []codeDeclaration{{Uses: []codeUse{{Line: 1, Of: []int{0}}}}},
	}}
	if groups := (codeScope{}).shownByFamily("host", r); len(groups) != 2 || groups[0].result.Answer.State != "complete" || groups[1].result.Answer.State != "partial" {
		t.Errorf("two symbols, one with a gap, are answered as %+v, want the other complete", groups)
	}
	r.Answer.Unchecked = append(r.Answer.Unchecked, codeUnchecked{What: "files past the first 9 paths", Why: "more than one listing reads"})
	if groups := (codeScope{}).shownByFamily("host", r); len(groups) != 1 || len(groups[0].result.Answer.Unchecked) != 2 {
		t.Errorf("an answer with a gap that no row has is split into %+v, want it whole, with both gaps", groups)
	}
}

func TestPlanningAgainKeepsTheOptionsTheEditWasAskedWith(t *testing.T) {
	t.Parallel()

	e := &env{}
	for _, tc := range []struct {
		cmd  *cobra.Command
		args []string
		want []string
	}{
		{e.moveCommand(), []string{"shapes.go:Describe", "--to", "describe.go", "--expect", "1d8785a544ea4dcb", "--partial"}, []string{"move", "shapes.go:Describe", "--to", "describe.go", "--plan"}},
		{e.actCommand(), []string{"a.go:1:2", "--input", "to=b.go", "--kind", "refactor", "--input", "name=x,y"}, []string{"act", "a.go:1:2", "--input", "to=b.go", "--input", "name=x,y", "--kind", "refactor", "--plan"}},
		{e.signatureCommand(), []string{"a.go:F", "--order", "b,a", "--results", `2,"func(a, b int)"`, "--all"}, []string{"signature", "a.go:F", "--all", "--order", "b,a", "--results", `2,"func(a, b int)"`, "--plan"}},
	} {
		if err := tc.cmd.ParseFlags(tc.args); err != nil {
			t.Fatal(err)
		}
		if got := planAgain(tc.cmd); !slices.Equal(got, tc.want) {
			t.Errorf("%q is planned again with %q, want %q", tc.args, got, tc.want)
		}
	}
}
