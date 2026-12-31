package code_test

import (
	"maps"
	"net/url"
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

// imported is a project where a.ts imports from lib and app imports a.ts.
var imported = map[string]string{
	"package.json": "{}\n",
	"a.ts":         "import lib/b.ts\ndef a\nuse b\n",
	"lib/b.ts":     "def b\n",
	"app/main.ts":  "import ../a.ts\nuse a\n",
}

func TestRelocatingAFileUpdatesWhatRefersToIt(t *testing.T) {
	t.Parallel()
	dir := repository(t, imported)
	lsptest.Install(t, dir, "typescript-language-server", "NYTE_TEST_MOVES=file")
	owner := nytetest.Trusting(t)
	before := files(t, dir)
	relocate := func(with params) *nytetest.Result {
		t.Helper()
		with["folder"], with["path"], with["to"] = dir, "a.ts", "lib/a.ts"
		return owner.Call("code.relocate", with)
	}
	status := owner.Call("code.status", params{"folder": dir, "path": "a.ts"}).Decode[served]("")
	if len(status.Providers) != 1 || !offers(status.Providers[0], "relocate") || slices.Contains(status.Providers[0].Lacks, "relocate") {
		t.Errorf("a provider that says what a move of a file changes is %+v, want relocate among what it offers", status.Providers)
	}

	plan := relocate(params{"plan": true}).Decode[renamed]("")
	wantRows := []code.Change{{Path: "app/main.ts", Edits: 1}, {Path: "lib/a.ts", From: "a.ts", Operation: "move", Edits: 1}}
	answer := code.Answer{State: code.Complete, Provider: "typescript", Checked: "typescript said what refers to a.ts"}
	if !slices.Equal(bare(plan.Changes), wantRows) || plan.Applied || plan.ID == "" || !same(plan.Answer, answer) {
		t.Errorf("the plan is %+v, want rows %+v, not applied, and %+v", plan, wantRows, answer)
	}
	if want := "diff --git a/a.ts b/lib/a.ts\nrename from a.ts\nrename to lib/a.ts\n--- a/a.ts\n+++ b/lib/a.ts\n@@ -1,3 +1,3 @@\n-import lib/b.ts\n+import b.ts\n def a\n use b\n"; len(plan.Changes) == 2 && plan.Changes[1].Diff != want {
		t.Errorf("the plan's diff for the moved file is\n%s\nwant\n%s", plan.Changes[1].Diff, want)
	}
	sameFiles(t, "after a plan", files(t, dir), before)

	// A file that changed since the plan makes another move of it.
	edited := before["app/main.ts"] + "use a\n"
	if err := os.WriteFile(filepath.Join(dir, "app", "main.ts"), []byte(edited), 0o644); err != nil {
		t.Fatal(err)
	}
	relocate(params{"expect": plan.ID}).AssertCode(api.CodeConflict)
	if got := files(t, dir); got["app/main.ts"] != edited || got["a.ts"] != before["a.ts"] {
		t.Errorf("after a move that was no longer the one planned, the files are %q, want them as they were", got)
	}
	if err := os.WriteFile(filepath.Join(dir, "app", "main.ts"), []byte(before["app/main.ts"]), 0o644); err != nil {
		t.Fatal(err)
	}

	done := relocate(params{"expect": plan.ID}).Decode[renamed]("")
	if !slices.Equal(done.Changes, wantRows) || !done.Applied || done.ID != plan.ID || !same(done.Answer, answer) {
		t.Errorf("the move answers %+v, want %+v, applied", done, wantRows)
	}
	after := files(t, dir)
	sameFiles(t, "after the move", after, map[string]string{
		".gitignore":   before[".gitignore"],
		"package.json": before["package.json"],
		"lib/a.ts":     "import b.ts\ndef a\nuse b\n",
		"lib/b.ts":     before["lib/b.ts"],
		"app/main.ts":  "import ../lib/a.ts\nuse a\n",
	})
	sameFiles(t, "the plan's diff, applied by git", planned(t, imported, plan), after)
}

func TestAPlannedRelocateIsMadeWithoutAskingAgainWhileNothingItTouchesChanged(t *testing.T) {
	t.Parallel()
	dir := repository(t, imported)
	asked := filepath.Join(t.TempDir(), "asked")
	lsptest.Install(t, dir, "typescript-language-server", "NYTE_TEST_MOVES=file", "NYTE_TEST_ASKED="+asked)
	owner := nytetest.Trusting(t)

	plan := owner.Call("code.relocate", params{"folder": dir, "path": "a.ts", "to": "lib/a.ts", "plan": true}).Decode[renamed]("")
	done := owner.Call("code.relocate", params{"folder": dir, "path": "a.ts", "to": "lib/a.ts", "expect": plan.ID}).Decode[renamed]("")
	if want := []code.Change{{Path: "app/main.ts", Edits: 1}, {Path: "lib/a.ts", From: "a.ts", Operation: "move", Edits: 1}}; !done.Applied || done.ID != plan.ID || !slices.Equal(done.Changes, want) {
		t.Errorf("the planned move answers %+v, want %+v applied as planned", done, want)
	}
	log, err := os.ReadFile(asked)
	if err != nil {
		t.Fatal(err)
	}
	if n := strings.Count(string(log), "workspace/willRenameFiles "); n != 1 {
		t.Errorf("the server was asked what the move changes %d times, want once: nothing changed between the plan and the move", n)
	}
	sameFiles(t, "after the planned move", files(t, dir), map[string]string{
		".gitignore":   files(t, dir)[".gitignore"],
		"package.json": imported["package.json"],
		"lib/a.ts":     "import b.ts\ndef a\nuse b\n",
		"lib/b.ts":     imported["lib/b.ts"],
		"app/main.ts":  "import ../lib/a.ts\nuse a\n",
	})
}

func TestAPlannedRelocateIsAskedAgainOnceAFileThatCouldReferToItChanged(t *testing.T) {
	t.Parallel()
	onDisk := func(t *testing.T, _ *nytetest.Client, dir, path, text string) {
		t.Helper()
		if err := os.WriteFile(filepath.Join(dir, path), []byte(text), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	unsaved := func(t *testing.T, owner *nytetest.Client, dir, path, text string) {
		t.Helper()
		document := owner.Watch("documents.open", params{"folder": dir, "path": path})
		owner.Call("documents.change", params{"folder": dir, "path": path, "version": document.Next().Decode[int]("version"), "changes": []params{{"text": text}}}).AssertOK()
	}
	for _, tc := range []struct {
		name, path, text string
		write            func(t *testing.T, owner *nytetest.Client, dir, path, text string)
	}{
		{"a file the move changes, edited on disk", "app/main.ts", "import ../a.ts\nuse a\nuse a\n", onDisk},
		{"a file written on disk that refers to it", "app/new.ts", "import ../a.ts\nuse a\n", onDisk},
		{"unsaved text that refers to it, typed into a document", "app/other.ts", "import ../a.ts\nuse a\n", unsaved},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			tree := maps.Clone(imported)
			tree["app/other.ts"] = "def other\n"
			dir := repository(t, tree)
			asked := filepath.Join(t.TempDir(), "asked")
			lsptest.Install(t, dir, "typescript-language-server", "NYTE_TEST_MOVES=file", "NYTE_TEST_ASKED="+asked)
			owner := nytetest.Trusting(t)
			relocate := func(with params) *nytetest.Result {
				t.Helper()
				with["folder"], with["path"], with["to"] = dir, "a.ts", "lib/a.ts"
				return owner.Call("code.relocate", with)
			}

			plan := relocate(params{"plan": true}).Decode[renamed]("")
			tc.write(t, owner, dir, tc.path, tc.text)
			before := files(t, dir)
			relocate(params{"expect": plan.ID}).AssertCode(api.CodeConflict)
			log, err := os.ReadFile(asked)
			if err != nil {
				t.Fatal(err)
			}
			if n := strings.Count(string(log), "workspace/willRenameFiles "); n != 2 {
				t.Errorf("the server was asked what the move changes %d times, want twice: again after %s", n, tc.name)
			}
			sameFiles(t, "after a move that was no longer the one planned", files(t, dir), before)
			if got := owner.Call("documents.read", params{"folder": dir, "path": tc.path}).Decode[string]("text"); got != tc.text {
				t.Errorf("after a move that was no longer the one planned, %s holds %q, want %q", tc.path, got, tc.text)
			}
		})
	}
}

func TestARelocateThatCannotAskAServerChangesNothingUnlessAsked(t *testing.T) {
	t.Parallel()
	for _, tc := range []struct {
		name string
		// serve installs the server in the folder, and answers with its owner.
		serve        func(t *testing.T, dir string) *nytetest.Client
		a            string
		why, because string
	}{
		{
			name: "fails to start",
			serve: func(t *testing.T, dir string) *nytetest.Client {
				t.Helper()
				failing := filepath.Join(dir, "node_modules", ".bin", "typescript-language-server")
				if err := os.MkdirAll(filepath.Dir(failing), 0o755); err != nil {
					t.Fatal(err)
				}
				if err := os.WriteFile(failing, []byte("#!/bin/sh\necho no runtime here >&2\nexit 3\n"), 0o755); err != nil {
					t.Fatal(err)
				}
				return nytetest.Trusting(t)
			},
			a: imported["a.ts"], why: "typescript failed to start: ", because: "no runtime here",
		},
		{
			name: "is not started in a folder that is not trusted",
			serve: func(t *testing.T, dir string) *nytetest.Client {
				t.Helper()
				lsptest.Install(t, dir, "tsgo")
				return nytetest.New(t).Owner()
			},
			a: imported["a.ts"], why: "typescript is not started: ", because: "the folder is not trusted",
		},
		{
			name: "refuses to say what the move changes",
			serve: func(t *testing.T, dir string) *nytetest.Client {
				t.Helper()
				lsptest.Install(t, dir, "typescript-language-server", "NYTE_TEST_MOVES=file")
				return nytetest.Trusting(t)
			},
			a: imported["a.ts"] + "refuse\n", why: "typescript couldn't say what moving a.ts changes: ", because: "the project is still loading",
		},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			tree := maps.Clone(imported)
			tree["a.ts"] = tc.a
			dir := repository(t, tree)
			owner := tc.serve(t, dir)
			before := files(t, dir)
			relocate := func(with params) renamed {
				t.Helper()
				with["folder"], with["path"], with["to"] = dir, "a.ts", "lib/a.ts"
				return owner.Call("code.relocate", with).Decode[renamed]("")
			}

			plan := relocate(params{"plan": true})
			moved := []code.Change{{Path: "lib/a.ts", From: "a.ts", Operation: "move"}}
			if gaps := plan.Answer.Unchecked; len(gaps) != 1 || gaps[0].What != "what refers to a.ts" || !strings.HasPrefix(gaps[0].Why, tc.why) || !strings.Contains(gaps[0].Why, tc.because) {
				t.Fatalf("a move whose server %s answers %+v, want what refers to a.ts unchecked, because %s...%s", tc.name, plan.Answer, tc.why, tc.because)
			}
			partial := relocate(params{})
			if partial.Applied || partial.Answer.State != code.Partial || partial.Answer.Provider != "typescript" || !slices.Equal(partial.Changes, moved) || partial.ID != plan.ID {
				t.Errorf("a move whose server %s answers %+v, want it partial, not applied, with the move as its row and the plan's id", tc.name, partial)
			}
			sameFiles(t, "after a partial move", files(t, dir), before)

			forced := relocate(params{"expect": plan.ID, "partial": true})
			after := files(t, dir)
			if !forced.Applied || forced.Answer.State != code.Partial || after["lib/a.ts"] != before["a.ts"] || after["app/main.ts"] != before["app/main.ts"] {
				t.Errorf("a partial move asked for answers %+v and leaves %q, want a.ts moved as it is and nothing else changed", forced, after)
			}
			if _, err := os.Stat(filepath.Join(dir, "a.ts")); !os.IsNotExist(err) {
				t.Errorf("a.ts is still there (%v)", err)
			}
		})
	}
}

func TestARelocateWhoseEditCannotBeWrittenIsUndone(t *testing.T) {
	t.Parallel()
	dir := repository(t, imported)
	lsptest.Install(t, dir, "typescript-language-server", "NYTE_TEST_MOVES=file")
	owner, before, app := nytetest.Trusting(t), files(t, dir), filepath.Join(dir, "app")
	if err := os.Chmod(app, 0o555); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = os.Chmod(app, 0o755) })

	refused := owner.Call("code.relocate", params{"folder": dir, "path": "a.ts", "to": "lib/a.ts"}).AssertCode(api.CodeConflict).Err()
	if refused == nil || !strings.HasSuffix(refused.Message, "nothing was changed") {
		t.Errorf("the move was refused with %v, want it to say that nothing was changed", refused)
	}
	sameFiles(t, "after a move whose edit failed", files(t, dir), before)
}

func TestARelocateThatNothingRefersToMovesAndSaysSo(t *testing.T) {
	t.Parallel()
	dir := repository(t, map[string]string{"package.json": "{}\n", "alone.ts": "def alone\n"})
	lsptest.Install(t, dir, "typescript-language-server", "NYTE_TEST_MOVES=file")

	done := nytetest.Trusting(t).Call("code.relocate", params{"folder": dir, "path": "alone.ts", "to": "lib/alone.ts"}).Decode[renamed]("")
	want := []code.Change{{Path: "lib/alone.ts", From: "alone.ts", Operation: "move"}}
	if checked := "typescript finds nothing that refers to alone.ts"; !done.Applied || !slices.Equal(done.Changes, want) || done.Answer.State != code.Complete || done.Answer.Checked != checked {
		t.Errorf("moving alone.ts answers %+v, want it moved, complete, and checked %q", done, checked)
	}
	if _, err := os.Stat(filepath.Join(dir, "lib", "alone.ts")); err != nil {
		t.Errorf("lib/alone.ts is not there after the move: %v", err)
	}
}

func TestARelocateDoesNotWaitForAServerThatIsNotInstalled(t *testing.T) {
	dir := tree(t, map[string]string{"use.py": "def use\n"})
	// A move asks git about the folder, so git alone is on the PATH.
	git, err := exec.LookPath("git")
	if err != nil {
		t.Fatal(err)
	}
	bin := t.TempDir()
	if err := os.Symlink(git, filepath.Join(bin, "git")); err != nil {
		t.Fatal(err)
	}
	t.Setenv("PATH", bin)
	done := nytetest.Trusting(t).Call("code.relocate", params{"folder": dir, "path": "use.py", "to": "py/use.py"}).Decode[renamed]("")
	want := code.Answer{State: code.Complete, Provider: "pyright", Checked: "pyright is not installed, so nothing was updated: install basedpyright-langserver or pyright-langserver"}
	if !done.Applied || !same(done.Answer, want) {
		t.Errorf("moving a file whose server isn't installed answers %+v, want it moved and %+v", done, want)
	}
	if _, err := os.Stat(filepath.Join(dir, "py", "use.py")); err != nil {
		t.Errorf("py/use.py is not there after the move: %v", err)
	}
}

func TestRelocatingAFolderUpdatesWhatRefersToItWhereItsServerTakesFolders(t *testing.T) {
	t.Parallel()
	tree := map[string]string{
		"package.json": "{}\n",
		"lib/b.ts":     "def b\n",
		"lib/c.ts":     "import b.ts\nuse b\n",
		"app/main.ts":  "import ../lib/b.ts\nuse b\n",
	}
	moved := []code.Change{{Path: "src/b.ts", From: "lib/b.ts", Operation: "move"}, {Path: "src/c.ts", From: "lib/c.ts", Operation: "move"}}
	for _, tc := range []struct {
		moves, main, checked string
		rows                 []code.Change
	}{
		{"file,folder", "import ../src/b.ts\nuse b\n", "typescript said what refers to lib", append([]code.Change{{Path: "app/main.ts", Edits: 1}}, moved...)},
		{"file", tree["app/main.ts"], "typescript does not handle moving lib: what refers to it stays as it is", moved},
	} {
		dir := repository(t, tree)
		lsptest.Install(t, dir, "typescript-language-server", "NYTE_TEST_MOVES="+tc.moves)
		done := nytetest.Trusting(t).Call("code.relocate", params{"folder": dir, "path": "lib", "to": "src"}).Decode[renamed]("")
		if !done.Applied || !slices.Equal(done.Changes, tc.rows) || done.Answer.State != code.Complete || done.Answer.Checked != tc.checked {
			t.Errorf("moving a folder with a server that takes %s answers %+v, want rows %+v, applied, complete, and checked %q", tc.moves, done, tc.rows, tc.checked)
		}
		after := files(t, dir)
		if after["app/main.ts"] != tc.main || after["src/c.ts"] != tree["lib/c.ts"] || after["src/b.ts"] != tree["lib/b.ts"] {
			t.Errorf("after moving a folder with a server that takes %s the files are %q, want app/main.ts %q and the folder's files as they were", tc.moves, after, tc.main)
		}
	}
}

func TestRelocatingAFolderWatchesNoFolderButTheOneItIsIn(t *testing.T) {
	// A watch keeps its cookies in a folder of its own in TMPDIR.
	temporary := t.TempDir()
	t.Setenv("TMPDIR", temporary)
	watches := func() int {
		t.Helper()
		found, err := filepath.Glob(filepath.Join(temporary, "nyte-fsevents-*"))
		if err != nil {
			t.Fatal(err)
		}
		return len(found)
	}
	dir := repository(t, map[string]string{"package.json": "{}\n", "lib/b.ts": "def b\n", "lib/c.ts": "import b.ts\nuse b\n", "app/main.ts": "import ../lib/b.ts\nuse b\n"})
	lsptest.Install(t, dir, "typescript-language-server", "NYTE_TEST_MOVES=file,folder")
	owner := nytetest.Trusting(t)
	owner.Call("code.status", params{"folder": dir, "path": "lib/b.ts"}).AssertOK()
	before := watches()

	plan := owner.Call("code.relocate", params{"folder": dir, "path": "lib", "to": "src", "plan": true}).Decode[renamed]("")
	if want := []code.Change{{Path: "app/main.ts", Edits: 1}, {Path: "src/b.ts", From: "lib/b.ts", Operation: "move"}, {Path: "src/c.ts", From: "lib/c.ts", Operation: "move"}}; !slices.Equal(bare(plan.Changes), want) {
		t.Errorf("the plan to move lib has rows %+v, want %+v", plan.Changes, want)
	}
	if after := watches(); after != before {
		t.Errorf("planning to move lib took the watches from %d to %d, want the folder's own watch to list it", before, after)
	}
}

func TestARelocatedFileTakesItsUnsavedTextAlong(t *testing.T) {
	t.Parallel()
	tree := maps.Clone(imported)
	tree["notes.txt"] = "words\n"
	dir := repository(t, tree)
	lsptest.Install(t, dir, "typescript-language-server", "NYTE_TEST_MOVES=file")
	owner := nytetest.Trusting(t)
	before := files(t, dir)
	type held struct {
		Text  string `json:"text"`
		Dirty bool   `json:"dirty"`
	}

	for _, tc := range []struct {
		name, path, to, typed, moved, checked string
		rows                                  []code.Change
	}{
		{
			name: "a file no server is asked about", path: "notes.txt", to: "docs/notes.txt",
			typed: "words, unsaved\n", moved: "words, unsaved\n",
			checked: "no language server serves notes.txt: nothing to update",
			rows:    []code.Change{{Path: "docs/notes.txt", From: "notes.txt", Operation: "move"}},
		},
		{
			name: "a file its server is shown unsaved", path: "a.ts", to: "lib/a.ts",
			typed: "import lib/b.ts\ndef a\nuse b\nuse b, unsaved\n", moved: "import b.ts\ndef a\nuse b\nuse b, unsaved\n",
			checked: "typescript said what refers to a.ts",
			rows:    []code.Change{{Path: "app/main.ts", Edits: 1}, {Path: "lib/a.ts", From: "a.ts", Operation: "move", Edits: 1}},
		},
	} {
		document := owner.Watch("documents.open", params{"folder": dir, "path": tc.path})
		owner.Call("documents.change", params{"folder": dir, "path": tc.path, "version": document.Next().Decode[int]("version"), "changes": []params{{"text": tc.typed}}}).AssertOK()

		done := owner.Call("code.relocate", params{"folder": dir, "path": tc.path, "to": tc.to}).Decode[renamed]("")
		if !done.Applied || !slices.Equal(done.Changes, tc.rows) || done.Answer.State != code.Complete || done.Answer.Checked != tc.checked {
			t.Errorf("moving %s answers %+v, want rows %+v, applied, complete, and checked %q", tc.name, done, tc.rows, tc.checked)
		}
		got := owner.Call("documents.read", params{"folder": dir, "path": tc.to}).Decode[held]("")
		if want := (held{Text: tc.moved, Dirty: true}); got != want {
			t.Errorf("after moving %s its document at %s holds %+v, want %+v", tc.name, tc.to, got, want)
		}
		if after := files(t, dir); after[tc.to] != before[tc.path] {
			t.Errorf("after moving %s, %s on disk is %q, want the saved text as it was", tc.name, tc.to, after[tc.to])
		}
	}
}

func TestWhatCannotMoveIsRefusedAndNothingChanges(t *testing.T) {
	t.Parallel()
	dir := repository(t, map[string]string{"package.json": "{}\n", "a.ts": "def a\n", "b.ts": "import a.ts\nuse a\n", "lib/a.ts": "def other\n"})
	lsptest.Install(t, dir, "typescript-language-server", "NYTE_TEST_MOVES=file")
	owner := nytetest.Trusting(t)
	before := files(t, dir)

	for _, tc := range []struct {
		path, to string
		code     api.Code
	}{
		{"a.ts", "lib/a.ts", api.CodeConflict},
		{"gone.ts", "lib/gone.ts", api.CodeNotFound},
		{"a.ts", "../a.ts", api.CodeBadRequest},
		{"../a.ts", "a.ts", api.CodeBadRequest},
	} {
		for _, plan := range []bool{true, false} {
			owner.Call("code.relocate", params{"folder": dir, "path": tc.path, "to": tc.to, "plan": plan}).AssertCode(tc.code)
		}
	}
	sameFiles(t, "after moves that were refused", files(t, dir), before)
}

func TestTypeScriptRelocatesAFileAndUpdatesItsImports(t *testing.T) {
	t.Parallel()
	tree := map[string]string{
		"package.json":  "{\"private\": true}\n",
		"tsconfig.json": `{"compilerOptions": {"strict": true, "module": "esnext", "moduleResolution": "bundler", "allowImportingTsExtensions": true, "noEmit": true}, "include": ["src/**/*.ts"]}` + "\n",
		"src/host.ts":   "import { port } from \"./port.ts\";\n\nexport function makeHost(): number {\n  return port;\n}\n",
		"src/port.ts":   "export const port = 1;\n",
		"src/main.ts":   "import { makeHost } from \"./host.ts\";\n\nexport const made = makeHost();\n",
	}
	dir := typescriptProject(t, tree)
	owner := nytetest.Trusting(t)
	typescriptReady(t, owner.Call("code.status", params{"folder": dir, "path": "src/host.ts"}).Decode[served](""))

	plan := owner.Call("code.relocate", params{"folder": dir, "path": "src/host.ts", "to": "src/server/host.ts", "plan": true}).Decode[renamed]("")
	done := owner.Call("code.relocate", params{"folder": dir, "path": "src/host.ts", "to": "src/server/host.ts", "expect": plan.ID}).Decode[renamed]("")
	want := []code.Change{{Path: "src/main.ts", Edits: 1}, {Path: "src/server/host.ts", From: "src/host.ts", Operation: "move", Edits: 1}}
	if !done.Applied || !slices.Equal(done.Changes, want) || done.Answer.State != code.Complete || done.Answer.Provider != "typescript" {
		t.Errorf("tsc moving a file answers %+v, want %+v, applied and complete", done, want)
	}
	after := files(t, dir)
	if after["src/main.ts"] != "import { makeHost } from \"./server/host.ts\";\n\nexport const made = makeHost();\n" || !strings.HasPrefix(after["src/server/host.ts"], "import { port } from \"../port.ts\";\n") {
		t.Errorf("after tsc moved src/host.ts the files are %q, want both imports to follow it", after)
	}
	sameFiles(t, "the plan's diff, applied by git", planned(t, tree, plan), after)
}

func TestARelocateTellsAServerOfItByWhereTheFileWas(t *testing.T) {
	t.Parallel()
	dir := repository(t, map[string]string{"package.json": "{}\n", "notes.ts": "def notes\n", "draft.txt": "words\n", "stays.ts": "def stays\n"})
	asked := filepath.Join(t.TempDir(), "asked")
	lsptest.Install(t, dir, "typescript-language-server", "NYTE_TEST_MOVES='file:**/*.ts'", "NYTE_TEST_ASKED="+asked)
	owner := nytetest.Trusting(t)
	told := func() []string {
		t.Helper()
		owner.Call("language.request", params{"folder": dir, "path": "stays.ts", "method": "workspace/symbol", "params": params{"query": ""}}).AssertOK()
		log, err := os.ReadFile(asked)
		if err != nil {
			t.Fatal(err)
		}
		var moves []string
		for line := range strings.Lines(string(log)) {
			if moved, ok := strings.CutPrefix(line, "workspace/didRenameFiles "); ok {
				moves = append(moves, strings.TrimSpace(moved))
			}
		}
		return moves
	}
	uri := func(path string) string { return (&url.URL{Scheme: "file", Path: filepath.Join(dir, path)}).String() }

	// Its filter takes notes.ts where it was, and draft.ts only where it goes.
	owner.Call("code.relocate", params{"folder": dir, "path": "notes.ts", "to": "notes.txt"}).AssertOK()
	want := []string{uri("notes.ts") + " " + uri("notes.txt")}
	if moves := told(); !slices.Equal(moves, want) {
		t.Errorf("after notes.ts moved to notes.txt the server was told of %q, want %q: its filter takes notes.ts", moves, want)
	}
	owner.Call("code.relocate", params{"folder": dir, "path": "draft.txt", "to": "draft.ts"}).AssertOK()
	if moves := told(); !slices.Equal(moves, want) {
		t.Errorf("after draft.txt moved to draft.ts the server was told of %q, want still %q: its filter does not take draft.txt", moves, want)
	}
}

// bare is the rows of a plan without their diffs.
func bare(changes []code.Change) []code.Change {
	rows := slices.Clone(changes)
	for i := range rows {
		rows[i].Diff = ""
	}
	return rows
}
