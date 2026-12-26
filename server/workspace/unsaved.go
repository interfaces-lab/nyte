package workspace

import (
	"cmp"
	"crypto/rand"
	"encoding/json/v2"
	"errors"
	"fmt"
	"io/fs"
	"maps"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"time"

	"github.com/interfaces-lab/nyte/server/api"
)

// partial starts the name of a file that is still being written.
const partial = ".partial-"

// unsavedText is a document's unsaved text as it outlives the server: in a file
// of its own, which the server writes as it stops and reads when it starts. The
// file stays until the document has nothing unsaved, or the next stop writes it
// anew, so that a crash brings back the text of the last stop at least.
type unsavedText struct {
	// Folder is where the file was reached from, and Path is its path there.
	Folder string    `json:"folder"`
	Path   string    `json:"path"`
	ID     string    `json:"id,omitzero"`
	Text   string    `json:"text"`
	Base   string    `json:"base"`
	Made   string    `json:"made"`
	Typed  time.Time `json:"typed,omitzero"`
	// Restored is what the document's clients named, for those that come later.
	Restored []string `json:"restored,omitzero"`
}

func (w *Workspace) unsavedDir() string { return filepath.Join(w.dir, "unsaved") }

// handover is what a server leaves for the next one. Only a stop that kept every
// unsaved text leaves its UnsavedID, and the next server takes that out before
// anything can change, so a server that starts after a crash finds none.
type handover struct {
	UnsavedID string            `json:"unsaved_id,omitzero"`
	Files     []string          `json:"files,omitzero"`
	Went      map[string]string `json:"went,omitzero"`
	Names     map[string]string `json:"names,omitzero"`
	Settled   []answer          `json:"settled,omitzero"`
}

func (w *Workspace) handoverFile() string { return filepath.Join(w.dir, "unsaved.json") }

// UnsavedID names all unsaved text this server was ever given, by its clients
// or by the server before it. A new server has the same ID only when no text
// was lost in between. So a client that finds the ID it knew gives back nothing
// that a server took from it, even when the text is no longer there.
func (w *Workspace) UnsavedID() string { return w.unsavedID }

func (w *Workspace) handOver(unsavedID string, files []string) error {
	w.mu.Lock()
	went, names := maps.Clone(w.went), maps.Clone(w.names)
	w.mu.Unlock()
	maps.DeleteFunc(went, func(was, now string) bool {
		_, err := os.Lstat(now)
		return err != nil || isBack(was, now)
	})
	maps.DeleteFunc(names, func(file, _ string) bool {
		_, err := os.Lstat(file)
		return err != nil
	})
	return writeWhole(w.handoverFile(), handover{UnsavedID: unsavedID, Files: files, Went: went, Names: names, Settled: w.settled.all()})
}

// handOverForCrash is handOver while the server runs. What it wrote before is
// wrong by now, so that goes when it can't be written anew.
func (w *Workspace) handOverForCrash() error {
	err := w.handOver("", nil)
	if err != nil {
		if gone := os.Remove(w.handoverFile()); !errors.Is(gone, fs.ErrNotExist) {
			err = errors.Join(err, gone)
		}
	}
	return err
}

// NotKeptError says which unsaved text couldn't be written for the next server.
type NotKeptError struct {
	Files []string
	why   error
}

func (n *NotKeptError) Error() string {
	return fmt.Sprintf("can't keep the unsaved text of %s: %v", strings.Join(n.Files, ", "), n.why)
}

// Stopping ends the changes to documents, unless stop answers with an error.
// stop is given the files with unsaved text, which is written for the next
// server by then, and says why when some of it couldn't be. What is written is
// what the documents hold when the server stops, since nothing changes them
// from here on.
func (w *Workspace) Stopping(stop func(unsaved []string, notKept error) error) error {
	w.changing.Lock()
	defer w.changing.Unlock()
	if w.stopping {
		return stop(w.Unsaved(), nil)
	}
	id := w.unsavedID
	written, notKept := w.keepUnsaved()
	if notKept != nil {
		id = ""
	}
	if err := w.handOver(id, written); err != nil && notKept == nil {
		id, notKept = "", fmt.Errorf("can't tell the next server that it has all unsaved text: %w", err)
	}
	if err := stop(w.Unsaved(), notKept); err != nil {
		if id != "" {
			err = errors.Join(err, w.handOverForCrash())
		}
		return err
	}
	w.stopping = true
	return nil
}

func (w *Workspace) startChange() (changed func(), err error) {
	w.changing.RLock()
	if w.stopping {
		w.changing.RUnlock()
		return nil, &api.Error{Code: api.CodeCanceled, Message: "the server is stopping, so nothing was changed"}
	}
	return w.changing.RUnlock, nil
}

// keepUnsaved writes the unsaved text of every document, over what a stop before
// kept of it. It answers with the files it wrote, and with the documents whose
// text it couldn't write.
func (w *Workspace) keepUnsaved() (written []string, notKept error) {
	w.mu.Lock()
	open := slices.Collect(maps.Values(w.documents))
	w.mu.Unlock()
	failed := &NotKeptError{}
	for _, doc := range open {
		file, err := doc.keep(w.unsavedDir())
		if err != nil {
			failed.Files, failed.why = append(failed.Files, doc.key), cmp.Or(failed.why, err)
		} else if file != "" {
			written = append(written, file)
		}
	}
	if len(failed.Files) == 0 {
		return written, syncFolder(w.unsavedDir(), len(written))
	}
	if about, ok := errors.AsType[*fs.PathError](failed.why); ok {
		failed.why = about.Err
	}
	slices.Sort(failed.Files)
	return written, failed
}

func (d *document) keep(dir string) (file string, err error) {
	d.mu.Lock()
	defer d.mu.Unlock()
	d.letGo()
	if !d.Dirty {
		return "", nil
	}
	path, err := filepath.Rel(d.tree.root, d.key)
	if err != nil {
		return "", err
	}
	file = cmp.Or(d.store, filepath.Join(dir, rand.Text()+".json"))
	if err := writeWhole(file, unsavedText{Folder: d.tree.root, Path: path, ID: d.name, Text: d.text, Base: d.base, Made: d.made, Typed: d.typed, Restored: d.restored}); err != nil {
		return "", err
	}
	d.store = file
	return file, nil
}

// letGo removes the file that has the text for after a crash, once nothing is
// unsaved. The caller holds d.mu.
func (d *document) letGo() {
	if !d.Dirty && d.store != "" {
		_ = os.Remove(d.store)
		d.store = ""
	}
}

// keptMoved has what is kept for after a crash go along with files that moved
// to a path. Text that can't is still kept for where its file was.
func (w *Workspace) keptMoved(to string) {
	w.mu.Lock()
	docs := slices.Collect(maps.Values(w.documents))
	w.mu.Unlock()
	for _, doc := range docs {
		doc.mu.Lock()
		if _, ok := within(to, doc.key); ok && doc.store != "" {
			kept, err := readKept(doc.store)
			if err == nil {
				kept.Path, err = filepath.Rel(kept.Folder, doc.key)
			}
			if err == nil {
				_ = writeWhole(doc.store, kept)
			}
		}
		doc.mu.Unlock()
	}
	_ = w.handOverForCrash()
}

func readKept(file string) (unsavedText, error) {
	data, err := os.ReadFile(filepath.Clean(file))
	if err != nil {
		return unsavedText{}, err
	}
	var kept unsavedText
	err = json.Unmarshal(data, &kept)
	return kept, err
}

// writeWhole writes a file for its owner alone, or leaves what was there.
func writeWhole(file string, value any) error {
	if err := os.MkdirAll(filepath.Dir(file), 0o700); err != nil {
		return err
	}
	part, err := os.CreateTemp(filepath.Dir(file), partial+"*")
	if err != nil {
		return err
	}
	err = json.MarshalWrite(part, value)
	if err = errors.Join(err, part.Sync(), part.Close()); err == nil {
		err = os.Rename(part.Name(), file)
	}
	if err != nil {
		_ = os.Remove(part.Name())
	}
	return err
}

func syncFolder(dir string, changed int) error {
	if changed == 0 {
		return nil
	}
	folder, err := os.Open(filepath.Clean(dir))
	if err != nil {
		return err
	}
	return errors.Join(folder.Sync(), folder.Close())
}

// Restore puts the unsaved text that the last server kept back in its
// documents. Call it before anything asks for a document. The files stay, for a
// crash, and so does one that can't be read.
func (w *Workspace) Restore() error {
	last, found, failed := w.takeOver()
	entries, err := os.ReadDir(w.unsavedDir())
	if err != nil && !errors.Is(err, fs.ErrNotExist) {
		return errors.Join(append(failed, err)...)
	}
	restored := map[string]bool{}
	for _, entry := range entries {
		file := filepath.Join(w.unsavedDir(), entry.Name())
		if strings.HasPrefix(entry.Name(), partial) {
			failed = append(failed, os.Remove(file))
			continue
		}
		if err := w.restore(file); err != nil {
			failed = append(failed, fmt.Errorf("%s: %w", file, err))
			continue
		}
		restored[file] = true
	}
	if !found {
		return errors.Join(failed...)
	}
	if err := w.handOverForCrash(); err != nil {
		return errors.Join(append(failed, err)...)
	}
	if last.UnsavedID != "" && !slices.ContainsFunc(last.Files, func(file string) bool { return !restored[file] }) {
		w.unsavedID = last.UnsavedID
	}
	return errors.Join(failed...)
}

func (w *Workspace) takeOver() (last handover, found bool, failed []error) {
	data, err := os.ReadFile(w.handoverFile())
	if errors.Is(err, fs.ErrNotExist) {
		return handover{}, false, nil
	}
	if err == nil {
		err = json.Unmarshal(data, &last)
	}
	if err != nil {
		return handover{}, true, []error{fmt.Errorf("%s: %w", w.handoverFile(), err)}
	}
	maps.Copy(w.went, last.Went)
	maps.Copy(w.names, last.Names)
	w.settled.kept = last.Settled
	return last, true, nil
}

func (w *Workspace) restore(file string) error {
	kept, err := readKept(file)
	if err != nil {
		return err
	}
	key := filepath.Join(kept.Folder, kept.Path)
	folder := kept.Folder
	if !filepath.IsLocal(kept.Path) {
		// files.move took the file out of the folder it was opened under.
		folder = filepath.Dir(key)
	}
	t, root, release, err := w.opened(folder)
	// The folder may be gone. The text stays with the nearest one there is.
	for err != nil {
		up := filepath.Dir(folder)
		if up == folder {
			return err
		}
		folder = up
		t, root, release, err = w.opened(folder)
	}
	defer release()
	doc := &document{
		id: documentIDs.Add(1), key: key, where: key, tree: t, text: kept.Text, base: kept.Base, made: kept.Made,
		Disk: kept.Made, Dirty: true, version: 1, typed: kept.Typed, restored: kept.Restored, store: file, began: textVersion(kept.Text), woken: make(chan struct{}),
	}
	if err := doc.look(t.root, root); err != nil || !doc.Dirty {
		return err
	}
	w.mu.Lock()
	defer w.mu.Unlock()
	if w.documents[key] != nil {
		return errors.New("another text is kept for " + key)
	}
	w.names[key] = kept.ID
	w.documents[key], doc.name = doc, w.name(key)
	w.wakeDocuments()
	t.hold()
	return nil
}

// unsavedOf is every document of a file that has unsaved text, by whichever
// path the file was opened at.
func (w *Workspace) unsavedOf(file string) []*document {
	info, err := os.Stat(file)
	if err != nil {
		return nil
	}
	w.mu.Lock()
	defer w.mu.Unlock()
	var found []*document
	for key, doc := range w.documents {
		doc.mu.Lock()
		dirty := doc.Dirty
		doc.mu.Unlock()
		if at, err := os.Stat(key); dirty && err == nil && os.SameFile(info, at) {
			doc.followers++
			found = append(found, doc)
		}
	}
	return found
}

// drop lets go of the unsaved text of a file that has no text to show instead,
// and calls that empty text ver. The caller holds d.mu.
func (d *document) drop(ver string, info fs.FileInfo) error {
	if err := d.apply(replacing(d.text, ""), "disk"); err != nil {
		return err
	}
	d.setBase("", ver, info)
	return nil
}

// dropGone lets go of the unsaved text of documents whose files are gone, and
// of the documents themselves, which the caller got from unsavedOf.
func (w *Workspace) dropGone(docs []*document) error {
	var failed []error
	for _, doc := range docs {
		if _, err := os.Lstat(doc.key); errors.Is(err, fs.ErrNotExist) {
			doc.mu.Lock()
			failed = append(failed, doc.drop(absent, nil))
			doc.mu.Unlock()
		}
		w.release(doc)
	}
	return errors.Join(failed...)
}
