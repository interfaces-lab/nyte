package review_test

import (
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/internal/gittest"
	"github.com/interfaces-lab/nyte/server/internal/nytetest"
	"github.com/interfaces-lab/nyte/server/internal/nytetest/enginetest"
)

type params = nytetest.Params

type file struct {
	Path     string   `json:"path"`
	Base     *string  `json:"base"`
	TooLarge bool     `json:"too_large"`
	Created  bool     `json:"created"`
	Chats    []string `json:"chats"`
	Version  int64    `json:"version"`
}

type view struct {
	Files []file `json:"files"`
}

func lines(changed map[int]string) string {
	var b strings.Builder
	for i := range 10 {
		line, ok := changed[i+1]
		if !ok {
			line = "line " + string(rune('0'+i))
		}
		b.WriteString(line + "\n")
	}
	return b.String()
}

func agent(t *testing.T, app *nytetest.App, folder string) *enginetest.Run {
	t.Helper()
	chat := nytetest.NewID("chat")
	app.Owner().Call("chats.create", params{"id": chat, "folder": folder}).AssertOK()
	app.Owner().Call("chats.send", params{"chat": chat, "id": nytetest.NewID("entry"), "text": "go"}).AssertOK()
	return enginetest.New(app).Claim()
}

func edit(t *testing.T, run *enginetest.Run, path, old, replacement string) {
	t.Helper()
	call := nytetest.NewID("call")
	run.Append(enginetest.ToolCall(call, "edit", params{"path": path, "old": old, "new": replacement})).AssertOK()
	run.Call("tools.call", params{"call": call}).AssertOK()
}

func report(t *testing.T, run *enginetest.Run, path, was, now string) {
	t.Helper()
	call := nytetest.NewID("call")
	run.Append(enginetest.ToolCall(call, "write", params{"path": path})).AssertOK()
	if err := os.WriteFile(path, []byte(now), 0o600); err != nil {
		t.Fatal(err)
	}
	run.Call("runs.result", params{
		"call":  call,
		"text":  "done",
		"edits": []params{{"path": path, "old_text": was, "new_text": now}},
	}).AssertOK()
}

func pending(t *testing.T, app *nytetest.App, folder string) []file {
	t.Helper()
	return app.Owner().First("review.watch", params{"folder": folder}).Decode[view]("").Files
}

func only(t *testing.T, files []file, path string) file {
	t.Helper()
	if len(files) != 1 || files[0].Path != path {
		t.Fatalf("review.watch lists %+v, want %s alone", files, path)
	}
	return files[0]
}

func read(t *testing.T, path string) string {
	t.Helper()
	data, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	return string(data)
}

func TestAnAgentsChangesWaitAgainstTheTextBeforeTheFirst(t *testing.T) {
	t.Parallel()
	app := nytetest.New(t)
	repo := gittest.New(t)
	repo.Write("src/notes.txt", lines(nil))
	repo.Commit("first")
	notes := filepath.Join(repo.Dir, "src", "notes.txt")

	following := app.Owner().Watch("review.watch", params{"folder": repo.Dir})
	defer following.Cancel()
	if first := following.Next().Decode[view]("").Files; len(first) != 0 {
		t.Fatalf("review.watch starts with %+v before any agent wrote", first)
	}

	run := agent(t, app, repo.Dir)
	edit(t, run, notes, "line 1\n", "agent 1\n")

	written := only(t, following.Next().Decode[view]("").Files, "src/notes.txt")
	if written.Base == nil || *written.Base != lines(nil) || written.Created || !slices.Equal(written.Chats, []string{run.Chat}) {
		t.Fatalf("after the edit tool review.watch sends %+v, want the text before it as base and the chat %s", written, run.Chat)
	}

	report(t, run, notes, lines(map[int]string{2: "agent 1"}), lines(map[int]string{2: "agent 1", 5: "agent 4"}))
	if same := only(t, pending(t, app, repo.Dir), "src/notes.txt"); same.Version != written.Version || *same.Base != lines(nil) {
		t.Errorf("a second write of the same chat made the entry %+v, want it as it was", same)
	}

	other := agent(t, app, repo.Dir)
	report(t, other, notes, lines(map[int]string{2: "agent 1", 5: "agent 4"}), lines(map[int]string{2: "agent 1", 5: "agent 4", 9: "agent 8"}))

	again := only(t, following.Next().Decode[view]("").Files, "src/notes.txt")
	if again.Base == nil || *again.Base != lines(nil) || again.Version <= written.Version || !slices.Equal(again.Chats, []string{run.Chat, other.Chat}) {
		t.Errorf("after another chat's write review.watch sends %+v, want the first base kept, both chats oldest first and a newer version than %d", again, written.Version)
	}
	if sub := pending(t, app, filepath.Join(repo.Dir, "src")); len(sub) != 1 || sub[0].Path != "notes.txt" {
		t.Errorf("review.watch of the file's own folder lists %+v, want notes.txt", sub)
	}
	if outside := pending(t, app, filepath.Join(repo.Dir, "lib")); len(outside) != 0 {
		t.Errorf("review.watch of a folder beside the file lists %+v", outside)
	}

	report(t, other, notes, lines(map[int]string{2: "agent 1", 5: "agent 4", 9: "agent 8"}), lines(nil))
	if left := following.Next().Decode[view]("").Files; len(left) != 0 {
		t.Errorf("an agent that put the file back as it was leaves %+v waiting", left)
	}
}

func TestAFileAnAgentMadeHasNoBaseAndGoesWithItsFile(t *testing.T) {
	bin, trashed := t.TempDir(), t.TempDir()
	if err := os.WriteFile(filepath.Join(bin, "trash"), []byte("#!/bin/sh\nexec mv \"$@\" "+trashed+"\n"), 0o755); err != nil {
		t.Fatal(err)
	}
	t.Setenv("PATH", bin+string(os.PathListSeparator)+os.Getenv("PATH"))

	app := nytetest.New(t)
	repo := gittest.New(t)
	repo.Write("kept.txt", "kept\n")
	repo.Commit("first")

	run := agent(t, app, repo.Dir)
	edit(t, run, filepath.Join(repo.Dir, "made.txt"), "", "made\n")

	made := only(t, pending(t, app, repo.Dir), "made.txt")
	if !made.Created || made.Base != nil {
		t.Fatalf("a file the edit tool made reads %+v, want created with no base", made)
	}

	app.Owner().Call("files.move", params{"folder": repo.Dir, "from": "made.txt", "to": "new/moved.txt"}).AssertOK()
	moved := only(t, pending(t, app, repo.Dir), "new/moved.txt")
	if !moved.Created || moved.Base != nil {
		t.Errorf("the moved file reads %+v, want created with no base", moved)
	}

	app.Owner().Call("files.remove", params{"folder": repo.Dir, "paths": []string{"new"}}).AssertOK()
	if left := pending(t, app, repo.Dir); len(left) != 0 {
		t.Errorf("removing the folder of a file an agent made leaves %+v waiting", left)
	}
}

func TestKeepingTakesTheBaseItIsGiven(t *testing.T) {
	t.Parallel()
	app := nytetest.New(t)
	repo := gittest.New(t)
	repo.Write("notes.txt", lines(nil))
	repo.Commit("first")
	notes := filepath.Join(repo.Dir, "notes.txt")

	app.Owner().Call("review.keep", params{"folder": repo.Dir, "path": "notes.txt", "version": 1}).AssertCode(api.CodeNotFound)

	run := agent(t, app, repo.Dir)
	report(t, run, notes, lines(nil), lines(map[int]string{2: "agent 1", 9: "agent 8"}))
	before := only(t, pending(t, app, repo.Dir), "notes.txt")

	app.Owner().Call("review.keep", params{"folder": repo.Dir, "path": "notes.txt", "version": before.Version - 1}).AssertCode(api.CodeConflict)
	app.Owner().Call("review.keep", params{"folder": repo.Dir, "path": "../notes.txt", "version": before.Version}).AssertCode(api.CodeBadRequest)
	if still := only(t, pending(t, app, repo.Dir), "notes.txt"); still.Version != before.Version || *still.Base != lines(nil) {
		t.Fatalf("a refused keep changed the entry to %+v", still)
	}

	half := lines(map[int]string{2: "agent 1"})
	kept := app.Owner().Call("review.keep", params{"folder": repo.Dir, "path": "notes.txt", "version": before.Version, "base": half}).Decode[int64]("version")
	after := only(t, pending(t, app, repo.Dir), "notes.txt")
	if after.Base == nil || *after.Base != half || after.Version != kept || kept <= before.Version {
		t.Fatalf("after keeping one hunk the entry is %+v, answered version %d; want base with that hunk and a newer version than %d", after, kept, before.Version)
	}

	app.Owner().Call("review.keep", params{"folder": repo.Dir, "path": "notes.txt", "version": after.Version}).JSON().Missing("version")
	if left := pending(t, app, repo.Dir); len(left) != 0 {
		t.Errorf("keeping everything leaves %+v waiting", left)
	}
	if got := read(t, notes); got != lines(map[int]string{2: "agent 1", 9: "agent 8"}) {
		t.Errorf("keeping changed the file to %q", got)
	}

	report(t, run, notes, read(t, notes), lines(nil))
	both := lines(map[int]string{2: "agent 1", 9: "agent 8"})
	if back := only(t, pending(t, app, repo.Dir), "notes.txt"); back.Base == nil || *back.Base != both {
		t.Fatalf("an agent's write after a keep waits against %+v, want the kept text", back)
	}
	app.Owner().Call("review.keep_all", params{"folder": repo.Dir}).JSON().Equals("kept", 1)
	if left := pending(t, app, repo.Dir); len(left) != 0 {
		t.Errorf("review.keep_all leaves %+v waiting", left)
	}
}

func TestTheOwnersSavesAreFoldedIntoTheBase(t *testing.T) {
	t.Parallel()
	app := nytetest.New(t)
	repo := gittest.New(t)
	repo.Write("notes.txt", lines(nil))
	repo.Commit("first")
	notes := filepath.Join(repo.Dir, "notes.txt")

	run := agent(t, app, repo.Dir)
	edit(t, run, notes, "line 1\n", "agent 1\n")
	first := only(t, pending(t, app, repo.Dir), "notes.txt")

	app.Owner().Call("files.write", params{"folder": repo.Dir, "path": "notes.txt", "text": lines(map[int]string{2: "agent 1", 9: "owner 8"})}).AssertOK()

	saved := only(t, pending(t, app, repo.Dir), "notes.txt")
	want := lines(map[int]string{9: "owner 8"})
	if saved.Base == nil || *saved.Base != want || saved.Version <= first.Version {
		t.Fatalf("after the owner's write far from the agent's change the base is %+v, want %q, so only the agent's line waits", saved, want)
	}

	app.Owner().Call("files.write", params{"folder": repo.Dir, "path": "notes.txt", "text": lines(map[int]string{2: "owner 1", 9: "owner 8"})}).AssertOK()
	if keptBase := only(t, pending(t, app, repo.Dir), "notes.txt"); keptBase.Base == nil || *keptBase.Base != want {
		t.Fatalf("after the owner rewrote the agent's line the base is %+v, want %q", keptBase, want)
	}

	opened := app.Owner().Call("documents.read", params{"folder": repo.Dir, "path": "notes.txt"}).Decode[int]("version")
	app.Owner().Call("documents.change", params{"folder": repo.Dir, "path": "notes.txt", "version": opened, "changes": []params{{"text": want}}}).AssertOK()
	app.Owner().Call("documents.save", params{"folder": repo.Dir, "path": "notes.txt"}).AssertOK()

	if left := pending(t, app, repo.Dir); len(left) != 0 {
		t.Errorf("putting the agent's line back as the base has it and saving leaves %+v waiting", left)
	}
	if got := read(t, notes); got != want {
		t.Errorf("the file holds %q after the save", got)
	}
}

func TestAnUndoThatBringsAnAgentsEditBackBringsItsReviewBack(t *testing.T) {
	t.Parallel()
	app := nytetest.New(t)
	folder := t.TempDir()
	path := filepath.Join(folder, "a.txt")
	before, both, first := lines(nil), lines(map[int]string{2: "AGENT", 8: "ALSO"}), lines(map[int]string{2: "AGENT"})
	if err := os.WriteFile(path, []byte(before), 0o600); err != nil {
		t.Fatal(err)
	}
	report(t, agent(t, app, folder), path, before, both)
	save := func(text string) {
		t.Helper()
		app.Owner().Call("files.write", params{"folder": folder, "path": "a.txt", "text": text}).AssertOK()
	}

	save(first)
	save(before)
	if left := pending(t, app, folder); len(left) != 0 {
		t.Fatalf("with every edit undone, review.watch lists %+v, want nothing", left)
	}

	save(first)
	if back := only(t, pending(t, app, folder), "a.txt"); back.Base == nil || *back.Base != before {
		t.Errorf("after one edit came back the base is %v, want the text from before the agent", back.Base)
	}
	save(both)
	back := only(t, pending(t, app, folder), "a.txt")
	if back.Base == nil || *back.Base != before {
		t.Errorf("after both edits came back the base is %v, want the text from before the agent", back.Base)
	}

	app.Owner().Call("review.keep", params{"folder": folder, "path": "a.txt", "version": back.Version}).AssertOK()
	save(first)
	save(both)
	if left := pending(t, app, folder); len(left) != 0 {
		t.Errorf("after the owner kept the edits, review.watch lists %+v, want nothing", left)
	}
}

func TestTheLedgerOutlivesTheServer(t *testing.T) {
	t.Parallel()
	app := nytetest.New(t)
	repo := gittest.New(t)
	repo.Write("notes.txt", lines(nil))
	repo.Commit("first")

	run := agent(t, app, repo.Dir)
	edit(t, run, filepath.Join(repo.Dir, "notes.txt"), "line 1\n", "agent 1\n")
	before := only(t, pending(t, app, repo.Dir), "notes.txt")

	app.Restart()

	after := only(t, pending(t, app, repo.Dir), "notes.txt")
	if after.Version != before.Version || after.Base == nil || *after.Base != lines(nil) || !slices.Equal(after.Chats, before.Chats) {
		t.Fatalf("after a restart the entry is %+v, want %+v", after, before)
	}
	kept := app.Owner().Call("review.keep", params{"folder": repo.Dir, "path": "notes.txt", "version": after.Version, "base": lines(map[int]string{5: "x"})}).Decode[int64]("version")
	if kept <= after.Version {
		t.Errorf("a keep after the restart answered version %d, want one newer than %d", kept, after.Version)
	}
}
