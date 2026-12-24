package code_test

import (
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/internal/lsptest"
	"github.com/interfaces-lab/nyte/server/internal/nytetest"
	"github.com/interfaces-lab/nyte/server/modules/code"
)

// stock is a module the fake server finds things wrong in: a use of what
// nothing declares, two warnings, a note, an import written twice and lines
// that end in spaces, beside files with nothing wrong, and a manifest.
var stock = map[string]string{
	"go.mod":       "module example.com/fake\nrequire text v1\nrequire unused v1\n",
	"go.sum":       "text v1 h1:fake\nunused v1 h1:fake\n",
	"lib/list.go":  "import other.go\nimport other.go\ndef list\nuse missing\nwarn first  \nnote seen\nwarn second\nplain text  \nuse stale\ndef stale\n",
	"lib/other.go": "def other\n",
	"lib/clean.go": "def clean\n",
	"lib/types.go": "class Circle\nclass Pair\nclass Shape\n",
	"README.md":    "what it is\n",
}

func TestAFindingIsFixedByTheFixNamedAndOneFixIsTaken(t *testing.T) {
	t.Parallel()
	dir := repository(t, stock)
	lsptest.Install(t, dir, "gopls", "NYTE_TEST_LOADS=1", "NYTE_TEST_ACTS=1")
	owner := nytetest.New(t).Owner()
	call := func(method string, with params) acted {
		t.Helper()
		with["folder"] = dir
		return owner.Call(method, with).Decode[acted]("")
	}
	before := files(t, dir)

	// Two fixes for one finding are listed with the finding they are for,
	// and the one named is taken.
	two := call("code.fix", params{"path": "lib/list.go", "line": 4, "column": 5})
	if !unavailable(two, "gopls offers 2 actions that match at lib/list.go:4:5-4:12 for fake(undefined); name one by kind, and by title where several have the kind") || len(two.Actions) != 2 || two.Actions[0].Title != "Declare missing" || two.Actions[1].Title != "Remove the use of missing" || two.Actions[1].Fixes != "undefined: missing" {
		t.Errorf("a finding with two fixes answers %+v, want both listed and none taken", two)
	}
	named := params{"path": "lib/list.go", "line": 4, "column": 5, "title": "Remove the use of missing", "plan": true}
	plan := call("code.fix", named)
	if want := "@@ -1,7 +1,6 @@\n import other.go\n import other.go\n def list\n-use missing\n warn first  \n"; !strings.Contains(diffs(plan), want) || plan.Answer.State != code.Complete {
		t.Errorf("the fix named plans %+v, want the use removed:\n%s", plan, want)
	}
	// One fix is taken. The provider has it only once it has been brought
	// to finish checking the file.
	one := call("code.fix", params{"path": "lib/list.go", "line": 5, "column": 1, "plan": true})
	if want := "-warn first  \n"; !strings.Contains(diffs(one), want) || strings.Contains(diffs(one), "-warn second") || one.Answer.State != code.Complete {
		t.Errorf("a finding with one fix plans %+v, want that fix", one)
	}
	if coded := call("code.fix", params{"path": "lib/list.go", "line": 5, "column": 1, "code": "warned", "plan": true}); coded.ID != one.ID {
		t.Errorf("the finding named by its code plans %+v, want the same edit as %s", coded, one.ID)
	}
	// No fix, and no finding, are answers.
	for with, reason := range map[*params]string{
		{"path": "lib/list.go", "line": 6, "column": 1}:                  "gopls offers no action of kind quickfix at lib/list.go:6:1-6:10 for fake(noted)",
		{"path": "lib/list.go", "line": 3, "column": 5}:                  "gopls finds nothing at lib/list.go:3:5; code.check lists what it finds",
		{"path": "lib/list.go", "line": 5, "column": 1, "code": "other"}: "gopls finds nothing with the code other at lib/list.go:5:1; code.check lists what it finds",
	} {
		if got := call("code.fix", *with); !unavailable(got, reason) {
			t.Errorf("code.fix %v answers %+v, want it unavailable because %s", *with, got, reason)
		}
	}
	owner.Call("code.fix", params{"folder": dir, "path": "lib", "title": "Fix all"}).AssertCode(api.CodeBadRequest)
	sameFiles(t, "after plans and what there is no fix for", files(t, dir), before)

	// Everything the provider fixes in one go, in every file of a folder,
	// is one edit.
	all := call("code.fix", params{"path": "lib", "plan": true})
	if want := "@@ -2,9 +2,7 @@\n import other.go\n def list\n use missing\n-warn first  \n note seen\n-warn second\n plain text  \n"; !strings.Contains(diffs(all), want) || len(all.Changes) != 1 || all.Unchanged != 3 || !same(all.Answer, code.Answer{State: code.Complete, Provider: "gopls", Checked: "4 files: 1 to change, 3 as they are"}) {
		t.Errorf("fixing all in a folder plans %+v, want both warnings gone from the one file:\n%s", all, want)
	}
	done := call("code.fix", params{"path": "lib", "expect": all.ID})
	if after := files(t, dir); !done.Applied || strings.Contains(after["lib/list.go"], "warn") || after["lib/other.go"] != before["lib/other.go"] {
		t.Errorf("fixing all answers %+v and leaves %q", done, after["lib/list.go"])
	}
	if again := call("code.fix", params{"path": "lib"}); again.Applied || len(again.Changes) != 0 || again.Unchanged != 4 || again.Answer.State != code.Complete {
		t.Errorf("fixing all again answers %+v, want nothing to change in four files", again)
	}

	// An edit made for a version of a text the provider was never shown is
	// refused when it is planned.
	owner.Call("code.act", params{"folder": dir, "path": "lib/list.go", "line": 7, "column": 5, "kind": "refactor.extract.variable"}).AssertCode(api.CodeConflict)
}

func TestFilesAreFormattedAndTheirImportsPutInOrderAsOneEdit(t *testing.T) {
	t.Parallel()
	dir := repository(t, stock)
	lsptest.Install(t, dir, "gopls", "NYTE_TEST_LOADS=1", "NYTE_TEST_ACTS=1")
	lsptest.Install(t, dir, "basedpyright-langserver", "NYTE_TEST_ACTS=1")
	if err := os.WriteFile(filepath.Join(dir, "lib", "tool.py"), []byte("def tool  \n"), 0o644); err != nil {
		t.Fatal(err)
	}
	owner := nytetest.New(t).Owner()
	call := func(method string, with params) acted {
		t.Helper()
		with["folder"] = dir
		return owner.Call(method, with).Decode[acted]("")
	}
	before := files(t, dir)

	// A document's unsaved text is what is formatted.
	document := owner.Watch("documents.open", params{"folder": dir, "path": "lib/clean.go"})
	owner.Call("documents.change", params{"folder": dir, "path": "lib/clean.go", "version": document.Next().Decode[int]("version"), "changes": []params{{"text": "def clean  \nuse clean\n"}}}).AssertOK()

	first := owner.Call("code.format", params{"folder": dir, "paths": []string{"lib", "README.md"}, "plan": true})
	plan := first.Decode[acted]("")
	rows := []code.Change{{Path: "lib/clean.go", Edits: 1}, {Path: "lib/list.go", Edits: 2}}
	bare := slices.Clone(plan.Changes)
	for i := range bare {
		bare[i].Diff = ""
	}
	// A file its provider has no formatting for is outside a folder's
	// files, and one no provider serves is said when it was named.
	unformatted := []code.Unchecked{{What: "README.md", Why: "no language server serves it"}}
	if !slices.Equal(bare, rows) || plan.Unchanged != 2 || !same(plan.Answer, code.Answer{State: code.Partial, Provider: "gopls", Checked: "4 files: 2 to change, 2 as they are", Unchecked: unformatted}) {
		t.Errorf("formatting a folder plans %+v, want %+v, two files as they are, and the file no server serves named", plan, rows)
	}
	if again := owner.Call("code.format", params{"folder": dir, "paths": []string{"lib", "README.md"}, "plan": true}); string(first.JSON().Raw("")) != string(again.JSON().Raw("")) {
		t.Errorf("the same plan answered\n%s\nand then\n%s", first.JSON().Raw(""), again.JSON().Raw(""))
	}
	sameFiles(t, "after two plans", files(t, dir), before)
	done := call("code.format", params{"paths": []string{"lib"}, "expect": plan.ID})
	held := owner.Call("documents.read", params{"folder": dir, "path": "lib/clean.go"}).Decode[struct {
		Text  string `json:"text"`
		Dirty bool   `json:"dirty"`
	}]("")
	after := files(t, dir)
	if !done.Applied || done.Answer.State != code.Complete || held.Text != "def clean\nuse clean\n" || !held.Dirty || after["lib/clean.go"] != before["lib/clean.go"] || strings.Contains(after["lib/list.go"], " \n") {
		t.Errorf("formatting answers %+v, the document holds %q (dirty %v) and the files are %q, want the document formatted in place and the file on disk", done, held.Text, held.Dirty, after)
	}
	if again := call("code.format", params{}); again.Applied || len(again.Changes) != 0 || again.Unchanged != 6 {
		t.Errorf("formatting the folder again answers %+v, want six files as they are", again)
	}

	imports := call("code.imports", params{"paths": []string{"lib/list.go", "lib/other.go"}, "plan": true})
	if want := "@@ -1,5 +1,4 @@\n import other.go\n-import other.go\n def list\n"; !strings.Contains(diffs(imports), want) || imports.Unchanged != 1 || imports.Answer.State != code.Complete {
		t.Errorf("putting imports in order plans %+v, want the second import gone and one file as it is", imports)
	}

	// A provider with no formatting the engine knows the options of says so
	// when its file is named, and is what the answer is about when no other
	// file is.
	lacking := "pyright has no format: it declares 5 kinds of code action (refactor.extract.function, refactor.extract.variable, refactor.inline.call, refactor.move.moveDeclaration, refactor.rewrite.implementInterface) and 4 commands, and none is known to do it"
	if python := call("code.format", params{"paths": []string{"lib/tool.py"}}); python.Applied || !same(python.Answer, code.Answer{State: code.Unavailable, Provider: "pyright", Reason: lacking}) {
		t.Errorf("formatting a file whose provider has no formatting answers %+v", python)
	}
	if both := call("code.format", params{"paths": []string{"lib/tool.py", "lib/other.go"}}); both.Answer.State != code.Partial || !slices.EqualFunc(both.Answer.Unchecked, []code.Unchecked{{What: "lib/tool.py", Why: lacking}}, code.Unchecked.Same) {
		t.Errorf("formatting two files, one whose provider has no formatting, answers %+v", both)
	}
	owner.Call("code.format", params{"folder": dir, "paths": []string{"lib/gone.go"}}).AssertCode(api.CodeNotFound)
}

func TestAFileItsProviderCantParseIsNotAnsweredAsOneWithNothingToChange(t *testing.T) {
	t.Parallel()
	dir := repository(t, map[string]string{
		"go.mod":       "module example.com/fake\n",
		"lib/fine.go":  "def fine\n",
		"lib/other.go": "import fine.go\nimport fine.go\ndef other\n",
		"lib/torn.go":  "def torn\nunparsed expected ')', found '{'\n",
	})
	lsptest.Install(t, dir, "gopls", "NYTE_TEST_LOADS=1", "NYTE_TEST_ACTS=1")
	owner := nytetest.New(t).Owner()
	before := files(t, dir)

	torn := []code.Unchecked{{What: "lib/torn.go", Why: "gopls: 2:1: expected ')', found '{'"}}
	for method, asked := range map[string]params{"code.imports": {"paths": []string{"lib"}}, "code.fix": {"path": "lib"}} {
		asked["folder"] = dir
		if got := owner.Call(method, asked).Decode[acted](""); got.Applied || got.Answer.State != code.Partial || !slices.EqualFunc(got.Answer.Unchecked, torn, code.Unchecked.Same) {
			t.Errorf("%s of a folder with a file its provider can't parse answers %+v, want it partial and the file named with why", method, got)
		}
	}
	sameFiles(t, "after partial answers", files(t, dir), before)
	if fine := owner.Call("code.imports", params{"folder": dir, "paths": []string{"lib/fine.go"}}).Decode[acted](""); fine.Answer.State != code.Complete || fine.Unchanged != 1 {
		t.Errorf("a file with its imports in order answers %+v, want it complete", fine)
	}
}

func TestNoOpSweepPropagatesDiagnosticRefusalAndReusesPulledFindings(t *testing.T) {
	t.Parallel()
	dir := repository(t, map[string]string{
		"go.mod":       "module example.com/fake\n",
		"lib/clean.go": "def clean\n",
		"lib/bad.go":   "def bad\nrefuse\n",
	})
	log := filepath.Join(t.TempDir(), "asked")
	lsptest.Install(t, dir, "gopls", "NYTE_TEST_LOADS=1", "NYTE_TEST_ACTS=1", "NYTE_TEST_ASKED="+log)
	owner := nytetest.New(t).Owner()

	got := owner.Call("code.imports", params{"folder": dir, "paths": []string{"lib/bad.go"}}).Decode[acted]("")
	want := []code.Unchecked{{What: "lib/bad.go", Why: "gopls: this file is not to be read"}}
	if got.Answer.State != code.Partial || !slices.EqualFunc(got.Answer.Unchecked, want, code.Unchecked.Same) {
		t.Fatalf("code.imports on refused file answered %+v, want partial with %+v", got.Answer, want)
	}

	_ = owner.Call("code.fix", params{"folder": dir, "path": "lib/clean.go"}).Decode[acted]("")
	asked, err := os.ReadFile(log)
	if err != nil {
		t.Fatal(err)
	}
	if n := strings.Count(string(asked), "textDocument/diagnostic "+filepath.Join(dir, "lib", "clean.go")); n != 1 {
		t.Fatalf("fix.all pulled diagnostics %d times for lib/clean.go, want 1\n%s", n, asked)
	}
}
