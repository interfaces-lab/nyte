package code_test

import (
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/internal/lsptest"
	"github.com/interfaces-lab/nyte/server/internal/nytetest"
	"github.com/interfaces-lab/nyte/server/modules/code"
)

func TestAnEditIsTakenWhereverTheProviderPutsItAndAppliedOnce(t *testing.T) {
	t.Parallel()
	dir := repository(t, shop)
	lsptest.Install(t, dir, "gopls", "NYTE_TEST_LOADS=1", "NYTE_TEST_ACTS=1")
	owner := nytetest.New(t).Owner()
	call := func(method string, with params) acted {
		t.Helper()
		with["folder"] = dir
		return owner.Call(method, with).Decode[acted]("")
	}
	before := files(t, dir)
	planned := func(plan acted) map[string]string {
		t.Helper()
		return planned(t, shop, renamed{Changes: plan.Changes})
	}

	// The provider resolves the action to its edit, and what it made is
	// renamed on the text the edit leaves: one edit, with one id.
	first := owner.Call("code.extract", params{"folder": dir, "path": "lib/price.go", "line": 2, "column": 1, "end_line": 4, "end_column": 1, "name": "sum", "plan": true})
	plan := first.Decode[acted]("")
	want := "diff --git a/lib/price.go b/lib/price.go\n--- a/lib/price.go\n+++ b/lib/price.go\n@@ -1,8 +1,10 @@\n def total\n-use total\n-use total\n+call sum\n call total\n call stubborn\n def stubborn\n def disabled\n class Rect\n+def sum\n+use total\n+use total\n"
	if diffs(plan) != want || plan.Applied || plan.ID == "" || plan.Answer.State != code.Complete || plan.Answer.Provider != "gopls" {
		t.Errorf("the plan to extract two lines as sum is %+v, want the diff\n%s", plan, want)
	}
	again := owner.Call("code.extract", params{"folder": dir, "path": "lib/price.go", "line": 2, "column": 1, "end_line": 4, "end_column": 1, "name": "sum", "plan": true})
	if a, b := string(first.JSON().Raw("")), string(again.JSON().Raw("")); a != b {
		t.Errorf("the same plan answered\n%s\nand then\n%s", a, b)
	}
	unnamed := call("code.extract", params{"path": "lib/price.go", "line": 2, "column": 1, "end_line": 4, "end_column": 1, "plan": true})
	if !strings.Contains(diffs(unnamed), "+call newFunction\n") || unnamed.ID == plan.ID {
		t.Errorf("without a name the plan is %+v, want the provider's own name in it", unnamed)
	}
	sameFiles(t, "after three plans", files(t, dir), before)

	// A name the provider refuses stops the whole edit.
	if refused := call("code.extract", params{"path": "lib/price.go", "line": 2, "column": 1, "end_line": 4, "end_column": 1, "name": "refused"}); !unavailable(refused, "gopls: nothing may be named refused") {
		t.Errorf("extracting to a name the provider refuses answers %+v, want it unavailable in its words", refused)
	}
	sameFiles(t, "after a name was refused", files(t, dir), before)

	// Several actions are listed, and one is taken by its kind.
	several := call("code.extract", params{"path": "lib/price.go", "line": 2, "column": 5, "to": "variable"})
	listed := []code.Action{{Kind: "refactor.extract.variable", Title: "Extract variable"}, {Kind: "refactor.extract.variable-all", Title: "Extract 2 occurrences of total"}}
	if !unavailable(several, "gopls offers 2 actions that match at lib/price.go:2:5; name one by kind, and by title where several have the kind") || !slices.EqualFunc(several.Actions, listed, func(a, b code.Action) bool { return a.Kind == b.Kind && a.Title == b.Title }) {
		t.Errorf("a name used twice answers %+v, want both actions listed and none taken", several)
	}
	all := call("code.extract", params{"path": "lib/price.go", "line": 2, "column": 5, "kind": "refactor.extract.variable-all", "title": "Extract 2 occurrences of total", "name": "sum", "plan": true})
	if want := "@@ -1,6 +1,7 @@\n def total\n-use total\n-use total\n+def sum\n+use sum\n+use sum\n call total\n"; !strings.Contains(diffs(all), want) {
		t.Errorf("extracting every occurrence plans\n%s\nwant\n%s", diffs(all), want)
	}
	if none := call("code.extract", params{"path": "lib/price.go", "line": 2, "column": 5, "to": "function"}); !unavailable(none, "gopls offers no action of kind refactor.extract.function at lib/price.go:2:5; actions has what it offers there") || len(none.Actions) != 2 {
		t.Errorf("asking for a function where a variable is offered answers %+v, want what is offered there", none)
	}
	if other := call("code.extract", params{"path": "lib/price.go", "line": 2, "column": 5, "to": "class"}); !unavailable(other, "gopls extracts to constant, file, function, method, variable, and not to class") {
		t.Errorf("extracting to what the provider has no kind for answers %+v", other)
	}

	// An edit that is resolved is formatted where the row says the provider
	// leaves it unformatted, and a command that fails is the provider's no.
	inline := call("code.inline", params{"path": "lib/price.go", "line": 4, "column": 6, "plan": true})
	if want := "@@ -1,7 +1,7 @@\n def total\n use total\n use total\n-call total\n+use total\n call stubborn\n"; !strings.Contains(diffs(inline), want) || inline.Answer.State != code.Complete {
		t.Errorf("inlining a call plans %+v, want the line the provider wrote without the spaces it left:\n%s", inline, want)
	}
	if stubborn := call("code.inline", params{"path": "lib/price.go", "line": 5, "column": 6}); !unavailable(stubborn, "gopls: cannot inline call to stubborn because its body is not at hand") {
		t.Errorf("a call the provider can't inline answers %+v, want it unavailable in its words", stubborn)
	}
	if declared := call("code.inline", params{"symbol": "lib/notes.go:note"}); !unavailable(declared, "gopls offers no action of kind refactor.inline.call or refactor.inline.variable at lib/notes.go:1:5") {
		t.Errorf("inlining at a declaration answers %+v, want the provider to offer nothing there", declared)
	}

	// A command asks before it runs. What it asks and was not given is
	// answered by name, and so is what it refuses.
	destination := code.Input{Name: "to", Description: "destination file uri for the moved declaration", Kind: "file", Required: true}
	needs := "gopls needs 1 input that the call does not give, or gives as it does not take it; inputs says which"
	for to, wrong := range map[string]string{"": "not given", "lib/notes.txt": "destination file must be a go file", "../out.go": "give a path inside the folder"} {
		with := params{"symbol": "lib/notes.go:note", "to": to}
		if to == "" {
			delete(with, "to")
		}
		asked := destination
		asked.Error = wrong
		if got := call("code.move", with); !unavailable(got, needs) || !asks(got, asked) {
			t.Errorf("moving to %q answers %+v, want the input %+v", to, got, asked)
		}
	}
	if nowhere := call("code.move", params{"symbol": "lib/notes.go:note", "to": "nowhere/notes.go"}); !unavailable(nowhere, "gopls: could not resolve destination package") {
		t.Errorf("a move the provider refuses answers %+v, want it unavailable in its words", nowhere)
	}
	if disabled := call("code.move", params{"symbol": "lib/price.go:disabled", "to": "lib/notes.go"}); !unavailable(disabled, "gopls: a declaration named disabled stays") {
		t.Errorf("an action the provider lists as disabled answers %+v, want its reason", disabled)
	}
	sameFiles(t, "after what was refused", files(t, dir), before)

	// The edit a command sends is collected: nothing changes for a plan, a
	// file it makes is a row of the plan, and the whole is applied once.
	move := call("code.move", params{"symbol": "lib/notes.go:note", "to": "lib/made.go", "plan": true})
	rows := []code.Change{{Path: "lib/made.go", Edits: 1, Operation: "create"}, {Path: "lib/notes.go", Edits: 1}}
	bare := slices.Clone(move.Changes)
	for i := range bare {
		bare[i].Diff = ""
	}
	if want := "diff --git a/lib/made.go b/lib/made.go\nnew file mode 100644\n--- /dev/null\n+++ b/lib/made.go\n@@ -0,0 +1,1 @@\n+def note\ndiff --git a/lib/notes.go b/lib/notes.go\n--- a/lib/notes.go\n+++ b/lib/notes.go\n@@ -1,1 +0,0 @@\n-def note\n"; diffs(move) != want || !slices.Equal(bare, rows) || move.Leaves == "" {
		t.Errorf("the plan to move a declaration to a new file is %+v, want\n%s", move, want)
	}
	sameFiles(t, "after a plan that makes a file", files(t, dir), before)
	moved := call("code.move", params{"symbol": "lib/notes.go:note", "to": "lib/made.go", "expect": move.ID})
	if !moved.Applied || !slices.Equal(moved.Changes, rows) || moved.ID != move.ID {
		t.Errorf("the move answers %+v, want %+v applied", moved, rows)
	}
	after := files(t, dir)
	if after["lib/made.go"] != "def note\n" || after["lib/notes.go"] != "" {
		t.Errorf("after the move the files are %q, want the declaration in the new file", after)
	}
	sameFiles(t, "the plan's diff, applied by git", planned(move), after)
	// To a file that is there, the declaration goes to its end.
	back := call("code.move", params{"symbol": "lib/made.go:note", "to": "lib/notes.go"})
	if after := files(t, dir); !back.Applied || after["lib/notes.go"] != "def note\n" || after["lib/made.go"] != "" {
		t.Errorf("moving back answers %+v and leaves %q", back, after)
	}
	owner.Call("code.move", params{"folder": dir, "symbol": "lib/notes.go:note", "to": "lib/made.go", "expect": move.ID}).AssertCode(api.CodeConflict)
}

func TestAnActionChangesADocumentInPlace(t *testing.T) {
	t.Parallel()
	dir := repository(t, shop)
	lsptest.Install(t, dir, "gopls", "NYTE_TEST_LOADS=1", "NYTE_TEST_ACTS=1")
	owner := nytetest.New(t).Owner()
	before := files(t, dir)

	document := owner.Watch("documents.open", params{"folder": dir, "path": "lib/notes.go"})
	owner.Call("documents.change", params{
		"folder": dir, "path": "lib/notes.go", "version": document.Next().Decode[int]("version"),
		"changes": []params{{"text": "def note\nuse note\nuse note\n"}},
	}).AssertOK()

	extract := params{"folder": dir, "path": "lib/notes.go", "line": 2, "column": 1, "end_line": 4, "end_column": 1, "name": "both"}
	extract["plan"] = true
	plan := owner.Call("code.extract", extract).Decode[acted]("")
	if want := "diff --git a/lib/notes.go b/lib/notes.go\n--- a/lib/notes.go\n+++ b/lib/notes.go\n@@ -1,3 +1,5 @@\n def note\n+call both\n+def both\n use note\n use note\n"; diffs(plan) != want {
		t.Errorf("the plan for the unsaved text is\n%s\nwant\n%s", diffs(plan), want)
	}
	delete(extract, "plan")
	extract["expect"] = plan.ID
	done := owner.Call("code.extract", extract).Decode[acted]("")
	held := owner.Call("documents.read", params{"folder": dir, "path": "lib/notes.go"}).Decode[struct {
		Text  string `json:"text"`
		Dirty bool   `json:"dirty"`
	}]("")
	if !done.Applied || held.Text != "def note\ncall both\ndef both\nuse note\nuse note\n" || !held.Dirty {
		t.Errorf("the extract answers %+v and the document holds %q (dirty %v), want it changed in place and unsaved", done, held.Text, held.Dirty)
	}
	sameFiles(t, "after an edit to a document", files(t, dir), before)

	// The provider is shown the document as it is again: the same call now
	// plans another edit.
	delete(extract, "expect")
	extract["plan"] = true
	if next := owner.Call("code.extract", extract).Decode[acted](""); next.ID == plan.ID || !strings.Contains(diffs(next), "-def both\n") {
		t.Errorf("after the edit the same call plans %+v, want an edit of the new text", next)
	}
}

func TestAProviderWithoutAnOperationSaysSo(t *testing.T) {
	t.Parallel()
	dir := repository(t, packages)
	lsptest.Install(t, dir, "typescript-language-server", "NYTE_TEST_ACTS=1")
	owner := nytetest.New(t).Owner()

	status := owner.Call("code.status", params{"folder": dir, "path": "lib/host.ts"}).Decode[served]("")
	if len(status.Providers) != 1 || !offers(status.Providers[0], "actions", "rename", "fix", "format", "imports", "implement") || !slices.Equal(status.Providers[0].Lacks, []string{"extract", "inline", "move", "signature", "generate", "deps", "upgrade", "tidy"}) {
		t.Errorf("the status is %+v, want actions and the fixes offered, and the refactorings, generate and the dependencies lacked", status.Providers)
	}
	why := "it declares 5 kinds of code action (refactor.extract.function, refactor.extract.variable, refactor.inline.call, refactor.move.moveDeclaration, refactor.rewrite.implementInterface) and 4 commands, and none is known to do it"
	for method, with := range map[string]params{
		"code.extract":   {"path": "lib/host.ts", "line": 1, "column": 1},
		"code.inline":    {"symbol": "lib/host.ts:host"},
		"code.move":      {"symbol": "lib/host.ts:host", "to": "lib/other.ts"},
		"code.signature": {"symbol": "lib/host.ts:host", "remove": []string{"1"}},
		"code.generate":  {"symbol": "lib/host.ts:host", "what": "test"},
		"code.deps":      {"path": "lib/host.ts"},
		"code.upgrade":   {"path": "lib", "module": "left-pad", "version": "1.3.0"},
		"code.tidy":      {"path": "lib/host.ts"},
	} {
		with["folder"] = dir
		got := owner.Call(method, with).Decode[acted]("")
		name := strings.TrimPrefix(method, "code.")
		if want := (code.Answer{State: code.Unavailable, Provider: "typescript", Reason: "typescript has no " + name + ": " + why}); !same(got.Answer, want) || got.Applied || len(got.Changes) != 0 {
			t.Errorf("%s answers %+v, want %+v", method, got, want)
		}
	}
	// A manifest no language server reads has no provider to name.
	if got := owner.Call("code.deps", params{"folder": dir, "path": "package.json"}).Decode[acted](""); got.Answer.State != code.Unavailable || got.Answer.Provider != "" || got.Answer.Reason != "no language server serves package.json" {
		t.Errorf("the dependencies of package.json answer %+v, want it unavailable for want of a server", got)
	}
	// What it offers is still reached by its kind.
	if got := owner.Call("code.act", params{"folder": dir, "path": "lib/host.ts", "line": 5, "column": 5, "kind": "refactor.extract.variable", "plan": true}).Decode[acted](""); !strings.Contains(diffs(got), "+def newVar\n") || got.Answer.Provider != "typescript" {
		t.Errorf("an action taken by its kind plans %+v, want the provider's edit", got)
	}
	if err := os.WriteFile(filepath.Join(dir, "lib", "plain.txt"), []byte("def host\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	if got := owner.Call("code.extract", params{"folder": dir, "path": "lib/plain.txt", "line": 1, "column": 1}).Decode[acted](""); got.Answer.State != code.Unavailable || got.Answer.Provider != "" || got.Answer.Reason == "" {
		t.Errorf("extracting in a file no server serves answers %+v, want it unavailable", got)
	}
}

func TestConcurrentEditDuringFollowUpConflictsInsteadOfOverwriting(t *testing.T) {
	t.Parallel()
	dir := repository(t, shop)
	gate := t.TempDir()
	hold := filepath.Join(gate, "hold")
	hung := filepath.Join(gate, "hung")
	if err := os.WriteFile(hold, nil, 0o644); err != nil {
		t.Fatal(err)
	}
	lsptest.Install(t, dir, "gopls",
		"NYTE_TEST_LOADS=1",
		"NYTE_TEST_ACTS=1",
		"NYTE_TEST_HOLD_METHOD=textDocument/formatting",
		"NYTE_TEST_WHILE="+hold,
		"NYTE_TEST_HUNG="+hung,
	)
	owner := nytetest.New(t).Owner()

	done := make(chan *nytetest.Result, 1)
	go func() {
		done <- owner.Call("code.inline", params{"folder": dir, "path": "lib/price.go", "line": 4, "column": 6})
	}()
	deadline := time.Now().Add(5 * time.Second)
	for {
		if _, err := os.Stat(hung); err == nil {
			break
		}
		if time.Now().After(deadline) {
			t.Fatal("timed out waiting for formatting request to pause")
		}
		time.Sleep(5 * time.Millisecond)
	}
	priceFile := filepath.Join(dir, "lib", "price.go")
	orig, err := os.ReadFile(priceFile)
	if err != nil {
		t.Fatal(err)
	}
	updated := strings.Replace(string(orig), "call total", "call other", 1)
	if len(updated) != len(orig) || updated == string(orig) {
		t.Fatalf("expected same-length replacement in %q", string(orig))
	}
	if err := os.WriteFile(priceFile, []byte(updated), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.Remove(hold); err != nil {
		t.Fatal(err)
	}
	resp := <-done
	if resp.Err() == nil {
		after, _ := os.ReadFile(priceFile)
		t.Fatalf("code.inline succeeded and left %q, want conflict preserving \"call other\"", string(after))
	}
	resp.AssertCode(api.CodeConflict)
	after, err := os.ReadFile(priceFile)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(after), "call other") {
		t.Fatalf("lib/price.go after conflict is %q, want \"call other\" preserved", string(after))
	}
}
