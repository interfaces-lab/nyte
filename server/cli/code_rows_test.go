package cli

import (
	"encoding/json/v2"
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
		if got := tc.edit.declined(tc.result, ""); got != tc.want {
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
		Answer: codeAnswer{State: "unavailable", Provider: "gopls", Reason: "gopls offers 3 actions that match at a.go:1:1; name one by kind, and by title where several have the kind"},
	}
	want := "refactor.extract.variable: Extract variable\nrefactor.extract.variable-all: Extract 2 occurrences of x\nrefactor.move: Move it (disabled: it stays); needs --input to=<FILE>; takes --input depth=<VALUE> (how deep)\nunavailable: gopls offers 3 actions that match at a.go:1:1; --kind <KIND> takes one of the rows above; nothing changed\n"
	if got := act.declined(several, ""); got != want {
		t.Errorf("an edit with several actions to take prints\n%s\nwant\n%s", got, want)
	}
	several.Actions[1].Kind = "refactor.extract.variable"
	if got, want := act.declined(several, ""), "; --kind <KIND> takes one of the rows above, with --title <TITLE> where several have the kind; nothing changed\n"; !strings.HasSuffix(got, want) {
		t.Errorf("an edit with two actions of one kind prints\n%s\nwant it to end\n%s", got, want)
	}

	// What the provider or the engine says is printed as it is.
	refused := codeResult{Answer: codeAnswer{State: "unavailable", Provider: "gopls", Reason: "gopls: adding new parameters is currently unsupported"}}
	if got, want := move.declined(refused, ""), "unavailable: gopls: adding new parameters is currently unsupported; nothing changed\n"; got != want {
		t.Errorf("a refusal prints %q, want %q", got, want)
	}
}

func TestSeveralFixesAreToldApartByTitleAndAnOptionOfAnotherNameIsNamed(t *testing.T) {
	t.Parallel()

	e := &env{}
	fix, implement := &codeEdit{cmd: e.fixCommand()}, &codeEdit{cmd: e.implementCommand()}

	// Fixes have one kind, so a title takes one. What each fixes is said
	// only where they are for different findings.
	several := codeResult{
		Actions: []codeRow{
			{Kind: "quickfix", Title: "Convert single rune to string", Fixes: "conversion from int to string yields a string of one rune"},
			{Kind: "quickfix", Title: "Format number as decimal", Fixes: "conversion from int to string yields a string of one rune"},
		},
		Answer: codeAnswer{State: "unavailable", Provider: "gopls", Reason: "gopls offers 2 actions that match at a.go:31:9 for stringintconv; name one by kind, and by title where several have the kind"},
	}
	want := "quickfix: Convert single rune to string\nquickfix: Format number as decimal\nunavailable: gopls offers 2 actions that match at a.go:31:9 for stringintconv; --title <TITLE> takes one of the rows above; nothing changed\n"
	if got := fix.declined(several, ""); got != want {
		t.Errorf("two fixes for one finding print\n%s\nwant\n%s", got, want)
	}
	several.Actions[0].Fixes = "unneeded: len(xs)\nand more"
	want = "quickfix: Convert single rune to string; fixes: unneeded: len(xs)\nquickfix: Format number as decimal; fixes: conversion from int to string yields a string of one rune\n"
	if got := fix.declined(several, "; .nyte/code.json declares how gopls starts, not used: the folder is not trusted"); !strings.HasPrefix(got, want) || !strings.HasSuffix(got, "; nothing changed; .nyte/code.json declares how gopls starts, not used: the folder is not trusted\n") {
		t.Errorf("two fixes for two findings in a folder whose declaration was not used print\n%s\nwant rows that start\n%s", got, want)
	}

	asked := codeResult{
		Inputs: []codeInput{
			{Name: "interface", Kind: "lazyEnum", Required: true, Error: "not given"},
			{Name: "type_arguments", Description: "a type for each type parameter", Required: true, Error: "not given"},
		},
		Answer: codeAnswer{State: "unavailable", Provider: "gopls"},
	}
	want = "unavailable: gopls needs --interface <INTERFACE>; gopls needs --type-argument <TYPE> (a type for each type parameter); nothing changed\n"
	if got := implement.declined(asked, ""); got != want {
		t.Errorf("an implement that lacks its interface and its type arguments prints\n%s\nwant\n%s", got, want)
	}
}

func TestDependenciesAreRowsAtThePlaceEachIsToBeChangedOrIsReached(t *testing.T) {
	t.Parallel()

	s := codeScope{folder: "/repo", cwd: "/repo/cmd"}
	r := codeResult{
		raw: []byte(`{"manifest":"go.mod","upgrades":[{"path":"go.mod","line":6,"column":2,"text":"golang.org/x/sync v0.1.0","module":"golang.org/x/sync","version":"v0.1.0","latest":"v0.25.0"}],"vulnerabilities":[
			{"id":"GO-2021-0113","aliases":["CVE-2021-38561"],"summary":"Out-of-bounds read","module":"golang.org/x/text","version":"v0.3.0","fixed":"v0.3.7","reach":"called","calls":"golang.org/x/text/language.ParseAcceptLanguage","at":{"path":"cmd/main.go","line":11,"column":46,"text":"tags := language.ParseAcceptLanguage(a)"}},
			{"id":"GO-2022-1059","summary":"Denial of service","module":"golang.org/x/text","version":"v0.3.0","fixed":"v0.3.8","reach":"imported"},
			{"id":"GO-2023-0001","summary":"No fix yet","module":"example.com/old","version":"v1.0.0","reach":"required"}]}`),
		Answer: codeAnswer{State: "partial", Unchecked: []codeUnchecked{{What: "upgrades", Why: "gopls said nothing of some"}}},
	}
	q, err := s.dependencies(&r, true, true)
	if err != nil {
		t.Fatal(err)
	}
	want := `../go.mod:6:2 upgrade golang.org/x/sync v0.1.0 to v0.25.0
main.go:11:46 vulnerability GO-2021-0113 golang.org/x/text v0.3.0, fixed in v0.3.7, reaches golang.org/x/text/language.ParseAcceptLanguage: Out-of-bounds read
../go.mod vulnerability GO-2022-1059 golang.org/x/text v0.3.0, fixed in v0.3.8, imported and not called: Denial of service
../go.mod vulnerability GO-2023-0001 example.com/old v1.0.0, no version fixes it, required and not imported: No fix yet
partial: 1 upgrade, 3 vulnerabilities in ../go.mod; not checked: upgrades (gopls said nothing of some)
`
	if got := q.text(r, rowLimit); got != want {
		t.Errorf("dependencies print\n%s\nwant\n%s", got, want)
	}

	// Only the kind asked for is counted, and one row is not counted in the plural.
	r = codeResult{raw: []byte(`{"manifest":"go.mod","upgrades":[],"vulnerabilities":[{"id":"GO-1","summary":"Weak","module":"m","version":"v1","reach":"required"}]}`), Answer: codeAnswer{State: "complete"}}
	if q, err = s.dependencies(&r, false, true); err != nil {
		t.Fatal(err)
	}
	if got, want := q.text(r, rowLimit), "../go.mod vulnerability GO-1 m v1, no version fixes it, required and not imported: Weak\ncomplete: 1 vulnerability in ../go.mod\n"; got != want {
		t.Errorf("the vulnerabilities alone print\n%s\nwant\n%s", got, want)
	}
}

func TestAFindingIsNamedByItsCheckerWhereItHasNoSource(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		row  codeRow
		want string
	}{
		{codeRow{Source: "ts", Code: "2554", Checkers: []string{"typescript"}}, "ts(2554)"},
		{codeRow{Source: "oxlint", Code: "no-unused-vars", Checkers: []string{"oxlint"}}, "oxlint(no-unused-vars)"},
		{codeRow{Source: "printf", Code: "printf", Checkers: []string{"gopls"}}, "printf"},
		{codeRow{Checkers: []string{"gate"}}, "gate"},
		{codeRow{Code: "E1", Checkers: []string{"gate", "notes"}}, "gate+notes(E1)"},
		{codeRow{Code: "E1"}, "E1"},
		{codeRow{}, ""},
	} {
		if got := checkerName(tc.row); got != tc.want {
			t.Errorf("checkerName(%+v) = %q, want %q", tc.row, got, tc.want)
		}
	}
}

func TestAStopAtAFrameWithNoLineIsPrintedWithoutOne(t *testing.T) {
	t.Parallel()

	var got debugResult
	if err := json.Unmarshal([]byte(`{"session": {"id": "abcdef", "status": "stopped", "folder": "/shop", "stop": {"reason": "pause", "path": "cart.js", "function": "total", "frames": [{"function": "total", "path": "cart.js"}, {"index": 1, "function": "main", "path": "cart.js", "line": 9}]}}, "answer": {"state": "complete"}}`), &got); err != nil {
		t.Fatal(err)
	}
	want := "at cart.js (no line) in total\nfrom cart.js:9 in main\ncomplete: stopped at cart.js (no line) on pause; kept as abcdef\n"
	if printed := got.text("/shop", debugAsked{prints: "stop", limit: 100}); printed != want {
		t.Errorf("the stop is printed as\n%s\nwant\n%s", printed, want)
	}
}
