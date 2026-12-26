package workspace_test

import (
	"errors"
	"fmt"
	"io/fs"
	"math/rand/v2"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/internal/gittest"
	"github.com/interfaces-lab/nyte/server/internal/nytetest"
	"github.com/interfaces-lab/nyte/server/workspace"
)

func typeIn(app *nytetest.App, folder, path, text string) {
	app.Owner().Call("documents.change", params{"folder": folder, "path": path, "version": 1, "changes": []params{{"text": text}}}).AssertOK()
}

func readIn(app *nytetest.App, folder, path string) *nytetest.JSON {
	return app.Owner().Call("documents.read", params{"folder": folder, "path": path}).JSON()
}

func putIn(t *testing.T, folder, path, text string) {
	t.Helper()

	file := filepath.Join(folder, path)
	if err := errors.Join(os.MkdirAll(filepath.Dir(file), 0o700), os.WriteFile(file, []byte(text), 0o600)); err != nil {
		t.Fatal(err)
	}
}

func keptIn(t *testing.T, app *nytetest.App) []string {
	t.Helper()

	files, err := filepath.Glob(filepath.Join(app.Home(), "workspace", "unsaved", "*"))
	if err != nil {
		t.Fatal(err)
	}
	hidden, err := filepath.Glob(filepath.Join(app.Home(), "workspace", "unsaved", ".*"))
	if err != nil {
		t.Fatal(err)
	}
	return append(files, hidden...)
}

func TestUnsavedTextIsThereAgainAfterARestart(t *testing.T) {
	t.Parallel()

	app, dir := nytetest.New(t), realTempDir(t)
	for _, path := range []string{"same.txt", "changed.txt", "gone.txt", "there.txt", "binary.txt", "saved.txt", "dropped.txt"} {
		putIn(t, dir, path, "one\n")
		typeIn(app, dir, path, "one\ntyped é\r\n")
	}
	typeIn(app, dir, "new.txt", "new")
	putIn(t, dir, "lost/deep/a.txt", "one\n")
	typeIn(app, filepath.Join(dir, "lost", "deep"), "a.txt", "one\ntyped é\r\n")
	app.Owner().Call("documents.save", params{"folder": dir, "path": "saved.txt"}).AssertOK()
	app.Owner().Call("documents.reload", params{"folder": dir, "path": "dropped.txt"}).AssertOK()

	app.Close()
	kept := keptIn(t, app)
	if len(kept) != 7 {
		t.Errorf("the stopped server left %d files of unsaved text, want 7: %v", len(kept), kept)
	}
	for _, file := range append(kept, filepath.Dir(kept[0])) {
		info, err := os.Stat(file)
		if err != nil {
			t.Fatal(err)
		}
		if info.Mode().Perm()&0o077 != 0 {
			t.Errorf("%s has mode %v, want it for its owner alone", file, info.Mode())
		}
	}
	putIn(t, dir, "changed.txt", "one\nagent\n")
	putIn(t, dir, "there.txt", "one\ntyped é\r\n")
	putIn(t, dir, "binary.txt", "\x00\x01")
	if err := errors.Join(os.Remove(filepath.Join(dir, "gone.txt")), os.RemoveAll(filepath.Join(dir, "lost"))); err != nil {
		t.Fatal(err)
	}
	app.Restart()

	const typed = "one\ntyped é\r\n"
	readIn(app, dir, "same.txt").Equals("text", typed).Equals("dirty", true).Missing("conflict")
	readIn(app, dir, "changed.txt").Equals("text", typed).Equals("dirty", true).Equals("conflict", true)
	readIn(app, dir, "gone.txt").Equals("text", typed).Equals("dirty", true).Equals("disk", "absent")
	readIn(app, dir, "lost/deep/a.txt").Equals("text", typed).Equals("disk", "absent")
	readIn(app, dir, "new.txt").Equals("text", "new").Equals("dirty", true).Missing("conflict")
	readIn(app, dir, "there.txt").Equals("text", typed).Missing("dirty")
	readIn(app, dir, "saved.txt").Missing("dirty")
	readIn(app, dir, "dropped.txt").Equals("text", "one\n").Missing("dirty")
	readIn(app, dir, "binary.txt").Equals("text", typed).Equals("dirty", true).Equals("unreadable", "binary.txt is a binary file, not text")
	app.Owner().Watch("documents.open", params{"folder": dir, "path": "changed.txt"}).Next().Equals("text", typed).Equals("base", "one\n")
	if left := keptIn(t, app); len(left) != 6 {
		t.Errorf("the server that has the text again leaves %d files, want one for each of the 6 unsaved: %v", len(left), left)
	}

	app.Owner().Call("documents.reload", params{"folder": dir, "path": "binary.txt"}).AssertOK()
	app.Owner().Call("documents.reload", params{"folder": dir, "path": "lost/deep/a.txt"}).AssertOK()
	app.Owner().Call("server.work", nil).JSON().Count("documents", 4)
}

func TestAKeptFileThatWasCutShortGoesAndOneThatCannotBeReadStays(t *testing.T) {
	t.Parallel()

	app, dir := nytetest.New(t), realTempDir(t)
	typeIn(app, dir, "a.txt", "typed\n")
	app.Close()
	folder := filepath.Dir(keptIn(t, app)[0])
	part, broken := filepath.Join(folder, ".partial-1"), filepath.Join(folder, "broken.json")
	if err := errors.Join(os.WriteFile(part, []byte("{"), 0o600), os.WriteFile(broken, []byte("{"), 0o600)); err != nil {
		t.Fatal(err)
	}
	app.Restart()
	readIn(app, dir, "a.txt").Equals("text", "typed\n").Equals("dirty", true)
	if _, err := os.Stat(part); !errors.Is(err, fs.ErrNotExist) {
		t.Errorf("a file that was cut short is still there: %v", err)
	}
	if _, err := os.Stat(broken); err != nil {
		t.Errorf("a file that can't be read was deleted: %v", err)
	}
}

func TestAServerSaysWhetherItHasAllTheTextOfTheLast(t *testing.T) {
	t.Parallel()

	app, dir := nytetest.New(t), realTempDir(t)
	named := func() string { return app.Owner().Call("server.version", nil).JSON().Decode[string]("unsaved_id") }
	marker := filepath.Join(app.Home(), "workspace", "unsaved.json")
	putIn(t, dir, "a.txt", "one\n")
	putIn(t, dir, "b.txt", "one\n")
	first := named()

	app.Restart()
	if now := named(); now != first || first == "" {
		t.Errorf("after a stop with nothing unsaved the text is called %q, want %q", now, first)
	}
	typeIn(app, dir, "a.txt", "typed\n")
	app.Owner().Call("files.move", params{"folder": dir, "from": "a.txt", "to": "c.txt"}).AssertOK()
	for range 2 {
		app.Restart()
		if now := named(); now != first {
			t.Errorf("after a stop that kept the text it is called %q, want %q", now, first)
		}
		readIn(app, dir, "a.txt").Equals("path", "c.txt").Equals("text", "typed\n")
	}
	if left, err := os.ReadFile(marker); err != nil || strings.Contains(string(left), first) {
		t.Errorf("a server that runs left %q, %v for one that starts after a crash; want no name for the text", left, err)
	}

	names := map[string]bool{first: true}
	lost := func(why string) {
		t.Helper()
		app.Restart()
		if now := named(); names[now] {
			t.Errorf("%s, and the text is still called %q", why, now)
		} else {
			names[now] = true
		}
	}
	app.Close()
	if err := os.Remove(marker); err != nil {
		t.Fatal(err)
	}
	lost("the server was killed")
	readIn(app, dir, "c.txt").Equals("text", "typed\n")

	app.Close()
	if err := os.WriteFile(keptIn(t, app)[0], []byte("{"), 0o600); err != nil {
		t.Fatal(err)
	}
	lost("a text can't be read")
	kept := named()
	app.Restart()
	if now := named(); now != kept {
		t.Errorf("a file that an earlier server couldn't read makes the text %q, want %q", now, kept)
	}
	app.Close()
	if err := os.WriteFile(marker, []byte("{"), 0o600); err != nil {
		t.Fatal(err)
	}
	lost("the name can't be read")
}

func TestUndoingTheAnswerToAConflictBringsItBack(t *testing.T) {
	t.Parallel()

	const (
		was, mine = "one\ntwo\nthree\nfour\nfive\n", "MINE\ntwo\nthree\nfour\nfive\n"
		theirs    = "one\ntwo\nthree\nfour\nTHEIRS\n"
		merged    = "MINE\ntwo\nthree\nfour\nTHEIRS\n"
	)
	for name, answer := range map[string]struct {
		merge bool
		text  string
	}{"merge": {true, merged}, "take the file's": {false, theirs}} {
		for _, between := range []string{"nothing", "a restart", "a move", "a save", "the file as it was"} {
			t.Run(name+" then "+between, func(t *testing.T) {
				t.Parallel()

				app, dir := nytetest.New(t), realTempDir(t)
				path := "a.txt"
				now := func() workspace.Revision {
					return readIn(app, dir, path).Decode[workspace.Revision]("")
				}
				put := func(text string) workspace.Revision {
					t.Helper()
					app.Owner().Call("documents.change", params{"folder": dir, "path": path, "version": now().Version, "changes": []params{{"text": text}}}).AssertOK()
					return now()
				}
				save := func(more params) *nytetest.Result {
					return app.Owner().Call("documents.save", with(params{"folder": dir, "path": path}, more))
				}
				onFile := func(want string) {
					t.Helper()
					if text, err := os.ReadFile(filepath.Join(dir, path)); err != nil || string(text) != want {
						t.Errorf("the file holds %q, %v; want %q", text, err, want)
					}
				}

				opened, at, write := opensDocument(t, app.Owner(), dir, path, was)
				made := put(mine).Disk
				write(theirs)
				untilDocument(opened, func(now workspace.Opened) bool { return now.Conflict })
				app.Owner().Call("documents.reload", with(at, params{"merge": answer.merge})).AssertOK()
				if got := now(); got.Text != answer.text || got.Conflict {
					t.Fatalf("the answer left %+v", got)
				}

				disk := theirs
				switch between {
				case "a restart":
					app.Restart()
				case "a move":
					app.Owner().Call("files.move", params{"folder": dir, "from": "a.txt", "to": "b.txt"}).AssertOK()
					path = "b.txt"
				case "a save":
					save(nil).AssertOK()
					disk = answer.text
				case "the file as it was":
					write(was)
					untilDocument(opened, func(now workspace.Opened) bool { return now.Disk == made })
					if got := put(mine); got.Conflict || !got.Dirty {
						t.Errorf("the file is as the text was made from, and the document says %+v", got)
					}
					save(nil).AssertOK()
					onFile(mine)
					return
				}

				if got := put(mine); !got.Conflict || !got.Dirty {
					t.Errorf("after the undo the document says %+v, want the conflict again", got.Conflict)
				}
				save(nil).AssertCode(api.CodeConflict)
				onFile(disk)
				if between != "a save" {
					if got := put(answer.text); got.Conflict || got.Dirty != answer.merge {
						t.Errorf("after the redo the document says conflict %t, dirty %t", got.Conflict, got.Dirty)
					}
					put(mine)
				}
				put("typed on\n" + mine)
				save(nil).AssertCode(api.CodeConflict)

				put(mine)
				save(params{"overwrite": true}).AssertOK()
				onFile(mine)
				put(answer.text)
				if got := put(mine); got.Conflict || got.Dirty {
					t.Errorf("the owner chose their text, and the document says conflict %t, dirty %t", got.Conflict, got.Dirty)
				}
			})
		}
	}
}

// A text as the user's history has it, and which of the texts that others
// wrote to the file went into it.
type past struct {
	text  string
	knows int
	// either is set when the user saw a newer file since, and went back.
	either bool
}

func TestASaveNeverWritesOverATextThatTheUsersTextIsNotMadeFrom(t *testing.T) {
	t.Parallel()

	const seed = 9
	random := rand.New(rand.NewPCG(seed, 0))
	app, dir := nytetest.New(t), realTempDir(t)
	for round := range 20 {
		path := fmt.Sprintf("%d.txt", round)
		at := params{"folder": dir, "path": path}
		file := filepath.Join(dir, path)
		var steps []string
		made := 0
		fresh := func(own string) string {
			made++
			return fmt.Sprintf("%s %d", own, made)
		}
		write := func(text string) {
			if err := os.WriteFile(file, []byte(text), 0o600); err != nil {
				t.Fatal(err)
			}
		}
		now := func() workspace.Revision { return readIn(app, dir, path).Decode[workspace.Revision]("") }
		put := func(text string) {
			app.Owner().Call("documents.change", with(at, params{"version": now().Version, "changes": []params{{"text": text}}})).AssertOK()
		}
		on := func() string {
			text, err := os.ReadFile(file)
			if err != nil {
				t.Fatal(err)
			}
			return string(text)
		}

		write("base\n1\n2\n3\nend\n")
		put("mine 0\nbase\n1\n2\n3\nend\n")
		history, here, written := []past{{text: now().Text}}, 0, 0
		chose := false
		for range 25 {
			switch back, forth := random.IntN(3) == 0, random.IntN(2) == 0; {
			case here > 0 && back && random.IntN(4) == 0:
				steps = append(steps, "undo and type")
				from, typed := history[here-1], fresh("mine")+"\n"
				start := params{"line": 0, "character": 0}
				app.Owner().Call("documents.change", with(at, params{"version": now().Version, "changes": []params{
					{"text": from.text}, {"text": typed, "range": params{"start": start, "end": start}},
				}})).AssertOK()
				from.text = typed + from.text
				history = append(history[:here], from)
			case here > 0 && back:
				here--
				steps = append(steps, "undo")
				put(history[here].text)
			case here < len(history)-1 && forth:
				here++
				steps = append(steps, "redo")
				put(history[here].text)
			default:
				switch step := []string{"type", "write", "merge", "take", "save", "save"}[random.IntN(6)]; {
				case step == "type":
					steps = append(steps, step)
					put(fresh("mine") + "\n" + now().Text)
					history = append(history[:here+1], past{text: now().Text, knows: history[here].knows, either: history[here].either})
					here++
				case step == "write" && now().Dirty:
					steps = append(steps, step)
					written++
					write(on() + fresh("theirs") + "\n")
				case (step == "merge" || step == "take") && now().Dirty:
					steps = append(steps, step)
					app.Owner().Call("documents.reload", with(at, params{"merge": step == "merge"})).AssertOK()
					history = append(history[:here+1], past{text: now().Text, knows: written})
					here++
				case step == "save":
					steps = append(steps, step)
					was := now()
					saved := app.Owner().Call("documents.save", at).Err()
					switch {
					case saved == nil && history[here].knows < written && !chose && !history[here].either:
						t.Fatalf("seed %d, round %d: %v wrote over a text it isn't made from", seed, round, steps)
					case saved != nil && was.Text == on():
						t.Fatalf("seed %d, round %d: %v leaves the file in conflict with itself", seed, round, steps)
					case saved != nil && history[here].knows == written && !chose:
						t.Fatalf("seed %d, round %d: %v can't be saved: %v", seed, round, steps, saved)
					case saved != nil:
						steps = append(steps, "overwrite")
						app.Owner().Call("documents.save", with(at, params{"overwrite": true})).AssertOK()
						chose = true
					}
				}
			}
			state := now()
			if state.Text != history[here].text {
				// With nothing unsaved the document has the file's text, which the user then sees.
				history = append(history[:here+1], past{text: state.Text, knows: written})
				here++
				for i := range history {
					history[i].either = history[i].either || history[i].knows < written
				}
			}
			if state.Text == on() && state.Conflict {
				t.Fatalf("seed %d, round %d: after %v the file is in conflict with its own text", seed, round, steps)
			}
		}
	}
}

func TestUnsavedTextThatMovedOutOfItsFolderIsComparedWithTheDiskAfterARestart(t *testing.T) {
	t.Parallel()

	app, dir := nytetest.New(t), realTempDir(t)
	sub, other := filepath.Join(dir, "sub"), filepath.Join(dir, "other")
	putIn(t, other, "stays.txt", "")
	for _, name := range []string{"binary.txt", "changed.txt", "same.txt"} {
		putIn(t, sub, name, "one\n")
		typeIn(app, sub, name, "typed\n")
		app.Owner().Call("files.move", params{"folder": dir, "from": "sub/" + name, "to": "other/" + name}).AssertOK()
	}
	app.Close()
	putIn(t, other, "binary.txt", "\x00")
	putIn(t, other, "changed.txt", "theirs\n")
	for range 2 {
		app.Restart()
		readIn(app, other, "binary.txt").Equals("unreadable", "binary.txt is a binary file, not text").Equals("text", "typed\n")
		readIn(app, other, "changed.txt").Equals("conflict", true).Equals("text", "typed\n")
		readIn(app, other, "same.txt").Equals("dirty", true).Missing("conflict")
	}
}

func TestAServerThatCannotSayItKeptTheTextGoesOnIfKept(t *testing.T) {
	t.Parallel()

	app, dir := nytetest.New(t), realTempDir(t)
	putIn(t, dir, "a.txt", "one\n")
	typeIn(app, dir, "a.txt", "typed\n")
	marker := filepath.Join(app.Home(), "workspace", "unsaved.json")
	if err := os.MkdirAll(marker, 0o700); err != nil {
		t.Fatal(err)
	}

	app.Owner().Call("server.stop", params{"if_kept": true}).AssertCode(api.CodeConflict)
	typed := readIn(app, dir, "a.txt").Decode[int]("version")
	app.Owner().Call("documents.change", params{"folder": dir, "path": "a.txt", "version": typed, "changes": []params{{"text": "more\n"}}}).AssertOK()
	if err := os.Remove(marker); err != nil {
		t.Fatal(err)
	}
}

func TestADocumentTellsWhichLostTextItWasGivenAgain(t *testing.T) {
	t.Parallel()

	app, dir := nytetest.New(t), realTempDir(t)
	putIn(t, dir, "a.txt", "one\n")
	at := params{"folder": dir, "path": "a.txt"}
	change := func(version int, text, restores string) {
		app.Owner().Call("documents.change", with(at, params{"version": version, "restores": restores, "changes": []params{{"text": text}}})).AssertOK()
	}
	change(1, "typed\n", "first")
	change(2, "typed on\n", "first")
	change(3, "typed more\n", "second")
	app.Owner().Call("files.move", params{"folder": dir, "from": "a.txt", "to": "b.txt"}).AssertOK()
	app.Restart()
	readIn(app, dir, "b.txt").Equals("restored.0", "first").Equals("restored.1", "second").Count("restored", 2)
	app.Owner().Watch("documents.open", params{"folder": dir, "path": "b.txt"}).Next().Count("restored", 2)
}

func TestAnUndoOfAnAnswerIsSeenWithTypingInTheSameChange(t *testing.T) {
	t.Parallel()

	const was, mine, theirs = "one\ntwo\nthree\n", "MINE\ntwo\nthree\n", "one\ntwo\nTHEIRS\n"
	start := params{"line": 0, "character": 0}
	above := params{"text": "above\n", "range": params{"start": start, "end": start}}
	for name, c := range map[string]struct {
		theirs   string
		merge    bool
		changes  []params
		conflict bool
	}{
		"merge, then undo and typing":            {theirs, true, []params{{"text": mine}, above}, true},
		"take the file's, then undo and typing":  {theirs, false, []params{{"text": mine}, above}, true},
		"undo, redo and typing":                  {theirs, true, []params{{"text": mine}, {"text": "MINE\ntwo\nTHEIRS\n"}, above}, false},
		"only the line breaks differ, then undo": {strings.ReplaceAll(mine, "\n", "\r\n"), false, []params{{"text": mine}}, true},
		"undo and redo of the line breaks":       {strings.ReplaceAll(mine, "\n", "\r\n"), false, []params{{"text": mine}, {"text": strings.ReplaceAll(mine, "\n", "\r\n")}, above}, false},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			app, dir := nytetest.New(t), realTempDir(t)
			opened, at, write := opensDocument(t, app.Owner(), dir, "a.txt", was)
			change := func(changes ...params) *nytetest.JSON {
				version := readIn(app, dir, "a.txt").Decode[int]("version")
				app.Owner().Call("documents.change", with(at, params{"version": version, "changes": changes})).AssertOK()
				return readIn(app, dir, "a.txt")
			}
			change(params{"text": mine})
			write(c.theirs)
			untilDocument(opened, func(now workspace.Opened) bool { return now.Conflict })
			app.Owner().Call("documents.reload", with(at, params{"merge": c.merge})).AssertOK()

			now := change(c.changes...).Decode[workspace.Revision]("")
			if now.Conflict != c.conflict {
				t.Errorf("the document says conflict %t, want %t", now.Conflict, c.conflict)
			}
			saved := app.Owner().Call("documents.save", at).Err()
			if refused := saved != nil && saved.Code == api.CodeConflict; refused != c.conflict {
				t.Errorf("the save answered %v, want it refused: %t", saved, c.conflict)
			}
		})
	}
}

func TestDiscardingANewFileTakesItsUnsavedTextOnlyWhenItWent(t *testing.T) {
	r := gittest.New(t)
	r.Write("kept.txt", "kept\n")
	r.Commit("first")
	r.Write("sub/new.txt", "new\n")
	r.Write("sub/stays.txt", "new\n")
	bin, trash := t.TempDir(), t.TempDir()
	t.Setenv("PATH", bin+string(os.PathListSeparator)+os.Getenv("PATH"))
	script := func(body string) {
		if err := os.WriteFile(filepath.Join(bin, "trash"), []byte("#!/bin/sh\n"+body+"\n"), 0o700); err != nil {
			t.Fatal(err)
		}
	}

	app := nytetest.New(t)
	// The file is open from a folder that leads into the repository.
	folder := filepath.Join(realTempDir(t), "link")
	if err := os.Symlink(filepath.Join(r.Dir, "sub"), folder); err != nil {
		t.Fatal(err)
	}
	typeIn(app, folder, "new.txt", "typed\n")
	typeIn(app, folder, "stays.txt", "typed\n")
	discard := func(paths ...string) *nytetest.Result {
		return app.Owner().Call("git.discard", params{"folder": r.Dir, "paths": paths})
	}

	script("exit 5")
	discard("sub/new.txt").AssertCode(api.CodeConflict)
	readIn(app, folder, "new.txt").Equals("text", "typed\n").Equals("dirty", true)

	script(`for file; do case "$file" in *new.txt) mv "$file" "` + trash + `" ;; *) exit 5 ;; esac; done`)
	discard("sub/new.txt", "sub/stays.txt").AssertCode(api.CodeConflict)
	readIn(app, folder, "new.txt").Equals("text", "").Missing("dirty").Equals("disk", "absent")
	app.Restart()
	readIn(app, folder, "new.txt").Missing("dirty")
	readIn(app, folder, "stays.txt").Equals("text", "typed\n").Equals("dirty", true)
}

func TestTextThatCannotBeKeptIsNamedAndTheServerGoesOn(t *testing.T) {
	t.Parallel()

	app, dir := nytetest.New(t), realTempDir(t)
	putIn(t, dir, "a.txt", "one\n")
	typeIn(app, dir, "a.txt", "typed\n")
	unsaved := filepath.Join(app.Home(), "workspace", "unsaved")
	if err := errors.Join(os.MkdirAll(filepath.Dir(unsaved), 0o700), os.WriteFile(unsaved, nil, 0o600)); err != nil {
		t.Fatal(err)
	}

	message := app.Owner().Call("server.stop", params{"if_kept": true}).AssertCode(api.CodeConflict).Err().Message
	if want := "can't keep the unsaved text of " + filepath.Join(dir, "a.txt") + ": "; !strings.HasPrefix(message, want) {
		t.Errorf("server.stop refused with %q, want it to start with %q", message, want)
	}
	app.Owner().Call("documents.change", params{"folder": dir, "path": "a.txt", "version": 2, "changes": []params{{"text": "typed on\n"}}}).AssertOK()

	if err := os.Remove(unsaved); err != nil {
		t.Fatal(err)
	}
	named := func() string { return app.Owner().Call("server.version", nil).JSON().Decode[string]("unsaved_id") }
	first := named()
	app.Owner().Call("server.stop", params{"if_saved": true}).AssertCode(api.CodeConflict)
	app.Owner().Call("documents.change", params{"folder": dir, "path": "a.txt", "version": 3, "changes": []params{{"text": "typed later\n"}}}).AssertOK()
	crash(t, app)
	readIn(app, dir, "a.txt").Equals("text", "typed on\n").Equals("dirty", true)
	if now := named(); now == first {
		t.Errorf("text was lost after a stop that was refused, and it is still called %q", now)
	}
}

func TestReloadingAVersionLeavesTextThatWasTypedSince(t *testing.T) {
	t.Parallel()

	app, dir := nytetest.New(t), realTempDir(t)
	putIn(t, dir, "sub/a.txt", "one\n")
	typeIn(app, dir, "sub/a.txt", "typed\n")
	if err := errors.Join(os.RemoveAll(filepath.Join(dir, "sub")), os.WriteFile(filepath.Join(dir, "sub"), nil, 0o600)); err != nil {
		t.Fatal(err)
	}
	app.Restart()

	at := func(more params) params {
		more["folder"], more["path"] = dir, "sub/a.txt"
		return more
	}
	version := readIn(app, dir, "sub/a.txt").Equals("text", "typed\n").Equals("dirty", true).Decode[int]("version")
	app.Owner().Call("documents.change", at(params{"version": version, "changes": []params{{"text": "typed on\n"}}})).AssertOK()
	app.Owner().Call("documents.reload", at(params{"version": version})).AssertCode(api.CodeConflict)
	readIn(app, dir, "sub/a.txt").Equals("text", "typed on\n").Equals("dirty", true)

	app.Owner().Call("documents.reload", at(params{"version": version + 1})).AssertOK()
	app.Owner().Call("server.work", nil).JSON().Count("documents", 0)
}

// crash ends the server and leaves the disk as it is at this moment, without
// what the stop would write.
func crash(t *testing.T, app *nytetest.App) {
	t.Helper()

	left, was := filepath.Join(app.Home(), "workspace"), filepath.Join(t.TempDir(), "workspace")
	if err := os.CopyFS(was, os.DirFS(left)); err != nil {
		t.Fatal(err)
	}
	app.Close()
	for _, name := range []string{"unsaved", "unsaved.json"} {
		if err := os.RemoveAll(filepath.Join(left, name)); err != nil {
			t.Fatal(err)
		}
		if err := os.Rename(filepath.Join(was, name), filepath.Join(left, name)); err != nil && !errors.Is(err, fs.ErrNotExist) {
			t.Fatal(err)
		}
	}
	app.Restart()
}

func TestTextThatAStopKeptOutlivesCrashesUntilItsOwnerIsDoneWithIt(t *testing.T) {
	t.Parallel()

	app, dir := nytetest.New(t), realTempDir(t)
	named := func() string { return app.Owner().Call("server.version", nil).JSON().Decode[string]("unsaved_id") }
	names := []string{"left", "more", "saved", "dropped", "undone", "same", "changed", "moved", "gone"}
	for _, name := range names {
		putIn(t, dir, name, "one\n")
		typeIn(app, dir, name, "typed "+name+"\n")
	}
	app.Restart()
	first := named()

	at := func(name string, more params) params { return with(params{"folder": dir, "path": name}, more) }
	change := func(name, text string) {
		t.Helper()
		version := readIn(app, dir, name).Decode[int]("version")
		app.Owner().Call("documents.change", at(name, params{"version": version, "changes": []params{{"text": text}}})).AssertOK()
	}
	change("more", "typed on\n")
	app.Owner().Call("documents.save", at("saved", nil)).AssertOK()
	app.Owner().Call("documents.reload", at("dropped", nil)).AssertOK()
	change("undone", "one\n")
	id := readIn(app, dir, "moved").Decode[string]("id")
	app.Owner().Call("files.move", params{"folder": dir, "from": "moved", "to": "sub/there"}).AssertOK()
	putIn(t, dir, "moved", "another\n")
	if err := os.Remove(filepath.Join(dir, "gone")); err != nil {
		t.Fatal(err)
	}
	app.Owner().Call("documents.reload", at("gone", nil)).AssertOK()

	seen := map[string]bool{first: true}
	for range 2 {
		crash(t, app)
		if now := named(); seen[now] {
			t.Errorf("after a crash the text is still called %q", now)
		} else {
			seen[now] = true
		}
		putIn(t, dir, "same", "typed same\n")
		putIn(t, dir, "changed", "theirs\n")
		crash(t, app)
		seen[named()] = true

		readIn(app, dir, "left").Equals("text", "typed left\n").Equals("dirty", true).Missing("conflict")
		readIn(app, dir, "more").Equals("text", "typed more\n").Equals("dirty", true)
		readIn(app, dir, "changed").Equals("text", "typed changed\n").Equals("conflict", true)
		readIn(app, dir, "sub/there").Equals("text", "typed moved\n").Equals("dirty", true).Equals("id", id)
		app.Owner().Call("documents.read", at("moved", params{"id": id})).JSON().Equals("path", "sub/there")
		readIn(app, dir, "moved").Equals("text", "another\n").Missing("dirty")
		readIn(app, dir, "saved").Equals("text", "typed saved\n").Missing("dirty")
		for _, name := range []string{"dropped", "undone"} {
			readIn(app, dir, name).Equals("text", "one\n").Missing("dirty")
		}
		app.Owner().Call("server.work", nil).JSON().Count("documents", 4)
	}

	last := named()
	app.Restart()
	if now := named(); now != last {
		t.Errorf("after a stop that kept the text it is called %q, want %q", now, last)
	}
	app.Owner().Call("server.work", nil).JSON().Count("documents", 4)
}
