package code_test

import (
	"fmt"
	"maps"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/internal/lsptest"
	"github.com/interfaces-lab/nyte/server/internal/nytetest"
	"github.com/interfaces-lab/nyte/server/modules/code"
)

type params = nytetest.Params

// The language server of these tests is lsptest's, which the test binary
// serves as when it is started as one.
func TestMain(m *testing.M) {
	if lsptest.Served() {
		return
	}
	os.Exit(m.Run())
}

type (
	referenced struct {
		References []code.Reference `json:"references"`
		Answer     code.Answer      `json:"answer"`
	}
	defined struct {
		Definitions []code.Location `json:"definitions"`
		Answer      code.Answer     `json:"answer"`
	}
	listed struct {
		Symbols []code.Symbol `json:"symbols"`
		Answer  code.Answer   `json:"answer"`
	}
	served struct {
		Providers []code.Provider `json:"providers"`
		Answer    code.Answer     `json:"answer"`
	}
)

func tree(t *testing.T, files map[string]string) string {
	t.Helper()
	dir, err := filepath.EvalSymlinks(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	for name, text := range files {
		file := filepath.Join(dir, name)
		if err := os.MkdirAll(filepath.Dir(file), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(file, []byte(text), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	return dir
}

// packages is two packages under one root: lib declares host and a class,
// and exports host again from its index; app uses both, and declares a host
// of its own in another file.
var packages = map[string]string{
	"package.json":     "{}\n",
	"lib/package.json": "{}\n",
	"lib/host.ts":      "def host\nclass Box\n  def open\n  def shut\nuse host\n",
	"lib/index.ts":     "import host.ts\nalias host\n",
	"app/package.json": "{}\n",
	"app/main.ts":      "import ../lib/index.ts\nimport ../lib/host.ts\n  use host\nuse Box.open\n",
	"app/other.ts":     "def host\nuse host\n",
	"app/notes.ts":     "the host is only written about here\n",
	"docs/host.md":     "host\n",
}

func same(a, b code.Answer) bool {
	return a.State == b.State && a.Provider == b.Provider && a.Checked == b.Checked && a.Reason == b.Reason && slices.EqualFunc(a.Unchecked, b.Unchecked, code.Unchecked.Same)
}

func offers(p code.Provider, operations ...string) bool {
	return !slices.ContainsFunc(operations, func(op string) bool { return !slices.Contains(p.Offers, op) || slices.Contains(p.Lacks, op) })
}

func rows(references []code.Reference) []string {
	lines := make([]string, len(references))
	for i, r := range references {
		lines[i] = fmt.Sprintf("%s:%d:%d %s", r.Path, r.Line, r.Column, r.Text)
		if r.Declaration {
			lines[i] += " (declaration)"
		}
	}
	return lines
}

func TestReferencesListEveryUseInEveryPackageThatHasTheName(t *testing.T) {
	t.Parallel()
	dir := tree(t, packages)
	lsptest.Install(t, dir, "typescript-language-server")
	owner := nytetest.Trusting(t)

	want := []string{
		"app/main.ts:3:7 use host",
		"lib/host.ts:1:5 def host (declaration)",
		"lib/host.ts:5:5 use host",
		"lib/index.ts:2:7 alias host",
	}
	first := owner.Call("code.references", params{"folder": dir, "symbol": "lib/host.ts:host"})
	got := first.Decode[referenced]("")
	if !slices.Equal(rows(got.References), want) {
		t.Errorf("the references to lib/host.ts:host are\n%s\nwant\n%s", strings.Join(rows(got.References), "\n"), strings.Join(want, "\n"))
	}
	checked := "5 files mention host; asked about 3 mentions it did not list"
	if got.Answer.State != code.Complete || got.Answer.Provider != "typescript" || got.Answer.Checked != checked || got.Answer.Unchecked != nil {
		t.Errorf("the answer ends %+v, want it complete with\n%s", got.Answer, checked)
	}

	again := owner.Call("code.references", params{"folder": dir, "symbol": "lib/host.ts:host"})
	if a, b := string(first.JSON().Raw("")), string(again.JSON().Raw("")); a != b {
		t.Errorf("the same call answered\n%s\nand then\n%s", a, b)
	}

	// The use is the same symbol, addressed by where it is written.
	at := owner.Call("code.references", params{"folder": dir, "path": "app/main.ts", "line": 3, "column": 9}).Decode[referenced]("")
	if !slices.Equal(rows(at.References), want) {
		t.Errorf("the references to the name at app/main.ts:3:9 are\n%s\nwant\n%s", strings.Join(rows(at.References), "\n"), strings.Join(want, "\n"))
	}

	// The server alone, asked as an editor asks it with one file open, knows
	// only that file's package.
	alone := owner.Call("language.request", params{
		"folder": dir, "path": "lib/host.ts", "method": "textDocument/references",
		"params": params{"textDocument": params{"uri": "file://" + dir + "/lib/host.ts"}, "position": params{"line": 0, "character": 4}, "context": params{"includeDeclaration": true}},
	}).Decode[[]struct{}]("result")
	if len(alone) != 3 {
		t.Errorf("language.request found %d references with one file shown, want the 3 in lib", len(alone))
	}

	method := owner.Call("code.references", params{"folder": dir, "symbol": "Box.open"}).Decode[referenced]("")
	if want := []string{"app/main.ts:4:9 use Box.open", "lib/host.ts:3:7 def open (declaration)"}; !slices.Equal(rows(method.References), want) || method.Answer.State != code.Complete {
		t.Errorf("the references to Box.open are %q, %+v, want %q, complete", rows(method.References), method.Answer, want)
	}
}

func TestAUseTheServerLeftOutIsFoundByAskingWhereTheNameLeads(t *testing.T) {
	t.Parallel()
	dir := tree(t, packages)
	lsptest.Install(t, dir, "typescript-language-server", "NYTE_TEST_VIEWS=1")
	owner := nytetest.Trusting(t)

	got := owner.Call("code.references", params{"folder": dir, "symbol": "lib/host.ts:host"}).Decode[referenced]("")
	want := []string{
		"app/main.ts:3:7 use host",
		"lib/host.ts:1:5 def host (declaration)",
		"lib/host.ts:5:5 use host",
		"lib/index.ts:2:7 alias host",
	}
	if !slices.Equal(rows(got.References), want) {
		t.Errorf("the references are\n%s\nwant\n%s", strings.Join(rows(got.References), "\n"), strings.Join(want, "\n"))
	}
	if got.Answer.State != code.Complete || got.Answer.Checked != "5 files mention host; asked about 5 mentions it did not list" {
		t.Errorf("the answer ends %+v, want it complete, with the use in app added by asking", got.Answer)
	}
}

func TestANameThatBeginsWithADollarIsFoundFromJustBeforeIt(t *testing.T) {
	t.Parallel()
	dir := tree(t, map[string]string{"package.json": "{}\n", "lib.ts": "def $host\n", "app.ts": "import ./lib.ts\nuse $host\n"})
	lsptest.Install(t, dir, "typescript-language-server")

	got := nytetest.Trusting(t).Call("code.references", params{"folder": dir, "path": "lib.ts", "line": 1, "column": 5}).Decode[referenced]("")
	if want := []string{"app.ts:2:5 use $host", "lib.ts:1:5 def $host (declaration)"}; !slices.Equal(rows(got.References), want) || !same(got.Answer, code.Answer{State: code.Complete, Provider: "typescript", Checked: "2 files mention $host"}) {
		t.Errorf("the references are %q, %+v, want %q, complete", rows(got.References), got.Answer, want)
	}
}

func TestANameInMoreFilesThanACallTakesUpIsPartial(t *testing.T) {
	t.Parallel()
	many := maps.Clone(packages)
	for i := range 1000 {
		many[fmt.Sprintf("more/%04d.ts", i)] = "the host\n"
	}
	// The files are taken up in path order, and this use is past the last.
	many["past/package.json"], many["past/use.ts"] = "{}\n", "import ../lib/host.ts\nuse host\n"
	dir := tree(t, many)
	lsptest.Install(t, dir, "typescript-language-server")

	got := nytetest.Trusting(t).Call("code.references", params{"folder": dir, "symbol": "lib/host.ts:host"}).Decode[referenced]("")
	what, why := "more/0995.ts and 5 more", "over the 1000 files a call takes up with typescript"
	if gaps := got.Answer.Unchecked; len(got.References) != 4 || got.Answer.State != code.Partial || len(gaps) != 1 || gaps[0].What != what || gaps[0].Why != why || len(gaps[0].Files) != 6 {
		t.Errorf("the answer has %d references and ends %+v, want the 4 in the first 1000 files, partial without %s (%s)", len(got.References), got.Answer, what, why)
	}
}

func TestTheFilesShownForReferencesStayShownAndFollowTheDisk(t *testing.T) {
	t.Parallel()
	dir := tree(t, packages)
	log := filepath.Join(t.TempDir(), "opened")
	lsptest.Install(t, dir, "typescript-language-server", "NYTE_TEST_REGISTERS=workspace/didChangeWatchedFiles", "NYTE_TEST_OPENED="+log)
	owner := nytetest.Trusting(t)
	opened := func() string {
		t.Helper()
		said, err := os.ReadFile(log)
		if err != nil {
			t.Fatal(err)
		}
		return string(said)
	}
	at := params{"folder": dir, "path": "lib/host.ts", "line": 1, "column": 5}

	first := owner.Call("code.references", at).Decode[referenced]("")
	shown := opened()
	if again := owner.Call("code.references", at).Decode[referenced](""); !slices.Equal(rows(again.References), rows(first.References)) || opened() != shown {
		t.Errorf("asked again, the server was shown\n%swant only what it was shown at first,\n%s", opened(), shown)
	}

	// A file that stays shown is the server's to answer from, so a change to
	// it on disk is shown too, though the file no longer has the name.
	if err := os.WriteFile(filepath.Join(dir, "app", "main.ts"), []byte("nothing is used here\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	changed := owner.Call("code.references", at).Decode[referenced]("")
	if want := []string{"lib/host.ts:1:5 def host (declaration)", "lib/host.ts:5:5 use host", "lib/index.ts:2:7 alias host"}; !slices.Equal(rows(changed.References), want) {
		t.Errorf("after app/main.ts changed on disk the references are %q, want %q", rows(changed.References), want)
	}
}

func TestANameIsOneSymbolOrAnErrorThatListsThem(t *testing.T) {
	t.Parallel()
	for _, style := range []string{"nested", "flat"} {
		t.Run(style, func(t *testing.T) {
			t.Parallel()
			dir := tree(t, packages)
			var env []string
			if style == "flat" {
				env = []string{"NYTE_TEST_FLAT=1"}
			}
			lsptest.Install(t, dir, "typescript-language-server", env...)
			owner := nytetest.Trusting(t)

			several := owner.Call("code.definition", params{"folder": dir, "symbol": "host"}).AssertCode(api.CodeBadRequest).Err()
			if want := "host names 2 symbols; address one by its name path as listed (with its file before it, path:Name, where two files declare one), or by path, line and column:\napp/other.ts:1:5 function host\nlib/host.ts:1:5 function host"; several == nil || several.Message != want {
				t.Errorf("a name two files declare is refused with %+v, want\n%s", several, want)
			}

			short := owner.Call("code.definition", params{"folder": dir, "symbol": "lib/host.ts:open"}).Decode[defined]("")
			if want := (code.Location{Path: "lib/host.ts", Line: 3, Column: 7, Text: "def open"}); len(short.Definitions) != 1 || short.Definitions[0] != want || short.Answer.State != code.Complete {
				t.Errorf("lib/host.ts:open is defined at %+v, %+v, want %+v, complete", short.Definitions, short.Answer, want)
			}

			none := owner.Call("code.definition", params{"folder": dir, "symbol": "lib/host.ts:Other.open"}).AssertCode(api.CodeNotFound).Err()
			if want := "no symbol is named Other.open in lib/host.ts. Named open inside something else:\nlib/host.ts:3:7 method Box.open"; none == nil || none.Message != want {
				t.Errorf("a method addressed under another class is refused with %+v, want\n%s", none, want)
			}
			owner.Call("code.definition", params{"folder": dir, "symbol": "nowhere"}).AssertCode(api.CodeNotFound)
			owner.Call("code.definition", params{"folder": dir, "symbol": "lib/host.ts:host", "path": "lib/host.ts", "line": 1, "column": 5}).AssertCode(api.CodeBadRequest)
			owner.Call("code.definition", params{"folder": dir, "path": "lib/host.ts", "line": 3, "column": 1}).AssertCode(api.CodeBadRequest)

			// An export of the same name is not a second symbol: its definition
			// leads to the first.
			for _, symbol := range []string{"lib/host.ts:host", "lib/index.ts:host", "Box.open"} {
				found := owner.Call("code.definition", params{"folder": dir, "symbol": symbol}).Decode[defined]("")
				want := code.Location{Path: "lib/host.ts", Line: 1, Column: 5, Text: "def host"}
				if symbol == "Box.open" {
					want = code.Location{Path: "lib/host.ts", Line: 3, Column: 7, Text: "def open"}
				}
				if len(found.Definitions) != 1 || found.Definitions[0] != want || found.Answer.State != code.Complete {
					t.Errorf("%s is defined at %+v, %+v, want %+v, complete", symbol, found.Definitions, found.Answer, want)
				}
			}

			outline := owner.Call("code.symbols", params{"folder": dir, "path": "lib/host.ts"}).Decode[listed]("")
			want := []code.Symbol{
				{Path: "lib/host.ts", Line: 1, Column: 5, Text: "def host", Name: "host", Kind: "function", EndLine: 1, EndColumn: 9},
				{Path: "lib/host.ts", Line: 2, Column: 7, Text: "class Box", Name: "Box", Kind: "class", EndLine: 4, EndColumn: 11},
				{Path: "lib/host.ts", Line: 3, Column: 7, Text: "def open", Name: "open", Kind: "method", Container: "Box", EndLine: 3, EndColumn: 11},
				{Path: "lib/host.ts", Line: 4, Column: 7, Text: "def shut", Name: "shut", Kind: "method", Container: "Box", EndLine: 4, EndColumn: 11},
			}
			if !slices.Equal(outline.Symbols, want) || !same(outline.Answer, code.Answer{State: code.Complete, Provider: "typescript"}) {
				t.Errorf("the outline of lib/host.ts is\n%+v\n%+v\nwant\n%+v", outline.Symbols, outline.Answer, want)
			}

			search := owner.Call("code.symbols", params{"folder": dir, "query": "box.O"}).Decode[listed]("")
			if !slices.Equal(search.Symbols, want[2:3]) || !same(search.Answer, code.Answer{State: code.Complete, Checked: "2 files read"}) {
				t.Errorf("the symbols with box.O in their name are %+v, %+v, want Box.open alone", search.Symbols, search.Answer)
			}
			owner.Call("code.symbols", params{"folder": dir}).AssertCode(api.CodeBadRequest)
		})
	}
}

func TestUnsavedTextCounts(t *testing.T) {
	t.Parallel()
	dir := tree(t, packages)
	lsptest.Install(t, dir, "typescript-language-server")
	owner := nytetest.Trusting(t)

	opened := owner.Watch("documents.open", params{"folder": dir, "path": "app/notes.ts"})
	owner.Call("documents.change", params{
		"folder": dir, "path": "app/notes.ts", "version": opened.Next().Decode[int]("version"),
		"changes": []params{{"text": "import ../lib/host.ts\nuse shut\n  use Box.shut\n"}},
	}).AssertOK()

	got := owner.Call("code.references", params{"folder": dir, "symbol": "Box.shut"}).Decode[referenced]("")
	if want := []string{"app/notes.ts:3:11 use Box.shut", "lib/host.ts:4:7 def shut (declaration)"}; !slices.Equal(rows(got.References), want) || got.Answer.State != code.Complete {
		t.Errorf("with a use in unsaved text, the references to Box.shut are %q, %+v, want %q, complete", rows(got.References), got.Answer, want)
	}
}

func TestAnAnswerSaysWhatItCouldNotCheck(t *testing.T) {
	t.Parallel()
	dir := tree(t, map[string]string{
		"one/pyproject.toml": "",
		"one/thing.py":       "def thing\n",
		"two/pyproject.toml": "",
		"two/uses.py":        "import ../one/thing.py\nuse thing\n",
		"two/more.py":        "thing\n",
		"lib/package.json":   "{}\n",
		"lib/host.ts":        "def host\nuse host\n",
		"notes.nope":         "host\n",
	})
	lsptest.Install(t, dir, "basedpyright-langserver")
	lsptest.Install(t, dir, "typescript-language-server", "NYTE_TEST_LACKS=referencesProvider")
	owner := nytetest.Trusting(t)

	// Python's server runs for a package, so it can't be shown another one.
	got := owner.Call("code.references", params{"folder": dir, "symbol": "one/thing.py:thing"}).Decode[referenced]("")
	if want := []string{"one/thing.py:1:5 def thing (declaration)"}; !slices.Equal(rows(got.References), want) {
		t.Errorf("the references are %q, want %q", rows(got.References), want)
	}
	unchecked := []code.Unchecked{{What: "2 files in two", Why: "outside one, the root of pyright", Files: []string{"two/more.py", "two/uses.py"}}}
	if got.Answer.State != code.Partial || got.Answer.Checked != "1 file mentions thing" || !slices.EqualFunc(got.Answer.Unchecked, unchecked, code.Unchecked.Same) {
		t.Errorf("the answer ends %+v, want it partial, without\n%+v", got.Answer, unchecked)
	}

	lacking := owner.Call("code.references", params{"folder": dir, "symbol": "lib/host.ts:host"}).Decode[referenced]("")
	if want := (code.Answer{State: code.Unavailable, Provider: "typescript", Reason: "typescript has no referencesProvider"}); len(lacking.References) > 0 || !same(lacking.Answer, want) {
		t.Errorf("references from a server without them answer %+v, want %+v", lacking, want)
	}
	if offered := owner.Call("code.definition", params{"folder": dir, "symbol": "lib/host.ts:host"}).Decode[defined](""); len(offered.Definitions) != 1 || offered.Answer.State != code.Complete {
		t.Errorf("the same server's definition answers %+v, want one place, complete", offered)
	}

	unserved := owner.Call("code.symbols", params{"folder": dir, "path": "notes.nope"}).Decode[listed]("")
	if unserved.Answer.State != code.Unavailable || unserved.Answer.Provider != "" || unserved.Answer.Reason != "no language server serves notes.nope" {
		t.Errorf("the outline of a file no server serves answers %+v, want unavailable", unserved.Answer)
	}

	status := owner.Call("code.status", params{"folder": dir}).Decode[served]("")
	want := []code.Provider{
		{Name: "pyright", State: "ready", Root: filepath.Join(dir, "one"), Files: 3, Offers: []string{"definition", "references", "symbols"}},
		{Name: "typescript", State: "ready", Root: filepath.Join(dir, "lib"), Files: 1, Offers: []string{"definition", "symbols"}, Lacks: []string{"references"}},
	}
	// Later operations join the lists; these are the ones this test is about.
	if !slices.EqualFunc(status.Providers, want, func(a, b code.Provider) bool {
		return a.Name == b.Name && a.State == b.State && a.Root == b.Root && a.Files == b.Files && offers(a, b.Offers...) && slices.Contains(a.Lacks, "references") == slices.Contains(b.Lacks, "references")
	}) || status.Answer.State != code.Complete {
		t.Errorf("the folder's providers are\n%+v\n%+v\nwant\n%+v", status.Providers, status.Answer, want)
	}
	one := owner.Call("code.status", params{"folder": dir, "path": "lib/host.ts"}).Decode[served]("")
	if len(one.Providers) != 1 || one.Providers[0].Name != "typescript" || !slices.Contains(one.Providers[0].Lacks, "references") {
		t.Errorf("the provider of lib/host.ts is %+v, want typescript without references", one.Providers)
	}
}

// workspace is a root whose server loads it when it starts: lib declares
// host, and app uses it from a file the server loads, from one it loads once
// asked about it, and from one it loads only when shown it.
var workspace = map[string]string{
	"go.mod":              "module example.com/fake\n",
	"lib/host.go":         "def host\nuse host\n",
	"app/main.go":         "import ../lib/host.go\nuse host\n",
	"app/main_foreign.go": "import ../lib/host.go\nuse host\n",
	"app/main_late.go":    "import ../lib/host.go\nuse host\n",
	"app/other.go":        "def host\nuse host\n",
	"app/notes.go":        "the host is only written about here\n",
}

func TestAServerThatLoadsItsRootIsShownOnlyTheFilesItRefuses(t *testing.T) {
	t.Parallel()
	dir := tree(t, workspace)
	log := filepath.Join(t.TempDir(), "opened")
	lsptest.Install(t, dir, "gopls", "NYTE_TEST_LOADS=1", "NYTE_TEST_OPENED="+log)
	owner := nytetest.Trusting(t)
	opened := func() string {
		t.Helper()
		said, err := os.ReadFile(log)
		if err != nil && !os.IsNotExist(err) {
			t.Fatal(err)
		}
		return string(said)
	}

	several := owner.Call("code.definition", params{"folder": dir, "symbol": "host"}).AssertCode(api.CodeBadRequest).Err()
	if want := "host names 2 symbols; address one by its name path as listed (with its file before it, path:Name, where two files declare one), or by path, line and column:\napp/other.go:1:5 function host\nlib/host.go:1:5 function host"; several == nil || several.Message != want {
		t.Errorf("a name two files declare is refused with %+v, want\n%s", several, want)
	}
	if shown := opened(); shown != "" {
		t.Errorf("to find a name, the server was shown\n%swant it shown nothing", shown)
	}

	want := []string{
		"app/main.go:2:5 use host",
		"app/main_foreign.go:2:5 use host",
		"app/main_late.go:2:5 use host",
		"lib/host.go:1:5 def host (declaration)",
		"lib/host.go:2:5 use host",
	}
	first := owner.Call("code.references", params{"folder": dir, "symbol": "lib/host.go:host"})
	got := first.Decode[referenced]("")
	if !slices.Equal(rows(got.References), want) {
		t.Errorf("the references to lib/host.go:host are\n%s\nwant\n%s", strings.Join(rows(got.References), "\n"), strings.Join(want, "\n"))
	}
	if answer := (code.Answer{State: code.Complete, Provider: "gopls", Checked: "6 files mention host; gopls had loaded 2 it listed nothing in; asked about 2 mentions it did not list"}); !same(got.Answer, answer) {
		t.Errorf("the answer ends %+v, want %+v", got.Answer, answer)
	}
	if shown, only := opened(), filepath.Join(dir, "app", "main_foreign.go")+"\n"; shown != only {
		t.Errorf("the server was shown\n%swant only the file it refused,\n%s", shown, only)
	}
	again := owner.Call("code.references", params{"folder": dir, "symbol": "lib/host.go:host"})
	if a, b := string(first.JSON().Raw("")), string(again.JSON().Raw("")); a != b {
		t.Errorf("the same call answered\n%s\nand then\n%s", a, b)
	}

	// A file an editor has open is shown to the server. One its views have
	// leaves them as they were, and the answer too.
	document := owner.Watch("documents.open", params{"folder": dir, "path": "app/notes.go"})
	version := document.Next().Decode[int]("version")
	held := owner.Call("code.references", params{"folder": dir, "symbol": "lib/host.go:host"})
	if a, b := string(first.JSON().Raw("")), string(held.JSON().Raw("")); a != b {
		t.Errorf("with a document open the call answered\n%s\nwant what it answered with none,\n%s", b, a)
	}
	// Unsaved text counts, and the server still answers from the one load.
	owner.Call("documents.change", params{
		"folder": dir, "path": "app/notes.go", "version": version,
		"changes": []params{{"text": "import ../lib/host.go\nuse host\n"}},
	}).AssertOK()
	edited := owner.Call("code.references", params{"folder": dir, "symbol": "lib/host.go:host"}).Decode[referenced]("")
	want = slices.Insert(want, 3, "app/notes.go:2:5 use host")
	if !slices.Equal(rows(edited.References), want) {
		t.Errorf("with a use in unsaved text, the references are\n%s\nwant\n%s", strings.Join(rows(edited.References), "\n"), strings.Join(want, "\n"))
	}
	if answer := (code.Answer{State: code.Complete, Provider: "gopls", Checked: "6 files mention host; gopls had loaded 1 it listed nothing in; asked about 2 mentions it did not list"}); !same(edited.Answer, answer) {
		t.Errorf("the answer ends %+v, want %+v", edited.Answer, answer)
	}

	// A file of the other build, open in an editor, has the server take a
	// second view. What it says of one file then says nothing of another,
	// so each mention it did not list is asked about.
	owner.Watch("documents.open", params{"folder": dir, "path": "app/main_foreign.go"}).Next()
	apart := owner.Call("code.references", params{"folder": dir, "symbol": "lib/host.go:host"}).Decode[referenced]("")
	if !slices.Equal(rows(apart.References), want) {
		t.Errorf("with a file of the other build open, the references are\n%s\nwant\n%s", strings.Join(rows(apart.References), "\n"), strings.Join(want, "\n"))
	}
	if answer := (code.Answer{State: code.Complete, Provider: "gopls", Checked: "6 files mention host; asked about 4 mentions it did not list"}); !same(apart.Answer, answer) {
		t.Errorf("the answer ends %+v, want %+v", apart.Answer, answer)
	}
}

func TestAnOperationAServerRegistersLaterIsOffered(t *testing.T) {
	t.Parallel()
	dir := tree(t, packages)
	lsptest.Install(t, dir, "typescript-language-server", "NYTE_TEST_LACKS=referencesProvider", "NYTE_TEST_REGISTERS=textDocument/references")
	owner := nytetest.Trusting(t)

	status := owner.Call("code.status", params{"folder": dir, "path": "lib/host.ts"}).Decode[served]("")
	if len(status.Providers) != 1 || !offers(status.Providers[0], "definition", "references", "symbols") {
		t.Errorf("the provider is %+v, want it to offer references, which it registered", status.Providers)
	}
	if got := owner.Call("code.references", params{"folder": dir, "symbol": "Box.open"}).Decode[referenced](""); len(got.References) != 2 || got.Answer.State != code.Complete {
		t.Errorf("the references to Box.open are %+v, want two, complete", got)
	}
}

// TestTypeScriptAnswersForEveryPackageOfAWorkspace runs the TypeScript server
// this repository installs, when it is installed.
func TestTypeScriptAnswersForEveryPackageOfAWorkspace(t *testing.T) {
	t.Parallel()
	tsc, err := filepath.Abs("../../../node_modules/.bin/tsc")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(tsc); err != nil {
		t.Skip("this checkout has no node_modules/.bin/tsc")
	}
	if _, err := exec.LookPath("node"); err != nil {
		t.Skip("this machine has no node")
	}
	config := `{"compilerOptions": {"strict": true, "module": "esnext", "moduleResolution": "bundler", "allowImportingTsExtensions": true, "noEmit": true}, "include": ["src/**/*.ts"]}` + "\n"
	dir := tree(t, map[string]string{
		"package.json":      "{\"private\": true}\n",
		"lib/package.json":  "{\"name\": \"lib\"}\n",
		"lib/tsconfig.json": config,
		"lib/src/host.ts":   "export function makeHost(): number {\n  return 1;\n}\n",
		"lib/src/index.ts":  "export { makeHost } from \"./host.ts\";\n",
		"app/package.json":  "{\"name\": \"app\"}\n",
		"app/tsconfig.json": config,
		"app/src/main.ts":   "import { makeHost } from \"../../lib/src/index.ts\";\n\nexport const made = makeHost();\n",
		// No project includes this file.
		"app/scripts/tool.ts": "import { makeHost } from \"../../lib/src/host.ts\";\n\nmakeHost();\n",
		"app/src/notes.ts":    "// makeHost is only written about here.\nexport const note = \"makeHost\";\n",
	})
	lsptest.Install(t, dir, "tsc")
	if err := os.WriteFile(filepath.Join(dir, "node_modules", ".bin", "tsc"), []byte("#!/bin/sh\nexec '"+tsc+"' \"$@\"\n"), 0o755); err != nil {
		t.Fatal(err)
	}
	owner := nytetest.Trusting(t)

	status := owner.Call("code.status", params{"folder": dir, "path": "lib/src/host.ts"}).Decode[served]("")
	typescriptReady(t, status)
	if status.Providers[0].Root != dir || !offers(status.Providers[0], "definition", "references", "symbols", "check", "rename") {
		t.Errorf("the provider of lib/src/host.ts is %+v, want it at the workspace's root, offering each operation", status.Providers[0])
	}

	got := owner.Call("code.references", params{"folder": dir, "symbol": "makeHost"}).Decode[referenced]("")
	want := []string{
		"app/scripts/tool.ts:1:10 import { makeHost } from \"../../lib/src/host.ts\";",
		"app/scripts/tool.ts:3:1 makeHost();",
		"app/src/main.ts:1:10 import { makeHost } from \"../../lib/src/index.ts\";",
		"app/src/main.ts:3:21 export const made = makeHost();",
		"lib/src/host.ts:1:17 export function makeHost(): number { (declaration)",
		"lib/src/index.ts:1:10 export { makeHost } from \"./host.ts\";",
	}
	if !slices.Equal(rows(got.References), want) || got.Answer.State != code.Complete || got.Answer.Provider != "typescript" {
		t.Errorf("the references to makeHost are\n%s\n%+v\nwant, complete,\n%s", strings.Join(rows(got.References), "\n"), got.Answer, strings.Join(want, "\n"))
	}
}

// It takes the language servers off PATH with t.Setenv, so it can't run beside the others.
func TestAFileWhoseServerIsNotInstalledIsUnavailableWithWhatToInstall(t *testing.T) {
	dir := tree(t, map[string]string{"thing.py": "def thing\n", "main.rs": "fn main() {}\n"})
	t.Setenv("PATH", t.TempDir())
	owner := nytetest.Trusting(t)

	for path, want := range map[string]code.Answer{
		"thing.py": {State: code.Unavailable, Provider: "pyright", Reason: "pyright is not installed: install basedpyright-langserver or pyright-langserver"},
		"main.rs":  {State: code.Unavailable, Provider: "rust-analyzer", Reason: "rust-analyzer is not installed: install rust-analyzer"},
	} {
		for _, method := range []string{"code.references", "code.definition"} {
			got := owner.Call(method, params{"folder": dir, "path": path, "line": 1, "column": 5}).Decode[struct {
				Answer code.Answer `json:"answer"`
			}]("")
			if !same(got.Answer, want) {
				t.Errorf("%s in %s answers %+v, want %+v", method, path, got.Answer, want)
			}
		}
	}
	status := owner.Call("code.status", params{"folder": dir, "path": "thing.py"}).Decode[served]("")
	if len(status.Providers) != 1 || status.Providers[0].State != "missing" || status.Providers[0].Message != "pyright is not installed: install basedpyright-langserver or pyright-langserver" {
		t.Errorf("the provider of thing.py is %+v, want pyright missing with what to install", status.Providers)
	}
}

func TestGoplsAnswersForEveryModuleOfAWorkspace(t *testing.T) {
	t.Parallel()
	if _, err := exec.LookPath("gopls"); err != nil {
		t.Skip("this machine has no gopls")
	}
	dir := tree(t, map[string]string{
		"go.work":          "go 1.24\n\nuse (\n\t./lib\n\t./app\n)\n",
		"lib/go.mod":       "module example.com/lib\n\ngo 1.24\n",
		"lib/lib.go":       "package lib\n\ntype Host struct{}\n\nfunc (h *Host) Serve() {}\n\nfunc Serve() { new(Host).Serve() }\n",
		"lib/lib_plan9.go": "package lib\n\nfunc onPlan9() { new(Host).Serve() }\n",
		"app/go.mod":       "module example.com/app\n\ngo 1.24\n\nrequire example.com/lib v0.0.0\n",
		"app/main.go":      "package main\n\nimport \"example.com/lib\"\n\nfunc main() {\n\tvar h lib.Host\n\th.Serve()\n\tlib.Serve()\n}\n",
		// The workspace loads neither a file for another system nor a module
		// go.work leaves out.
		"ext/go.mod":        "module example.com/ext\n\ngo 1.24\n\nrequire example.com/lib v0.0.0\n\nreplace example.com/lib => ../lib\n",
		"ext/ext.go":        "package ext\n\nimport \"example.com/lib\"\n\nfunc Run(h *lib.Host) { h.Serve() }\n",
		"app/notes/note.go": "package notes\n\n// Serve is only written about here.\n",
	})
	owner := nytetest.Trusting(t)

	first := owner.Call("code.references", params{"folder": dir, "symbol": "Host.Serve"})
	got := first.Decode[referenced]("")
	want := []string{
		"app/main.go:7:4 h.Serve()",
		"ext/ext.go:5:27 func Run(h *lib.Host) { h.Serve() }",
		"lib/lib.go:5:16 func (h *Host) Serve() {} (declaration)",
		"lib/lib.go:7:26 func Serve() { new(Host).Serve() }",
		"lib/lib_plan9.go:3:28 func onPlan9() { new(Host).Serve() }",
	}
	if !slices.Equal(rows(got.References), want) {
		t.Errorf("the references to Host.Serve are\n%s\nwant\n%s", strings.Join(rows(got.References), "\n"), strings.Join(want, "\n"))
	}
	if answer := (code.Answer{State: code.Complete, Provider: "gopls", Checked: "5 files mention Serve; gopls had loaded 1 it listed nothing in; asked about 2 mentions it did not list"}); !same(got.Answer, answer) {
		t.Errorf("the answer ends %+v, want %+v", got.Answer, answer)
	}
	again := owner.Call("code.references", params{"folder": dir, "symbol": "lib/lib.go:Host.Serve"})
	if a, b := string(first.JSON().Raw("")), string(again.JSON().Raw("")); a != b {
		t.Errorf("the name alone answered\n%s\nand with its file\n%s", a, b)
	}

	// What gopls refuses is answered as it said it.
	builtin := owner.Call("code.references", params{"folder": dir, "path": "lib/lib.go", "line": 7, "column": 16}).Decode[referenced]("")
	if want := (code.Answer{State: code.Unavailable, Provider: "gopls", Reason: `gopls: references to builtin "new" are not supported`}); !same(builtin.Answer, want) || len(builtin.References) != 0 {
		t.Errorf("the references to new, which Go declares, answer %+v, want %+v", builtin, want)
	}

	status := owner.Call("code.status", params{"folder": dir, "path": "app/main.go"}).Decode[served]("")
	if len(status.Providers) != 1 || status.Providers[0].Root != dir || !offers(status.Providers[0], "definition", "references", "symbols", "check", "rename") {
		t.Errorf("the provider of app/main.go is %+v, want gopls for the whole workspace, offering each operation", status.Providers)
	}

	// A file written to disk is read from there by the next call.
	if err := os.WriteFile(filepath.Join(dir, "app", "more.go"), []byte("package main\n\nimport \"example.com/lib\"\n\nfunc more(h *lib.Host) { h.Serve() }\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	written := owner.Call("code.references", params{"folder": dir, "symbol": "Host.Serve"}).Decode[referenced]("")
	want = slices.Insert(want, 1, "app/more.go:5:28 func more(h *lib.Host) { h.Serve() }")
	if answer := (code.Answer{State: code.Complete, Provider: "gopls", Checked: "6 files mention Serve; gopls had loaded 1 it listed nothing in; asked about 2 mentions it did not list"}); !slices.Equal(rows(written.References), want) || !same(written.Answer, answer) {
		t.Errorf("with a use in a file just written, the references are\n%s\n%+v\nwant, complete,\n%s", strings.Join(rows(written.References), "\n"), written.Answer, strings.Join(want, "\n"))
	}

	// A use in text an editor has not saved counts, and so does the rest.
	document := owner.Watch("documents.open", params{"folder": dir, "path": "app/notes/note.go"})
	owner.Call("documents.change", params{
		"folder": dir, "path": "app/notes/note.go", "version": document.Next().Decode[int]("version"),
		"changes": []params{{"text": "package notes\n\nimport \"example.com/lib\"\n\nvar _ = (*lib.Host).Serve\n"}},
	}).AssertOK()
	edited := owner.Call("code.references", params{"folder": dir, "symbol": "Host.Serve"}).Decode[referenced]("")
	want = slices.Insert(want, 2, "app/notes/note.go:5:21 var _ = (*lib.Host).Serve")
	if !slices.Equal(rows(edited.References), want) || edited.Answer.State != code.Complete {
		t.Errorf("with a use in unsaved text, the references are\n%s\n%+v\nwant, complete,\n%s", strings.Join(rows(edited.References), "\n"), edited.Answer, strings.Join(want, "\n"))
	}
}

func TestAFileThatIsNotThereIsNotFoundWhereverAPathIsAsked(t *testing.T) {
	t.Parallel()
	dir := tree(t, packages)
	lsptest.Install(t, dir, "typescript-language-server")
	owner := nytetest.Trusting(t)

	// A server asked about a file that is not there answers as it does for an
	// empty one, which would read as a complete answer with no rows.
	for method, asked := range map[string]params{
		"code.status":     {"folder": dir, "path": "lib/gone.ts"},
		"code.symbols":    {"folder": dir, "path": "lib/gone.ts"},
		"code.definition": {"folder": dir, "path": "lib/gone.ts", "line": 1, "column": 1},
		"code.references": {"folder": dir, "path": "lib/gone.ts", "line": 1, "column": 1},
		"code.actions":    {"folder": dir, "path": "lib/gone.ts", "line": 1, "column": 1},
	} {
		if refused := owner.Call(method, asked).AssertCode(api.CodeNotFound).Err(); refused == nil || refused.Message != "lib/gone.ts is not there" {
			t.Errorf("%s about a file that is not there was refused with %+v, want that lib/gone.ts is not there", method, refused)
		}
	}

	// A file an editor still has open is there, though it is gone from disk.
	opened := owner.Watch("documents.open", params{"folder": dir, "path": "app/other.ts"})
	opened.Next()
	if err := os.Remove(filepath.Join(dir, "app", "other.ts")); err != nil {
		t.Fatal(err)
	}
	outline := owner.Call("code.symbols", params{"folder": dir, "path": "app/other.ts"}).Decode[listed]("")
	if outline.Answer.State != code.Complete || len(outline.Symbols) != 1 || outline.Symbols[0].Name != "host" {
		t.Errorf("the outline of a file that is open and gone from disk is %+v, %+v, want host, complete", outline.Symbols, outline.Answer)
	}
}
