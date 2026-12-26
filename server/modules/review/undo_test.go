package review_test

import (
	"fmt"
	"maps"
	"math/rand/v2"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/internal/nytetest"
)

func undoIn(app *nytetest.App, folder string, f file, more params) *nytetest.Result {
	at := params{"folder": folder, "path": f.Path, "version": f.Version}
	maps.Copy(at, more)
	return app.Owner().Call("review.undo", at)
}

// ownTrash makes a trash command, and answers with the PATH that has it first.
func ownTrash(t *testing.T) string {
	t.Helper()
	bin, trash := t.TempDir(), t.TempDir()
	if err := os.WriteFile(filepath.Join(bin, "trash"), []byte("#!/bin/sh\nexec /bin/mv \"$1\" '"+trash+"/'\n"), 0o700); err != nil {
		t.Fatal(err)
	}
	return bin + ":" + os.Getenv("PATH")
}

func TestAnUndoTakesTheAgentsLinesAlone(t *testing.T) {
	t.Parallel()

	const base, agents = "a\nb\nc\nd\ne\nf\n", "a\nAGENT\nc\nd\nALSO\nf\n"
	one := params{"edit": params{"start": 1, "end": 2, "at": 1, "text": "AGENT\n"}}
	for name, c := range map[string]struct {
		typed, text, disk string
		lines             params
		left              int
	}{
		"all, nothing unsaved":     {agents, base, base, nil, 0},
		"one, nothing unsaved":     {agents, "a\nb\nc\nd\nALSO\nf\n", "a\nb\nc\nd\nALSO\nf\n", one, 0},
		"another line is unsaved":  {"a\nAGENT\nc\nMINE\nALSO\nf\n", "a\nb\nc\nMINE\ne\nf\n", base, nil, 0},
		"typed right below":        {"a\nAGENT\nmine\nc\nd\nALSO\nf\n", "a\nb\nmine\nc\nd\nALSO\nf\n", "a\nb\nc\nd\nALSO\nf\n", one, 0},
		"typed right above":        {"a\nmine\nAGENT\nc\nd\nALSO\nf\n", "a\nmine\nb\nc\nd\nALSO\nf\n", "a\nb\nc\nd\nALSO\nf\n", one, 0},
		"typed in one of the two":  {"a\nAGENT mine\nc\nd\nALSO\nf\n", "a\nAGENT mine\nc\nd\ne\nf\n", "a\nAGENT\nc\nd\ne\nf\n", nil, 1},
		"typed in the one to undo": {"a\nAGENT mine\nc\nd\nALSO\nf\n", "a\nAGENT mine\nc\nd\nALSO\nf\n", agents, one, 1},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			app, folder := nytetest.New(t), t.TempDir()
			path := filepath.Join(folder, "a.txt")
			if err := os.WriteFile(path, []byte(base), 0o600); err != nil {
				t.Fatal(err)
			}
			report(t, agent(t, app, folder), path, base, agents)
			at := params{"folder": folder, "path": "a.txt"}
			version := 1
			if c.typed != agents {
				version = app.Owner().Call("documents.change", params{"folder": folder, "path": "a.txt", "version": 1, "changes": []params{{"text": c.typed}}}).Decode[int]("version")
			}
			entry := only(t, pending(t, app, folder), "a.txt")

			undoIn(app, folder, entry, params{"document": version + 1}).AssertCode(api.CodeConflict)
			stale := entry
			stale.Version--
			undoIn(app, folder, stale, params{"document": version}).AssertCode(api.CodeConflict)
			for _, gone := range []params{{"start": 1, "end": 2, "at": 1, "text": "OTHER\n"}, {"start": 1, "end": 2, "at": 6, "text": "AGENT\n"}, {"start": 4, "end": 9, "at": 1, "text": "AGENT\n"}} {
				undoIn(app, folder, entry, params{"document": version, "edit": gone}).AssertCode(api.CodeConflict)
			}
			if got := read(t, path); got != agents {
				t.Fatalf("a refused undo left %q", got)
			}

			more := params{"document": version}
			maps.Copy(more, c.lines)
			if left := undoIn(app, folder, entry, more).Decode[struct {
				Left int `json:"left"`
			}]("").Left; left != c.left {
				t.Errorf("%d edits stay, want %d", left, c.left)
			}
			if got := read(t, path); got != c.disk {
				t.Errorf("the file holds %q, want %q", got, c.disk)
			}
			app.Owner().Call("documents.read", at).JSON().Equals("text", c.text)
			if waits := len(pending(t, app, folder)) > 0; waits != (c.disk != base) {
				t.Errorf("review.watch lists the file: %t", waits)
			}
		})
	}
}

func TestAnUndoRemovesAMadeFileOnlyWithNothingElseInIt(t *testing.T) {
	t.Setenv("PATH", ownTrash(t))
	app, folder := nytetest.New(t), t.TempDir()
	path := filepath.Join(folder, "a.txt")
	run := agent(t, app, folder)
	edit(t, run, path, "", "made\n")
	entry := only(t, pending(t, app, folder), "a.txt")
	version := app.Owner().Call("documents.change", params{"folder": folder, "path": "a.txt", "version": 1, "changes": []params{{"text": "made\nmine\n"}}}).Decode[int]("version")

	undoIn(app, folder, entry, params{"document": 1}).AssertCode(api.CodeConflict)
	undoIn(app, folder, entry, params{"document": version}).JSON().Missing("removed").Missing("left")
	app.Owner().Call("documents.read", params{"folder": folder, "path": "a.txt"}).JSON().Equals("text", "mine\n").Equals("dirty", true)
	if got := read(t, path); got != "" {
		t.Errorf("the file holds %q, want nothing of the agent's", got)
	}

	other := filepath.Join(folder, "b.txt")
	edit(t, run, other, "", "made\n")
	for _, f := range pending(t, app, folder) {
		if f.Path == "b.txt" {
			undoIn(app, folder, f, params{"document": 1}).JSON().Equals("removed", true)
		}
	}
	if _, err := os.Stat(other); err == nil {
		t.Error("the file that only the agent's text was in is still there")
	}
}

func TestAnUndoLeavesALineTheOwnerSavedBesideTheAgents(t *testing.T) {
	t.Parallel()

	for name, c := range map[string]struct{ base, agents, saved, want string }{
		"below, in a file the agent made": {"", "made\n", "made\nmine\n", "mine\n"},
		"above, in a file the agent made": {"", "made\n", "mine\nmade\n", "mine\n"},
		"below an edit":                   {"a\nb\nc\n", "a\nAGENT\nc\n", "a\nAGENT\nmine\nc\n", "a\nb\nmine\nc\n"},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			app, folder := nytetest.New(t), t.TempDir()
			path := filepath.Join(folder, "a.txt")
			run := agent(t, app, folder)
			if c.base == "" {
				edit(t, run, path, "", c.agents)
			} else {
				if err := os.WriteFile(path, []byte(c.base), 0o600); err != nil {
					t.Fatal(err)
				}
				report(t, run, path, c.base, c.agents)
			}
			app.Owner().Call("files.write", params{"folder": folder, "path": "a.txt", "text": c.saved}).AssertOK()

			undoIn(app, folder, only(t, pending(t, app, folder), "a.txt"), params{"document": 1}).JSON().Missing("removed").Missing("left")
			if got := read(t, path); got != c.want {
				t.Errorf("the file holds %q, want %q", got, c.want)
			}
			if waits := pending(t, app, folder); len(waits) != 0 {
				t.Errorf("review.watch lists %+v, want nothing", waits)
			}
		})
	}
}

func TestAnUndoLosesNoLineOfTheOwners(t *testing.T) {
	t.Parallel()

	const seed = 5
	random := rand.New(rand.NewPCG(seed, 0))
	app, folder := nytetest.New(t), t.TempDir()
	run := agent(t, app, folder)
	made := 0
	edited := func(lines []string, own string) []string {
		next := append([]string{}, lines...)
		for range 1 + random.IntN(3) {
			at := random.IntN(len(next) + 1)
			gone := min(random.IntN(3), len(next)-at)
			var added []string
			for range random.IntN(3) {
				made++
				added = append(added, fmt.Sprintf("%s %d\n", own, made))
			}
			next = append(append(append([]string{}, next[:at]...), added...), next[at+gone:]...)
		}
		return next
	}
	for round := range 60 {
		name := fmt.Sprintf("%d.txt", round)
		path := filepath.Join(folder, name)
		base := edited(nil, "base")
		agents := edited(base, "agent")
		typed := edited(agents, "mine")
		was, now, text := strings.Join(base, ""), strings.Join(agents, ""), strings.Join(typed, "")
		if was == "" || was == now {
			continue
		}
		if err := os.WriteFile(path, []byte(was), 0o600); err != nil {
			t.Fatal(err)
		}
		report(t, run, path, was, now)
		version := 1
		if text != now {
			version = app.Owner().Call("documents.change", params{"folder": folder, "path": name, "version": 1, "changes": []params{{"text": text}}}).Decode[int]("version")
		}
		var entry file
		for _, f := range pending(t, app, folder) {
			if f.Path == name {
				entry = f
			}
		}
		left := undoIn(app, folder, entry, params{"document": version}).Decode[struct {
			Left int `json:"left"`
		}]("").Left
		after := app.Owner().Call("documents.read", params{"folder": folder, "path": name}).Decode[string]("text")
		disk := read(t, path)
		said := fmt.Sprintf("seed %d, round %d: base %q, file %q, text %q became text %q, file %q, left %d", seed, round, was, now, text, after, disk, left)
		for _, line := range typed {
			if strings.HasPrefix(line, "mine") && !strings.Contains(after, line) {
				t.Fatalf("%s: %q is gone", said, line)
			}
		}
		if strings.Contains(disk, "mine") || left == 0 && (disk != was || strings.Contains(after, "agent")) {
			t.Fatal(said)
		}
	}
}
