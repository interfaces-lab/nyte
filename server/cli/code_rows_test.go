package cli

import (
	"errors"
	"fmt"
	"maps"
	"os"
	"path/filepath"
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

func TestARangeIsWholeLinesTwoPlacesOrOnePlace(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	// The last line of the first file has a tab, and a character that is two
	// UTF-16 units. The second file ends without a newline.
	for name, text := range map[string]string{"a.go": "one\n\ttwo \U0001F600\n", "sub/b.go": "one\r\ntwo"} {
		if err := os.MkdirAll(filepath.Dir(filepath.Join(dir, name)), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(dir, name), []byte(text), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	s := codeScope{folder: dir, cwd: filepath.Join(dir, "sub")}

	for arg, want := range map[string]map[string]any{
		"../a.go:1-2":       {"path": "a.go", "line": 1, "column": 1, "end_line": 2, "end_column": 8},
		"../a.go:2-2":       {"path": "a.go", "line": 2, "column": 1, "end_line": 2, "end_column": 8},
		"b.go:1-1":          {"path": "sub/b.go", "line": 1, "column": 1, "end_line": 1, "end_column": 4},
		"b.go:1-2":          {"path": "sub/b.go", "line": 1, "column": 1, "end_line": 2, "end_column": 4},
		"b.go:1:2-2:3":      {"path": "sub/b.go", "line": 1, "column": 2, "end_line": 2, "end_column": 3},
		"b.go:2:1":          {"path": "sub/b.go", "line": 2, "column": 1},
		"../gone.go:8:2":    {"path": "gone.go", "line": 8, "column": 2},
		"../a:1.go:3:4-5:6": {"path": "a:1.go", "line": 3, "column": 4, "end_line": 5, "end_column": 6},
	} {
		if got, err := s.span(arg); err != nil || !maps.Equal(got, want) {
			t.Errorf("span(%q) = %v, %v; want %v", arg, got, err, want)
		}
	}
	for arg, told := range map[string]string{
		"b.go":           "b.go is no range, as price.go:8-14, price.go:8:2-14:3 or price.go:8:2 is",
		"b.go:2":         "b.go:2 is no range",
		"b.go:1:2-2":     "b.go:1:2-2 is no range",
		"b.go:1-2:3":     "b.go:1-2:3 is no range",
		"b.go:0-2":       "b.go:0-2 is no range",
		"b.go:2-1":       "b.go:2-1 ends before it starts",
		"b.go:2:5-2:1":   "b.go:2:5-2:1 ends before it starts",
		"b.go:1-3":       "b.go has 2 lines, and the range ends at line 3",
		"../a.go:1-3":    "../a.go has 2 lines, and the range ends at line 3",
		"../gone.go:1-2": "Can't read ../gone.go to find where line 2 ends",
		"../../x.go:1-2": "../../x.go is outside the folder",
	} {
		got, err := s.span(arg)
		if failed, ok := errors.AsType[*failure](err); !ok || failed.reason != "usage" || !strings.HasPrefix(failed.headline, told) || len(failed.headline) > 100 && !strings.Contains(told, "outside") {
			t.Errorf("span(%q) = %v, %v; want a usage failure that starts %q, within 100 characters", arg, got, err, told)
		}
	}
}

func TestAnEditThatIsUnavailableNamesTheOptionThatChangesTheAnswer(t *testing.T) {
	t.Parallel()

	e := &env{}
	move, act, inline := &codeEdit{cmd: e.moveCommand()}, &codeEdit{cmd: e.actCommand()}, &codeEdit{cmd: e.inlineCommand()}
	unavailable := func(r codeResult) codeResult {
		r.Answer = codeAnswer{State: "unavailable", Provider: "gopls", Reason: "gopls needs 1 input that the call does not give, or gives as it does not take it; inputs says which"}
		return r
	}
	file := codeInput{Name: "to", Description: "destination file uri, e.g. file:///path/to/file.go", Kind: "file", Required: true, Error: "not given"}
	named := codeInput{Name: "interface", Description: "fully qualified interface identifier", Kind: "lazyEnum", Required: true, Default: "error", Error: "not given"}

	for _, tc := range []struct {
		edit   *codeEdit
		result codeResult
		want   string
	}{
		// An input the command has an option for is that option, and a file is never the URI a provider asks for.
		{move, unavailable(codeResult{Inputs: []codeInput{file}}), "unavailable: gopls needs --to <FILE>; nothing changed\n"},
		{act, unavailable(codeResult{Inputs: []codeInput{file}}), "unavailable: gopls needs --input to=<FILE>; nothing changed\n"},
		{act, unavailable(codeResult{Inputs: []codeInput{named}}), "unavailable: gopls needs --input interface=<VALUE> (fully qualified interface identifier, default error); nothing changed\n"},
		// A command with no option for it says which command has.
		{inline, unavailable(codeResult{Inputs: []codeInput{file}}), "unavailable: gopls needs to, which nyte code act takes as --input to=<FILE>; nothing changed\n"},
		// What the provider refuses is said in its words, with what it would take.
		{move, unavailable(codeResult{Inputs: []codeInput{{Name: "to", Kind: "file", Error: "destination file must be a go file"}}}), "unavailable: gopls refuses --to: destination file must be a go file; nothing changed\n"},
		{act, unavailable(codeResult{Inputs: []codeInput{
			{Name: "interface", Kind: "lazyEnum", Options: []string{"io.Reader", "bufio.Reader"}, Error: "Reader names 2 things"},
			{Name: "speed", Kind: "enum", Options: []string{"slow", "fast"}, Error: "not given"},
		}}), "unavailable: gopls refuses --input interface: Reader names 2 things, one of: io.Reader, bufio.Reader; gopls needs --input speed=slow|fast; nothing changed\n"},
	} {
		if got := tc.edit.declined(tc.result); got != tc.want {
			t.Errorf("an unavailable %s prints\n%s\nwant\n%s", tc.edit.cmd.Name(), got, tc.want)
		}
	}

	// With no one action to take, the actions there are rows, and the line
	// names the option that takes one.
	several := codeResult{
		Actions: []codeRow{
			{Kind: "refactor.extract.variable", Title: "Extract variable"},
			{Kind: "refactor.extract.variable-all", Title: "Extract 2 occurrences of x"},
			{Kind: "refactor.move", Title: "Move it", Disabled: "it stays", Inputs: []codeInput{file, {Name: "depth", Description: "how deep"}}},
		},
		Answer: codeAnswer{State: "unavailable", Provider: "gopls", Reason: "gopls offers 3 actions at a.go:1:1 that match; name one by kind, and by title where several have the kind"},
	}
	want := "refactor.extract.variable: Extract variable\nrefactor.extract.variable-all: Extract 2 occurrences of x\nrefactor.move: Move it (disabled: it stays); needs --input to=<FILE>; takes --input depth=<VALUE> (how deep)\nunavailable: gopls offers 3 actions at a.go:1:1 that match; --kind <KIND> takes one of the rows above; nothing changed\n"
	if got := act.declined(several); got != want {
		t.Errorf("an edit with several actions to take prints\n%s\nwant\n%s", got, want)
	}
	several.Actions[1].Kind = "refactor.extract.variable"
	if got, want := act.declined(several), "; --kind <KIND> takes one of the rows above, with --title <TITLE> where several have the kind; nothing changed\n"; !strings.HasSuffix(got, want) {
		t.Errorf("an edit with two actions of one kind prints\n%s\nwant it to end\n%s", got, want)
	}

	// What the provider or the engine says is printed as it is.
	refused := codeResult{Answer: codeAnswer{State: "unavailable", Provider: "gopls", Reason: "gopls: adding new parameters is currently unsupported"}}
	if got, want := move.declined(refused), "unavailable: gopls: adding new parameters is currently unsupported; nothing changed\n"; got != want {
		t.Errorf("a refusal prints %q, want %q", got, want)
	}
}
