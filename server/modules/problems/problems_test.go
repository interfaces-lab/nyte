package problems_test

import (
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"syscall"
	"testing"

	"github.com/interfaces-lab/nyte/server/internal/gittest"
	"github.com/interfaces-lab/nyte/server/internal/lsptest"
	"github.com/interfaces-lab/nyte/server/internal/nytetest"
	"github.com/interfaces-lab/nyte/server/internal/nytetest/enginetest"
)

type params = nytetest.Params

func TestMain(m *testing.M) {
	if lsptest.Served() {
		return
	}
	os.Exit(m.Run())
}

type (
	file struct {
		Path     string `json:"path"`
		Problems []struct {
			Diagnostic struct {
				Message string `json:"message"`
			} `json:"diagnostic"`
			During []string `json:"during"`
			Older  bool     `json:"older"`
		} `json:"problems"`
	}
	world struct {
		t      *testing.T
		owner  *nytetest.Client
		engine *enginetest.Engine
		folder string
		chat   string
	}
)

func in(t *testing.T, files map[string]string) *world {
	t.Helper()
	repo := gittest.New(t)
	for name, text := range files {
		path := filepath.Join(repo.Dir, name)
		if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(path, []byte(text), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	repo.Commit("start")
	app := nytetest.New(t)
	w := &world{t: t, owner: app.Trusting(), engine: enginetest.New(app), folder: repo.Dir, chat: nytetest.NewID("chat")}
	w.owner.Call("chats.create", params{"id": w.chat, "folder": w.folder}).AssertOK()
	return w
}

func (w *world) open(path string) int {
	w.t.Helper()
	return w.owner.Watch("documents.open", params{"folder": w.folder, "path": path}).Next().Decode[int]("version")
}

func (w *world) claim() *enginetest.Run {
	w.t.Helper()
	w.owner.Call("chats.send", params{"chat": w.chat, "id": nytetest.NewID("entry"), "text": "go"}).AssertOK()
	return w.engine.Claim()
}

func (w *world) write(path, text string) {
	w.t.Helper()
	if err := os.WriteFile(filepath.Join(w.folder, path), []byte(text), 0o644); err != nil {
		w.t.Fatal(err)
	}
}

// line is a problem as a test names it: its file, its message, and whose run
// it is from.
func (w *world) lines(event *nytetest.JSON) []string {
	lines := []string{}
	for _, f := range event.Decode[[]file]("files") {
		for _, p := range f.Problems {
			line := f.Path + ": " + p.Diagnostic.Message
			if slices.Equal(p.During, []string{w.chat}) {
				line += " | during the run"
			} else if len(p.During) > 0 {
				line += " | during another"
			}
			if p.Older {
				line += ", may be older"
			}
			lines = append(lines, line)
		}
	}
	return lines
}

func (w *world) until(stream *nytetest.Stream, want ...string) {
	w.t.Helper()
	var last []string
	defer func() {
		if w.t.Failed() {
			w.t.Logf("the last event had %q, want %q", last, want)
		}
	}()
	stream.Until(func(event *nytetest.JSON) bool {
		last = w.lines(event)
		return slices.Equal(last, want)
	})
}

func TestAProblemNamesTheRunItAppearedDuringUntilTheRunEnds(t *testing.T) {
	t.Parallel()
	w := in(t, map[string]string{
		".gitignore":   "node_modules\n",
		"package.json": "{}\n",
		"main.ts":      "def greet\nuse old\n",
		"mine.ts":      "def mine\n",
		"other.ts":     "def other\n",
	})
	lsptest.Install(t, w.folder, "typescript-language-server")
	w.open("main.ts")
	version := w.open("mine.ts")
	following := w.owner.Watch("problems.watch", params{"folder": w.folder})
	w.until(following, "main.ts: undefined: old")

	// The run writes a file that is open, and one that isn't, which nothing
	// had checked before.
	run := w.claim()
	w.write("main.ts", "def greet\nuse old\nuse gone\n")
	w.until(following, "main.ts: undefined: old", "main.ts: undefined: gone | during the run")
	w.write("other.ts", "def other\nuse nothing\n")
	during := []string{
		"main.ts: undefined: old", "main.ts: undefined: gone | during the run",
		"other.ts: undefined: nothing | during the run, may be older",
	}
	w.until(following, during...)

	// What the owner types, and then saves, is theirs though the run goes on.
	w.owner.Call("documents.change", params{"folder": w.folder, "path": "mine.ts", "version": version, "origin": "window", "changes": []params{{"text": "def mine\nuse typo\n"}}}).AssertOK()
	typed := slices.Insert(slices.Clone(during), 2, "mine.ts: undefined: typo")
	w.until(following, typed...)
	w.owner.Call("documents.save", params{"folder": w.folder, "path": "mine.ts"}).AssertOK()

	// The run goes on after that: its next mistake is not the owner's.
	w.write("main.ts", "def greet\nuse old\nuse gone\nuse again\n")
	w.until(following, slices.Insert(slices.Clone(typed), 2, "main.ts: undefined: again | during the run")...)

	// What is fixed goes, and what is left is a problem like any other.
	w.write("main.ts", "def greet\nuse old\nuse again\n")
	w.until(following, "main.ts: undefined: old", "main.ts: undefined: again | during the run", "mine.ts: undefined: typo", "other.ts: undefined: nothing | during the run, may be older")
	run.Reply("done")
	run.Finish()
	left := []string{"main.ts: undefined: old", "main.ts: undefined: again", "mine.ts: undefined: typo", "other.ts: undefined: nothing"}
	w.until(following, left...)

	// A later run is not named for it.
	next := w.claim()
	w.write("other.ts", "def other\nuse nothing\nuse fresh\n")
	w.until(following, append(left, "other.ts: undefined: fresh | during the run")...)
	next.Reply("done")
	next.Finish()
}

func TestAFolderFollowedInTheMiddleOfARunHasWhatTheRunWrote(t *testing.T) {
	t.Parallel()
	w := in(t, map[string]string{".gitignore": "node_modules\n", "package.json": "{}\n", "old.ts": "use before\n", "lib.ts": "def lib\n"})
	lsptest.Install(t, w.folder, "typescript-language-server")
	run := w.claim()
	w.write("lib.ts", "def lib\nuse nothing\n")
	w.until(w.owner.Watch("problems.watch", params{"folder": w.folder}), "lib.ts: undefined: nothing | during the run, may be older")
	run.Reply("done")
	run.Finish()
}

func TestAChangeThatBreaksACallerElsewhereIsFromTheRun(t *testing.T) {
	t.Parallel()
	if _, err := exec.LookPath("gopls"); err != nil {
		t.Skip("this machine has no gopls")
	}
	w := in(t, map[string]string{
		"go.mod":         "module example.com/shapes\n\ngo 1.24\n",
		"shape/shape.go": "package shape\n\nfunc Area(w, h int) int { return w * h }\n",
		"cmd/main.go":    "package main\n\nimport \"example.com/shapes/shape\"\n\nfunc main() { println(shape.Area(2, 3)) }\n",
	})
	w.open("cmd/main.go")
	// The file is checked, and clean, before the run.
	if found := w.owner.Watch("language.diagnostics", params{"folder": w.folder, "path": "cmd/main.go"}).Next().Decode[[]any]("diagnostics"); len(found) != 0 {
		t.Fatalf("cmd/main.go starts with %v, want no problem", found)
	}
	following := w.owner.Watch("problems.watch", params{"folder": w.folder})
	w.until(following)
	run := w.claim()
	w.write("shape/shape.go", "package shape\n\nfunc Area(w int) int { return w * w }\n")
	following.Until(func(event *nytetest.JSON) bool {
		files := event.Decode[[]file]("files")
		return len(files) == 1 && files[0].Path == "cmd/main.go" && slices.Equal(files[0].Problems[0].During, []string{w.chat})
	})
	run.Reply("done")
	run.Finish()
}

func TestWhatTheOwnerBreaksDuringARunIsTheirs(t *testing.T) {
	t.Parallel()
	if _, err := exec.LookPath("gopls"); err != nil {
		t.Skip("this machine has no gopls")
	}
	w := in(t, map[string]string{
		"go.mod":         "module example.com/shapes\n\ngo 1.24\n",
		"shape/shape.go": "package shape\n\nfunc Area(w, h int) int { return w * h }\n",
		"cmd/main.go":    "package main\n\nimport \"example.com/shapes/shape\"\n\nfunc main() { println(shape.Area(2, 3)) }\n",
	})
	w.open("cmd/main.go")
	version := w.open("shape/shape.go")
	following := w.owner.Watch("problems.watch", params{"folder": w.folder})
	run := w.claim()
	w.write("shape/more.go", "package shape\n\nvar more = missing\n")
	w.until(following, "shape/more.go: undefined: missing | during the run, may be older")

	// The caller breaks in a file neither the owner nor the run changed, once
	// the owner's text is typed and saved.
	w.owner.Call("documents.change", params{"folder": w.folder, "path": "shape/shape.go", "version": version, "origin": "window", "changes": []params{{"text": "package shape\n\nfunc Area(w int) int { return w * w }\n"}}}).AssertOK()
	w.owner.Call("documents.save", params{"folder": w.folder, "path": "shape/shape.go"}).AssertOK()
	following.Until(func(event *nytetest.JSON) bool {
		files := event.Decode[[]file]("files")
		if files[0].Path != "cmd/main.go" {
			return false
		}
		if during := files[0].Problems[0].During; len(during) > 0 {
			t.Errorf("what the owner broke in cmd/main.go is said to be from %v", during)
		}
		return true
	})
	run.Reply("done")
	run.Finish()
}

func TestAFileWhoseServerFailedIsFollowedOnceOneIsReady(t *testing.T) {
	t.Parallel()
	w := in(t, map[string]string{".gitignore": "node_modules\n", "package.json": "{}\n", "a.ts": "use missing\n"})
	ran := filepath.Join(t.TempDir(), "ran")
	if err := syscall.Mkfifo(ran, 0o600); err != nil {
		t.Fatal(err)
	}
	// Open for both, it waits for no writer, and what is written stays in it.
	started, err := os.OpenFile(ran, os.O_RDWR, 0)
	if err != nil {
		t.Fatal(err)
	}
	defer started.Close()
	command := filepath.Join(w.folder, "node_modules", ".bin", "typescript-language-server")
	if err := os.MkdirAll(filepath.Dir(command), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(command, []byte("#!/bin/sh\necho > '"+ran+"'\nexit 1\n"), 0o755); err != nil {
		t.Fatal(err)
	}
	w.open("a.ts")
	following := w.owner.Watch("problems.watch", params{"folder": w.folder})
	if _, err := started.Read(make([]byte, 1)); err != nil {
		t.Fatal(err)
	}

	lsptest.Install(t, w.folder, "typescript-language-server")
	w.owner.Call("language.request", params{"folder": w.folder, "path": "a.ts", "method": "textDocument/references", "params": params{"textDocument": params{"uri": "file://" + filepath.Join(w.folder, "a.ts")}, "position": params{"line": 0, "character": 5}, "context": params{"includeDeclaration": true}}})
	w.until(following, "a.ts: undefined: missing")
}

func TestAFileIsFollowedAsTheLanguageAssignedToIt(t *testing.T) {
	t.Parallel()
	w := in(t, map[string]string{".gitignore": "node_modules\n", "package.json": "{}\n", "notes.txt": "use missing\n"})
	lsptest.Install(t, w.folder, "typescript-language-server")
	w.open("notes.txt")
	following := w.owner.Watch("problems.watch", params{"folder": w.folder})
	w.until(following)
	w.owner.Call("language.assign", params{"folder": w.folder, "path": "notes.txt", "language": "typescript"}).AssertOK()
	w.until(following, "notes.txt: undefined: missing")
	w.owner.Call("language.assign", params{"folder": w.folder, "path": "notes.txt", "language": "plaintext"}).AssertOK()
	w.until(following)
}
