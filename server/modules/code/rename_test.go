package code_test

import (
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/internal/gittest"
	"github.com/interfaces-lab/nyte/server/internal/lsptest"
	"github.com/interfaces-lab/nyte/server/internal/nytetest"
	"github.com/interfaces-lab/nyte/server/modules/code"
)

type renamed struct {
	Changes []code.Change `json:"changes"`
	Applied bool          `json:"applied"`
	ID      string        `json:"id"`
	Answer  code.Answer   `json:"answer"`
}

// files reads every file under a folder that git lists, by its path.
func files(t *testing.T, dir string) map[string]string {
	t.Helper()
	read := map[string]string{}
	for path := range strings.SplitSeq(strings.TrimSuffix(string(gittest.At(t, dir).Git("ls-files", "--cached", "--others", "--exclude-standard", "-z")), "\x00"), "\x00") {
		text, err := os.ReadFile(filepath.Join(dir, path))
		if err != nil {
			t.Fatal(err)
		}
		read[path] = string(text)
	}
	return read
}

// repository is a tree in a git repository, with its servers left out of it.
func repository(t *testing.T, tree map[string]string) string {
	t.Helper()
	r := gittest.New(t)
	r.Write(".gitignore", "node_modules\n")
	for path, text := range tree {
		r.Write(path, text)
	}
	r.Commit("start")
	return r.Dir
}

// planned applies a plan's diffs with git to a copy of the tree the plan was
// made for, and answers with the copy's files.
func planned(t *testing.T, tree map[string]string, plan renamed) map[string]string {
	t.Helper()
	dir := repository(t, tree)
	var diff strings.Builder
	for _, change := range plan.Changes {
		diff.WriteString(change.Diff)
	}
	apply := exec.CommandContext(t.Context(), "git", "apply", "-")
	apply.Dir, apply.Stdin = dir, strings.NewReader(diff.String())
	if out, err := apply.CombinedOutput(); err != nil {
		t.Fatalf("git apply refused the plan's diff: %v\n%s\n%s", err, out, diff.String())
	}
	return files(t, dir)
}

func sameFiles(t *testing.T, what string, got, want map[string]string) {
	t.Helper()
	for path, text := range want {
		if got[path] != text {
			t.Errorf("%s: %s is\n%s\nwant\n%s", what, path, got[path], text)
		}
	}
	if len(got) != len(want) {
		t.Errorf("%s: the tree has %d files, want %d", what, len(got), len(want))
	}
}

func TestARenameChangesEveryUseOrNothing(t *testing.T) {
	t.Parallel()
	dir := repository(t, packages)
	lsptest.Install(t, dir, "typescript-language-server")
	owner := nytetest.New(t).Owner()
	rename := func(with params) renamed {
		t.Helper()
		with["folder"] = dir
		return owner.Call("code.rename", with).Decode[renamed]("")
	}
	before := files(t, dir)

	first := owner.Call("code.rename", params{"folder": dir, "symbol": "lib/host.ts:host", "new_name": "guest", "plan": true})
	plan := first.Decode[renamed]("")
	wantRows := []code.Change{{Path: "app/main.ts", Edits: 1}, {Path: "lib/host.ts", Edits: 2}, {Path: "lib/index.ts", Edits: 1}}
	rows := func(r renamed) []code.Change {
		bare := slices.Clone(r.Changes)
		for i := range bare {
			bare[i].Diff = ""
		}
		return bare
	}
	if !slices.Equal(rows(plan), wantRows) || plan.Applied || plan.ID == "" || !same(plan.Answer, code.Answer{State: code.Complete, Provider: "typescript", Checked: "5 files mention host; asked about 3 mentions it did not list"}) {
		t.Errorf("the plan is %+v, want %+v, not applied, complete", plan, wantRows)
	}
	if want := "diff --git a/lib/index.ts b/lib/index.ts\n--- a/lib/index.ts\n+++ b/lib/index.ts\n@@ -1,2 +1,2 @@\n import host.ts\n-alias host\n+alias guest\n"; plan.Changes[2].Diff != want {
		t.Errorf("the plan's diff for lib/index.ts is\n%s\nwant\n%s", plan.Changes[2].Diff, want)
	}
	sameFiles(t, "after a plan", files(t, dir), before)
	again := owner.Call("code.rename", params{"folder": dir, "symbol": "lib/host.ts:host", "new_name": "guest", "plan": true})
	if a, b := string(first.JSON().Raw("")), string(again.JSON().Raw("")); a != b {
		t.Errorf("the same plan answered\n%s\nand then\n%s", a, b)
	}

	// What a provider refuses is answered as it said it.
	refused := rename(params{"symbol": "lib/host.ts:host", "new_name": "refused"})
	if want := (code.Answer{State: code.Unavailable, Provider: "typescript", Reason: "typescript: nothing may be named refused"}); !same(refused.Answer, want) || refused.Applied || len(refused.Changes) != 0 {
		t.Errorf("a rename the provider refuses answers %+v, want %+v and nothing changed", refused, want)
	}
	// What it says on the lines after the first is why.
	if taken, want := rename(params{"symbol": "lib/host.ts:host", "new_name": "taken"}), `typescript: host.ts:1:5: renaming this def to "taken"; host.ts:4:5: conflicts with def in same block`; taken.Answer.State != code.Unavailable || taken.Answer.Reason != want {
		t.Errorf("a rename to a name that is taken answers %+v, want it unavailable because %s", taken.Answer, want)
	}
	owner.Call("code.rename", params{"folder": dir, "symbol": "lib/host.ts:host", "new_name": ""}).AssertCode(api.CodeBadRequest)
	sameFiles(t, "after a rename that was refused", files(t, dir), before)

	// A file that changed since the plan makes another edit of it.
	edited := before["lib/host.ts"] + "use host\n"
	if err := os.WriteFile(filepath.Join(dir, "lib", "host.ts"), []byte(edited), 0o644); err != nil {
		t.Fatal(err)
	}
	owner.Call("code.rename", params{"folder": dir, "symbol": "lib/host.ts:host", "new_name": "guest", "expect": plan.ID}).AssertCode(api.CodeConflict)
	if got := files(t, dir); got["lib/host.ts"] != edited || got["app/main.ts"] != before["app/main.ts"] {
		t.Errorf("after a rename that was no longer the one planned, the files are %q, want them as they were", got)
	}
	if err := os.WriteFile(filepath.Join(dir, "lib", "host.ts"), []byte(before["lib/host.ts"]), 0o644); err != nil {
		t.Fatal(err)
	}

	done := rename(params{"symbol": "lib/host.ts:host", "new_name": "guest", "expect": plan.ID})
	if !slices.Equal(done.Changes, wantRows) || !done.Applied || done.ID != plan.ID || done.Answer.State != code.Complete {
		t.Errorf("the rename answers %+v, want %+v, applied", done, wantRows)
	}
	after := files(t, dir)
	if want := "import ../lib/index.ts\nimport ../lib/host.ts\n  use guest\nuse Box.open\n"; after["app/main.ts"] != want || after["app/other.ts"] != before["app/other.ts"] {
		t.Errorf("after the rename app/main.ts is %q and app/other.ts %q, want the use renamed and the other host left", after["app/main.ts"], after["app/other.ts"])
	}
	sameFiles(t, "the plan's diff, applied by git", planned(t, packages, plan), after)
}

func TestARenameChangesADocumentInPlace(t *testing.T) {
	t.Parallel()
	dir := repository(t, packages)
	lsptest.Install(t, dir, "typescript-language-server")
	owner := nytetest.New(t).Owner()
	before := files(t, dir)

	document := owner.Watch("documents.open", params{"folder": dir, "path": "app/notes.ts"})
	owner.Call("documents.change", params{
		"folder": dir, "path": "app/notes.ts", "version": document.Next().Decode[int]("version"),
		"changes": []params{{"text": "import ../lib/host.ts\nuse host\n"}},
	}).AssertOK()

	plan := owner.Call("code.rename", params{"folder": dir, "symbol": "lib/host.ts:host", "new_name": "guest", "plan": true}).Decode[renamed]("")
	if want := "diff --git a/app/notes.ts b/app/notes.ts\n--- a/app/notes.ts\n+++ b/app/notes.ts\n@@ -1,2 +1,2 @@\n import ../lib/host.ts\n-use host\n+use guest\n"; len(plan.Changes) != 4 || plan.Changes[1].Diff != want {
		t.Errorf("the plan is %+v, want the unsaved text's diff for app/notes.ts,\n%s", plan.Changes, want)
	}
	done := owner.Call("code.rename", params{"folder": dir, "symbol": "lib/host.ts:host", "new_name": "guest"}).Decode[renamed]("")
	if !done.Applied || len(done.Changes) != 4 || done.Changes[1] != (code.Change{Path: "app/notes.ts", Edits: 1}) {
		t.Errorf("the rename answers %+v, want four files changed, app/notes.ts among them", done)
	}
	held := owner.Call("documents.read", params{"folder": dir, "path": "app/notes.ts"}).Decode[struct {
		Text  string `json:"text"`
		Dirty bool   `json:"dirty"`
	}]("")
	after := files(t, dir)
	if held.Text != "import ../lib/host.ts\nuse guest\n" || !held.Dirty || after["app/notes.ts"] != before["app/notes.ts"] {
		t.Errorf("the document holds %q (dirty %v) and its file %q, want the use renamed in the document, unsaved, and the file as it was", held.Text, held.Dirty, after["app/notes.ts"])
	}
	if after["lib/host.ts"] != "def guest\nclass Box\n  def open\n  def shut\nuse guest\n" {
		t.Errorf("lib/host.ts is %q, want it renamed on disk", after["lib/host.ts"])
	}
}

func TestARenameThatCannotReachEveryUseIsNotAppliedUnlessAsked(t *testing.T) {
	t.Parallel()
	dir := repository(t, map[string]string{
		"one/pyproject.toml": "",
		"one/thing.py":       "def thing\nuse thing\n",
		"two/pyproject.toml": "",
		"two/uses.py":        "import ../one/thing.py\nuse thing\n",
	})
	lsptest.Install(t, dir, "basedpyright-langserver")
	owner := nytetest.New(t).Owner()
	before := files(t, dir)

	partial := owner.Call("code.rename", params{"folder": dir, "symbol": "one/thing.py:thing", "new_name": "item"}).Decode[renamed]("")
	unchecked := []code.Unchecked{{What: "1 file in two", Why: "outside one, the root of pyright", Files: []string{"two/uses.py"}}}
	if partial.Applied || partial.Answer.State != code.Partial || !slices.EqualFunc(partial.Answer.Unchecked, unchecked, code.Unchecked.Same) || !slices.Equal(partial.Changes, []code.Change{{Path: "one/thing.py", Edits: 2}}) {
		t.Errorf("a rename that can't reach a package answers %+v, want it partial, not applied, with the one file it would change", partial)
	}
	sameFiles(t, "after a partial rename", files(t, dir), before)

	forced := owner.Call("code.rename", params{"folder": dir, "symbol": "one/thing.py:thing", "new_name": "item", "partial": true}).Decode[renamed]("")
	if after := files(t, dir); !forced.Applied || forced.Answer.State != code.Partial || after["one/thing.py"] != "def item\nuse item\n" || after["two/uses.py"] != before["two/uses.py"] {
		t.Errorf("a partial rename asked for answers %+v and leaves %q, want it applied to the one package", forced, after)
	}
}

func TestARenameReachesTheFilesAServerAnswersForApart(t *testing.T) {
	t.Parallel()
	dir := repository(t, workspace)
	lsptest.Install(t, dir, "gopls", "NYTE_TEST_LOADS=1")
	owner := nytetest.New(t).Owner()

	plan := owner.Call("code.rename", params{"folder": dir, "symbol": "lib/host.go:host", "new_name": "guest", "plan": true}).Decode[renamed]("")
	done := owner.Call("code.rename", params{"folder": dir, "symbol": "lib/host.go:host", "new_name": "guest", "expect": plan.ID}).Decode[renamed]("")
	want := []code.Change{{Path: "app/main.go", Edits: 1}, {Path: "app/main_foreign.go", Edits: 1}, {Path: "app/main_late.go", Edits: 1}, {Path: "lib/host.go", Edits: 2}}
	if !slices.Equal(done.Changes, want) || !done.Applied || done.Answer.State != code.Complete {
		t.Errorf("the rename answers %+v, want %+v, applied and complete", done, want)
	}
	after := files(t, dir)
	if after["app/main_foreign.go"] != "import ../lib/host.go\nuse guest\n" || after["app/other.go"] != workspace["app/other.go"] {
		t.Errorf("after the rename the file the server didn't load is %q and the other host %q, want the first renamed too", after["app/main_foreign.go"], after["app/other.go"])
	}
	sameFiles(t, "the plan's diff, applied by git", planned(t, workspace, plan), after)
}

func TestTypeScriptAndGoplsRenameAcrossPackagesAndAnUnsavedDocument(t *testing.T) {
	t.Parallel()
	tsc, err := filepath.Abs("../../../node_modules/.bin/tsc")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(tsc); err != nil {
		t.Skip("this checkout has no node_modules/.bin/tsc")
	}
	for _, needed := range []string{"node", "gopls"} {
		if _, err := exec.LookPath(needed); err != nil {
			t.Skipf("this machine has no %s", needed)
		}
	}
	config := `{"compilerOptions": {"strict": true, "module": "esnext", "moduleResolution": "bundler", "allowImportingTsExtensions": true, "noEmit": true}, "include": ["src/**/*.ts"]}` + "\n"
	tree := map[string]string{
		"package.json":       "{\"private\": true}\n",
		"lib/package.json":   "{\"name\": \"lib\"}\n",
		"lib/tsconfig.json":  config,
		"lib/src/host.ts":    "export function makeHost(port: number): number {\n  return port;\n}\n\nexport const first = makeHost(1);\n",
		"lib/src/index.ts":   "export { makeHost } from \"./host.ts\";\n",
		"app/package.json":   "{\"name\": \"app\"}\n",
		"app/tsconfig.json":  config,
		"app/src/main.ts":    "import { makeHost } from \"../../lib/src/index.ts\";\n\nexport const made = makeHost(2);\n",
		"app/src/notes.ts":   "export const note = \"nothing yet\";\n",
		"go.work":            "go 1.24\n\nuse (\n\t./golib\n\t./goapp\n)\n",
		"golib/go.mod":       "module example.com/lib\n\ngo 1.24\n",
		"golib/lib.go":       "package lib\n\ntype Host struct{}\n\nfunc (h *Host) Serve() {}\n\nfunc Run() { new(Host).Serve() }\n",
		"golib/lib_plan9.go": "package lib\n\nfunc onPlan9() { new(Host).Serve() }\n",
		"goapp/go.mod":       "module example.com/app\n\ngo 1.24\n\nrequire example.com/lib v0.0.0\n",
		"goapp/main.go":      "package main\n\nimport \"example.com/lib\"\n\nfunc main() {\n\tvar h lib.Host\n\th.Serve()\n\tlib.Run()\n}\n",
		"goapp/notes.go":     "package main\n\nvar notes = 0\n",
	}
	dir := repository(t, tree)
	lsptest.Install(t, dir, "tsc")
	if err := os.WriteFile(filepath.Join(dir, "node_modules", ".bin", "tsc"), []byte("#!/bin/sh\nexec '"+tsc+"' \"$@\"\n"), 0o755); err != nil {
		t.Fatal(err)
	}
	owner := nytetest.New(t).Owner()
	if status := owner.Call("code.status", params{"folder": dir, "path": "lib/src/host.ts"}).Decode[served](""); len(status.Providers) != 1 || status.Providers[0].State != "ready" {
		t.Skipf("the TypeScript server here doesn't start: %+v", status.Providers)
	}
	before := files(t, dir)

	// A plan changes nothing, and git applies its diff to the same end.
	plans := map[string]renamed{}
	for symbol, name := range map[string]string{"makeHost": "openHost", "Host.Serve": "Listen"} {
		plans[symbol] = owner.Call("code.rename", params{"folder": dir, "symbol": symbol, "new_name": name, "plan": true}).Decode[renamed]("")
	}
	sameFiles(t, "after two plans", files(t, dir), before)
	both := renamed{Changes: slices.Concat(plans["makeHost"].Changes, plans["Host.Serve"].Changes)}

	// Each rename crosses two packages, on disk and in a document.
	unsaved := map[string]string{
		"app/src/notes.ts": "import { makeHost } from \"../../lib/src/host.ts\";\n\nexport const note = makeHost(3);\n",
		"goapp/notes.go":   "package main\n\nimport \"example.com/lib\"\n\nvar notes = (*lib.Host).Serve\n",
	}
	for path, text := range unsaved {
		document := owner.Watch("documents.open", params{"folder": dir, "path": path})
		owner.Call("documents.change", params{"folder": dir, "path": path, "version": document.Next().Decode[int]("version"), "changes": []params{{"text": text}}}).AssertOK()
	}
	for symbol, want := range map[string][]code.Change{
		"makeHost":   {{Path: "app/src/main.ts", Edits: 2}, {Path: "app/src/notes.ts", Edits: 2}, {Path: "lib/src/host.ts", Edits: 2}, {Path: "lib/src/index.ts", Edits: 1}},
		"Host.Serve": {{Path: "goapp/main.go", Edits: 1}, {Path: "goapp/notes.go", Edits: 1}, {Path: "golib/lib.go", Edits: 2}, {Path: "golib/lib_plan9.go", Edits: 1}},
	} {
		name := map[string]string{"makeHost": "openHost", "Host.Serve": "Listen"}[symbol]
		done := owner.Call("code.rename", params{"folder": dir, "symbol": symbol, "new_name": name}).Decode[renamed]("")
		if !slices.Equal(done.Changes, want) || !done.Applied || done.Answer.State != code.Complete {
			t.Errorf("renaming %s answers %+v, want %+v, applied and complete", symbol, done, want)
		}
	}
	after := files(t, dir)
	for path, want := range map[string]string{
		"app/src/notes.ts": "import { openHost } from \"../../lib/src/host.ts\";\n\nexport const note = openHost(3);\n",
		"goapp/notes.go":   "package main\n\nimport \"example.com/lib\"\n\nvar notes = (*lib.Host).Listen\n",
	} {
		held := owner.Call("documents.read", params{"folder": dir, "path": path}).Decode[struct {
			Text  string `json:"text"`
			Dirty bool   `json:"dirty"`
		}]("")
		if held.Text != want || !held.Dirty || after[path] != before[path] {
			t.Errorf("the document %s holds %q (dirty %v) and its file %q, want it renamed in place, unsaved, and the file as it was", path, held.Text, held.Dirty, after[path])
		}
		// The plans were made before the documents changed.
		after[path] = before[path]
	}
	for path, want := range map[string]string{
		"app/src/main.ts":    "import { openHost } from \"../../lib/src/index.ts\";\n\nexport const made = openHost(2);\n",
		"lib/src/index.ts":   "export { openHost } from \"./host.ts\";\n",
		"goapp/main.go":      "package main\n\nimport \"example.com/lib\"\n\nfunc main() {\n\tvar h lib.Host\n\th.Listen()\n\tlib.Run()\n}\n",
		"golib/lib_plan9.go": "package lib\n\nfunc onPlan9() { new(Host).Listen() }\n",
	} {
		if after[path] != want {
			t.Errorf("after the renames %s is\n%s\nwant\n%s", path, after[path], want)
		}
	}
	sameFiles(t, "the plans' diffs, applied by git", planned(t, tree, both), after)

	// A name its provider refuses changes nothing.
	library := owner.Call("code.rename", params{"folder": dir, "path": "golib/lib.go", "line": 7, "column": 14, "new_name": "renew"}).Decode[renamed]("")
	if library.Applied || library.Answer.State != code.Unavailable || library.Answer.Provider != "gopls" || library.Answer.Reason == "" {
		t.Errorf("renaming new, which Go declares, answers %+v, want it unavailable with what gopls said", library)
	}
}
