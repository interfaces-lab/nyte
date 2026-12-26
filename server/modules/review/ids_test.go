package review_test

import (
	"fmt"
	"io/fs"
	"maps"
	"os"
	"path/filepath"
	"slices"
	"testing"

	"github.com/interfaces-lab/nyte/server/internal/nytetest"
	"github.com/interfaces-lab/nyte/server/workspace"
)

// An id names one text. A call that changes something with an id works on that
// text and its file, or is refused and changes nothing.
func TestAnIDNamesOneTextWhereverFilesGo(t *testing.T) { //nolint:tparallel // t.Setenv allows it for the subtests alone.
	t.Setenv("PATH", ownTrash(t))
	type move struct{ from, to string }
	const a, b, c = "src/a.txt", "src/b.txt", "src/c.txt"
	made := 0
	for name, moves := range map[string][]move{
		"a file":                  {{a, b}},
		"a file there and back":   {{a, b}, {b, a}},
		"a file on and on":        {{a, b}, {b, c}},
		"a folder":                {{"src", "lib"}},
		"a folder there and back": {{"src", "lib"}, {"lib", "src"}},
	} {
		lands := b
		if moves[0].from == "src" {
			lands = "lib/a.txt"
		}
		for _, there := range []string{"nothing", "a clean document", "unsaved text"} {
			for _, dirty := range []bool{false, true} {
				for _, reused := range []bool{false, true} {
					for _, restarts := range []bool{false, true} {
						if reused && moves[len(moves)-1].to == moves[0].from {
							continue
						}
						made++
						steps := []string{"undo", "change", "save", "reload"}
						if made%2 == 0 {
							steps = []string{"change", "undo", "save", "reload"}
						}
						t.Run(fmt.Sprintf("%s onto %s, dirty %t, reused %t, restarts %t", name, there, dirty, reused, restarts), func(t *testing.T) {
							t.Parallel()

							w := &named{t: t, app: nytetest.New(t), folder: t.TempDir(), asked: map[string]string{}}
							w.put(a, "old\n")
							run := agent(t, w.app, w.folder)
							report(t, run, filepath.Join(w.folder, a), "old\n", "agent\n")
							first := w.opens(a)
							textA, textB := "agent\n", ""
							if dirty {
								textA = "agent\nmine\n"
								w.types(first, textA)
							}
							second := ""
							var followsB *nytetest.Stream
							if there != "nothing" {
								w.put(lands, "there\n")
								second = w.opens(lands)
								textB = "there\n"
								if there == "unsaved text" {
									textB = "there, unsaved\n"
									w.types(second, textB)
								}
								followsB = w.app.Owner().Watch("documents.open", params{"folder": w.folder, "path": lands})
								gone := filepath.Join(w.folder, lands)
								if lands != b {
									gone = filepath.Dir(gone)
								}
								if err := os.RemoveAll(gone); err != nil {
									t.Fatal(err)
								}
								followsB.Until(func(j *nytetest.JSON) bool {
									return j.Decode[workspace.Opened]("").Disk == workspace.Absent
								})
							}
							for _, m := range moves {
								w.app.Owner().Call("files.move", params{"folder": w.folder, "from": m.from, "to": m.to}).AssertOK()
							}
							if there == "a clean document" && !restarts {
								followsB.Until(func(j *nytetest.JSON) bool { return j.Decode[workspace.Opened]("").ID == first })
							}
							if reused {
								followsA := w.app.Owner().Watch("documents.open", w.at(first))
								edit(t, run, filepath.Join(w.folder, a), "", "made\n")
								if there == "unsaved text" {
									followsA.Until(func(j *nytetest.JSON) bool {
										return j.Decode[workspace.Opened]("").Conflict || w.look().texts[first].Text == "made\n"
									})
								}
							}
							if restarts {
								w.app.Restart()
							}

							now, want := w.look(), textA
							stays, returns := there == "unsaved text", moves[len(moves)-1].to == moves[0].from
							switch {
							case !dirty && stays && returns:
								// The unsaved text went along with the file, and is there now.
								want = ""
							case !dirty && stays && restarts && !reused:
								// No text and no file is left for the id.
								want = ""
							case !dirty && stays && reused:
								// The document stayed, and its file was written anew.
								want = "made\n"
							}
							if leads := now.texts[first].ID == first; leads != (want != "") || leads && now.texts[first].Text != want {
								t.Fatalf("the first id leads to %+v, want its text %q", now.texts[first], want)
							}
							if want != "" {
								w.app.Owner().First("documents.open", w.at(first)).JSON().Equals("id", first).Equals("text", want)
							}
							if stays && (now.texts[second].ID != second || now.texts[second].Text != textB) {
								t.Fatalf("the second id leads to %+v, want its text %q", now.texts[second], textB)
							}
							if there == "a clean document" && now.texts[second].ID == second {
								t.Fatalf("the second id still leads to %+v, whose text went", now.texts[second])
							}
							for _, step := range steps {
								for _, id := range slices.Sorted(maps.Keys(w.asked)) {
									w.step(step, id)
								}
							}
						})
					}
				}
			}
		}
	}
}

type named struct {
	t      *testing.T
	app    *nytetest.App
	folder string
	asked  map[string]string
}

type looked struct {
	files map[string]string
	texts map[string]workspace.Revision
}

func (w *named) put(path, text string) {
	w.t.Helper()
	file := filepath.Join(w.folder, path)
	if err := os.MkdirAll(filepath.Dir(file), 0o700); err != nil {
		w.t.Fatal(err)
	}
	if err := os.WriteFile(file, []byte(text), 0o600); err != nil {
		w.t.Fatal(err)
	}
}

func (w *named) at(id string) params {
	return params{"folder": w.folder, "path": w.asked[id], "id": id}
}

func (w *named) opens(path string) string {
	id := w.app.Owner().Watch("documents.open", params{"folder": w.folder, "path": path}).Next().Decode[string]("id")
	w.asked[id] = path
	return id
}

func (w *named) types(id, text string) *nytetest.Result {
	at := w.at(id)
	at["version"] = w.app.Owner().Call("documents.read", at).Decode[int]("version")
	at["changes"] = []params{{"text": text}}
	return w.app.Owner().Call("documents.change", at)
}

func (w *named) look() looked {
	w.t.Helper()
	now := looked{files: map[string]string{}, texts: map[string]workspace.Revision{}}
	if err := filepath.WalkDir(w.folder, func(path string, entry fs.DirEntry, err error) error {
		if err == nil && !entry.IsDir() {
			now.files[path[len(w.folder)+1:]] = read(w.t, path)
		}
		return err
	}); err != nil {
		w.t.Fatal(err)
	}
	for id, path := range w.asked {
		text := w.app.Owner().Call("documents.read", w.at(id)).Decode[workspace.Revision]("")
		if text.Path == "" {
			text.Path = path
		}
		now.texts[id] = text
	}
	return now
}

func (w *named) step(step, id string) {
	w.t.Helper()
	if step == "undo" {
		for _, f := range pending(w.t, w.app, w.folder) {
			was := w.look()
			refused := undoIn(w.app, w.folder, f, params{"id": id, "document": was.texts[id].Version}).Err() != nil
			if !refused && f.Path != was.texts[id].Path {
				w.t.Errorf("undoing %s was taken for the document at %s", f.Path, was.texts[id].Path)
			}
			w.changed(step+" of "+f.Path, id, was, refused)
		}
		return
	}
	was := w.look()
	owns := was.texts[id].ID == id
	var refused bool
	switch step {
	case "change":
		refused = w.types(id, "typed with "+id+"\n").Err() != nil
	case "save":
		refused = w.app.Owner().Call("documents.save", w.at(id)).Err() != nil
		owns = owns && !was.texts[id].Conflict
	case "reload":
		refused = w.app.Owner().Call("documents.reload", w.at(id)).Err() != nil
	}
	if refused == owns {
		w.t.Errorf("%s is refused: %t, with the id leading to %+v", step, refused, was.texts[id])
	}
	w.changed(step, id, was, refused)
}

// changed checks that a call with id changed its text and its file alone, and
// nothing when it was refused.
func (w *named) changed(step, id string, was looked, refused bool) {
	w.t.Helper()
	now := w.look()
	own := was.texts[id].Path
	for path := range maps.Keys(now.files) {
		if _, ok := was.files[path]; !ok && (refused || path != own || step == "change" || step == "reload") {
			w.t.Errorf("%s made %s", step, path)
		}
	}
	for path, text := range was.files {
		if left, ok := now.files[path]; (!ok || left != text) && (refused || path != own || step == "change" || step == "reload") {
			w.t.Errorf("%s changed %s from %q to %q, there %t", step, path, text, left, ok)
		}
	}
	for other, text := range was.texts {
		if left := now.texts[other]; (other != id || refused) && text.ID == other && (left.ID != other || left.Text != text.Text) {
			w.t.Errorf("%s with %s turned %+v into %+v", step, id, text, left)
		}
	}
}
