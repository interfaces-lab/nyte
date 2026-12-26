package language_test

import (
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"github.com/interfaces-lab/nyte/server/internal/gittest"
	"github.com/interfaces-lab/nyte/server/internal/lsptest"
	"github.com/interfaces-lab/nyte/server/internal/nytetest"
	"github.com/interfaces-lab/nyte/server/modules/language"
)

type (
	used struct {
		Uses []language.Use `json:"uses"`
		language.Checked
	}
)

func rows(uses []language.Use) []string {
	lines := make([]string, len(uses))
	for i, use := range uses {
		lines[i] = fmt.Sprintf("%s:%d:%d %s", use.Path, use.Line, use.Column, use.Text)
	}
	return lines
}

// packages is two packages under one root, in lsptest's language: lib
// declares host, app uses it, and three more files have the name.
func packages(t *testing.T, ext string) string {
	t.Helper()
	dir := workspaceDir(t, nil)
	for name, text := range map[string]string{
		"lib/host":   "def host\nuse host\n",
		"app/main":   "import ../lib/host" + ext + "\nuse host\n",
		"app/other":  "def host\nuse host\n",
		"app/notes":  "the host is only written about here\n",
		"docs/host":  "host\n",
		"lib/marks":  "{}\n",
		"app/marks":  "{}\n",
		"root/marks": "{}\n",
	} {
		switch {
		case name == "docs/host":
			name += ".md"
		case name == "root/marks":
			name = "package.json"
		case strings.HasSuffix(name, "marks"):
			name = filepath.Dir(name) + "/package.json"
		default:
			name += ext
		}
		writeFile(t, dir, name, text)
	}
	return dir
}

func TestUsesReachEveryFileThatHasTheName(t *testing.T) {
	t.Parallel()
	dir := packages(t, ".ts")
	lsptest.Install(t, dir, "typescript-language-server")
	owner := nytetest.Trusting(t)
	at := params{"folder": dir, "path": "lib/host.ts", "line": 1, "column": 5}

	// Shown the one file, the server knows that file's package.
	alone := owner.Call("language.request", params{
		"folder": dir, "path": "lib/host.ts", "method": "textDocument/references",
		"params": params{"textDocument": params{"uri": fileURL(dir, "lib/host.ts")}, "position": params{"line": 0, "character": 4}, "context": params{"includeDeclaration": true}},
	}).Decode[[]location]("result")
	if len(alone) != 2 {
		t.Errorf("language.request found %d uses with one file shown, want the 2 in lib", len(alone))
	}
	first := owner.Call("language.uses", at)
	every := first.Decode[used]("")
	want := []string{"app/main.ts:2:5 use host", "lib/host.ts:1:5 def host", "lib/host.ts:2:5 use host"}
	others := []string{"app/notes.ts", "app/other.ts", "docs/host.md"}
	if !slices.Equal(rows(every.Uses), want) || !slices.Equal(every.Others, others) || every.State != language.Complete || every.Why != "" {
		t.Errorf("the uses are %q beside %q, %s %q, want %q beside %q, complete", rows(every.Uses), every.Others, every.State, every.Why, want, others)
	}
	if again := owner.Call("language.uses", at); string(again.JSON().Raw("")) != string(first.JSON().Raw("")) {
		t.Errorf("the same call answered\n%s\nand then\n%s", first.JSON().Raw(""), again.JSON().Raw(""))
	}

	nothing := owner.Call("language.uses", params{"folder": dir, "path": "lib/host.ts", "line": 3, "column": 1}).Decode[used]("")
	if nothing.State != language.Unavailable || nothing.Why != "no name is written at lib/host.ts:3:1" {
		t.Errorf("a place with no name is %s, %q, want it unavailable", nothing.State, nothing.Why)
	}
	unserved := owner.Call("language.uses", params{"folder": dir, "path": "docs/host.md", "line": 1, "column": 1}).Decode[used]("")
	if unserved.State != language.Unavailable || unserved.Why != "no language server serves docs/host.md" {
		t.Errorf("a file no server serves is %s, %q, want it unavailable", unserved.State, unserved.Why)
	}
}

func TestAServerThatLoadsItsRootIsShownNothing(t *testing.T) {
	t.Parallel()
	dir := packages(t, ".go")
	writeFile(t, dir, "go.mod", "module example.com/fake\n")
	writeFile(t, dir, "app/main_late.go", "import ../lib/host.go\nuse host\n")
	log := filepath.Join(t.TempDir(), "opened")
	lsptest.Install(t, dir, "gopls", "NYTE_TEST_LOADS=1", "NYTE_TEST_OPENED="+log)
	owner := nytetest.Trusting(t)

	every := owner.Call("language.uses", params{"folder": dir, "path": "lib/host.go", "line": 2, "column": 6}).Decode[used]("")
	// The server did not load app/main_late.go.
	want := []string{"app/main.go:2:5 use host", "lib/host.go:1:5 def host", "lib/host.go:2:5 use host"}
	others := []string{"app/main_late.go", "app/notes.go", "app/other.go", "docs/host.md"}
	if !slices.Equal(rows(every.Uses), want) || !slices.Equal(every.Others, others) || every.State != language.Partial || !slices.Equal(every.Unchecked, []string{"app/main_late.go"}) {
		t.Errorf("the uses are %q beside %q, %s, unchecked %q, want %q beside %q, partial for app/main_late.go", rows(every.Uses), every.Others, every.State, every.Unchecked, want, others)
	}
	if shown, err := os.ReadFile(log); err == nil && len(shown) > 0 {
		t.Errorf("the server was shown\n%swant it shown nothing", shown)
	}
}

func TestANameInMoreFilesThanACallLooksAtIsPartial(t *testing.T) {
	t.Parallel()
	dir := packages(t, ".ts")
	for i := range 1000 {
		writeFile(t, dir, fmt.Sprintf("more/%04d.ts", i), "the host\n")
	}
	writeFile(t, dir, "past/use.ts", "import ../lib/host.ts\nuse host\n")
	lsptest.Install(t, dir, "typescript-language-server")
	owner := nytetest.Trusting(t)
	at := params{"folder": dir, "path": "lib/host.ts", "line": 1, "column": 5}

	why := "6 of the 1006 files that have host, after more/0994.ts"
	every := owner.Call("language.uses", at).Decode[used]("")
	if len(every.Uses) != 3 || len(every.Others) != 998 || every.State != language.Partial || every.Why != why {
		t.Errorf("the answer has %d uses beside %d files, %s, %q, want 3 beside 998, partial, %q", len(every.Uses), len(every.Others), every.State, every.Why, why)
	}
}

func TestAUseTheServerDoesNotConnectIsPartial(t *testing.T) {
	t.Parallel()
	r := gittest.New(t)
	r.Write(".gitignore", "node_modules\nout\n")
	for name, text := range map[string]string{
		"package.json":     "{}\n",
		"lib/package.json": "{}\n",
		"lib/host.ts":      "def host\n",
		"lib/out/host.ts":  "def host\n",
		"app/package.json": "{}\n",
		"app/main.ts":      "import ../lib/host.ts\nuse host\n",
		"web/package.json": "{}\n",
		"web/built.ts":     "import ../lib/out/host.ts\nuse host\n",
		"web/lost.ts":      "alias host\n",
		"web/own.ts":       "def host\nuse host\n",
		"web/notes.ts":     "the host\n",
	} {
		r.Write(name, text)
	}
	lsptest.Install(t, r.Dir, "typescript-language-server")
	owner := nytetest.Trusting(t)
	at := params{"folder": r.Dir, "path": "lib/host.ts", "line": 1, "column": 5}

	// The copy of lib in out is not searched, and the server takes what it
	// declares for another name. Where the name leads there, and where the
	// server can't say what it is, it may be the one asked about.
	unchecked := []string{"web/built.ts", "web/lost.ts"}
	why := "2 files where host may be this name, read from a copy of its package or unknown to typescript, as web/built.ts"
	every := owner.Call("language.uses", at).Decode[used]("")
	if want := []string{"app/main.ts:2:5 use host", "lib/host.ts:1:5 def host"}; !slices.Equal(rows(every.Uses), want) || !slices.Equal(every.Unchecked, unchecked) || every.State != language.Partial || every.Why != why {
		t.Errorf("the uses are %q, unchecked %q, %s, %q, want %q, unchecked %q, partial, %q", rows(every.Uses), every.Unchecked, every.State, every.Why, want, unchecked, why)
	}
	if others := []string{"web/built.ts", "web/lost.ts", "web/notes.ts", "web/own.ts"}; !slices.Equal(every.Others, others) {
		t.Errorf("the others are %q, want %q", every.Others, others)
	}
}

func TestTheFilesShownForAQuestionStayShownAndFollowTheDisk(t *testing.T) {
	t.Parallel()
	dir := packages(t, ".ts")
	log := filepath.Join(t.TempDir(), "opened")
	lsptest.Install(t, dir, "typescript-language-server", "NYTE_TEST_REGISTERS=workspace/didChangeWatchedFiles", "NYTE_TEST_OPENED="+log)
	owner := nytetest.Trusting(t)
	at := params{"folder": dir, "path": "lib/host.ts", "line": 1, "column": 5}

	first := owner.Call("language.uses", at).Decode[used]("")
	shown := readFile(t, filepath.Dir(log), "opened")
	if again := owner.Call("language.uses", at).Decode[used](""); !slices.Equal(rows(again.Uses), rows(first.Uses)) || readFile(t, filepath.Dir(log), "opened") != shown {
		t.Errorf("asked again, the server was shown\n%swant only what it was shown at first,\n%s", readFile(t, filepath.Dir(log), "opened"), shown)
	}

	// A file that stays shown is the server's to answer from, so a change
	// to it on disk is shown too, though the file no longer has the name.
	writeFile(t, dir, "app/main.ts", "nothing is used here\n")
	changed := owner.Call("language.uses", at).Decode[used]("")
	if want := []string{"lib/host.ts:1:5 def host", "lib/host.ts:2:5 use host"}; !slices.Equal(rows(changed.Uses), want) {
		t.Errorf("after app/main.ts changed on disk the uses are %q, want %q", rows(changed.Uses), want)
	}
}

func TestTheNameInAnImportPathIsNoUse(t *testing.T) {
	t.Parallel()
	dir := workspaceDir(t, map[string]string{
		"package.json": "{}\n", "host.ts": "def host\ndef port\n", "app.ts": "import ./host.ts\nuse port\n",
	})
	lsptest.Install(t, dir, "typescript-language-server")
	every := nytetest.Trusting(t).Call("language.uses", params{"folder": dir, "path": "host.ts", "line": 1, "column": 5}).Decode[used]("")
	if every.State != language.Complete || !slices.Equal(every.Others, []string{"app.ts"}) {
		t.Errorf("the uses end %+v, want them complete, with app.ts among the others", every.Checked)
	}
}

func TestEveryPlaceAFileHasTheNameAtIsAskedAbout(t *testing.T) {
	t.Parallel()
	r := gittest.New(t)
	r.Write(".gitignore", "node_modules\nout\n")
	// web/mixed.ts declares a host of its own, and further down exports the
	// one of the copy of lib that is not searched.
	for name, text := range map[string]string{
		"package.json":     "{}\n",
		"lib/package.json": "{}\n",
		"lib/host.ts":      "def host\n",
		"lib/out/host.ts":  "def host\n",
		"web/package.json": "{}\n",
		"web/mixed.ts":     "def host\nimport ../lib/out/host.ts\nalias host\n",
	} {
		r.Write(name, text)
	}
	lsptest.Install(t, r.Dir, "typescript-language-server")
	owner := nytetest.Trusting(t)
	at := params{"folder": r.Dir, "path": "lib/host.ts", "line": 1, "column": 5}

	if every := owner.Call("language.uses", at).Decode[used](""); every.State != language.Partial || !slices.Equal(every.Unchecked, []string{"web/mixed.ts"}) {
		t.Errorf("the uses end %+v, want web/mixed.ts unchecked for the host further down", every.Checked)
	}
}

func TestANameThatBeginsWithADollarIsFoundFromJustBeforeIt(t *testing.T) {
	t.Parallel()
	dir := workspaceDir(t, map[string]string{"package.json": "{}\n", "lib.ts": "def $host\n", "app.ts": "import ./lib.ts\nuse $host\n"})
	lsptest.Install(t, dir, "typescript-language-server")
	every := nytetest.Trusting(t).Call("language.uses", params{"folder": dir, "path": "lib.ts", "line": 1, "column": 5}).Decode[used]("")
	if want := []string{"app.ts:2:5 use $host", "lib.ts:1:5 def $host"}; !slices.Equal(rows(every.Uses), want) || every.State != language.Complete {
		t.Errorf("the uses are %q, %s %q, want %q, complete", rows(every.Uses), every.State, every.Why, want)
	}
}
