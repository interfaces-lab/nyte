package cli

import (
	"fmt"
	"strings"
	"testing"
)

func TestAnOutlineOfTooManySymbolsPrintsTheOuterLevelsThatFit(t *testing.T) {
	t.Parallel()

	// Three classes, each with ten methods, each with ten variables.
	var rows []codeRow
	for class := range 3 {
		name := fmt.Sprintf("C%d", class)
		rows = append(rows, codeRow{Name: name, Kind: "class"})
		for method := range 10 {
			rows = append(rows, codeRow{Name: fmt.Sprintf("m%d", method), Kind: "method", Container: name})
			for variable := range 10 {
				rows = append(rows, codeRow{Name: fmt.Sprintf("v%d", variable), Kind: "variable", Container: fmt.Sprintf("%s.m%d", name, method)})
			}
		}
	}
	q := codeQuestion{nested: true, line: namePath, found: func(r codeResult) string { return counted(len(r.rows), "symbol") + " in deep.ts" }}

	printed := strings.Split(strings.TrimSuffix(q.text(codeResult{rows: rows, Answer: codeAnswer{State: "complete"}}, rowLimit), "\n"), "\n")
	if want := "complete: 333 symbols in deep.ts; printed the 33 in the top 2 levels, --all prints every row"; len(printed) != 34 || printed[1] != "C0.m0" || printed[33] != want {
		t.Errorf("an outline of 333 symbols printed %d lines ending %q, want the 33 classes and methods, then %q", len(printed), printed[len(printed)-1], want)
	}

	wide := make([]codeRow, 150)
	for i := range wide {
		wide[i] = codeRow{Name: fmt.Sprintf("f%d", i), Kind: "function"}
	}
	printed = strings.Split(strings.TrimSuffix(q.text(codeResult{rows: wide, Answer: codeAnswer{State: "partial"}}, rowLimit), "\n"), "\n")
	if want := "partial: 150 symbols in deep.ts; printed the first 100 at the top level, --all prints every row"; len(printed) != 101 || printed[99] != "f99" || printed[100] != want {
		t.Errorf("an outline of 150 functions printed %d lines ending %q, want the first 100, then %q", len(printed), printed[len(printed)-1], want)
	}
}
