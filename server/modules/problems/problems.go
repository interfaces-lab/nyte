// Package problems follows what the language servers find in the files of a
// folder an editor looks at, and says what of it appeared while a run was
// going.
package problems

import (
	"cmp"
	"context"
	"encoding/json/v2"
	"errors"
	"maps"
	"os"
	"path/filepath"
	"slices"
	"sync"
	"time"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/chats"
	"github.com/interfaces-lab/nyte/server/internal/abs"
	"github.com/interfaces-lab/nyte/server/internal/id"
	"github.com/interfaces-lab/nyte/server/modules/language"
	"github.com/interfaces-lab/nyte/server/workspace"
)

const (
	// mostFollowed is how many files that runs changed are followed at once.
	mostFollowed = 100
	// askAgain is how often a server is looked for that is ready for a file
	// whose server failed.
	askAgain = 2 * time.Second
)

type Problems struct {
	files    *workspace.Workspace
	language *language.Language
	going    func() ([]chats.AtWork, <-chan struct{})

	mu      sync.Mutex
	folders map[string]*folder
}

func New(files *workspace.Workspace, servers *language.Language, going func() ([]chats.AtWork, <-chan struct{})) *Problems {
	return &Problems{files: files, language: servers, going: going, folders: map[string]*folder{}}
}

type (
	watchParams struct {
		api.Object
		Folder abs.Path `json:"folder"`
	}
	Found struct {
		api.Object
		Files     []File   `json:"files" jsonschema:"the files with problems, by path"`
		Unchecked []string `json:"unchecked,omitzero" jsonschema:"the files changed during a run that is going whose problems are not known: their language server failed, or more than 100 files were changed"`
	}
	File struct {
		Path     string    `json:"path" jsonschema:"relative to the folder, with slashes"`
		Problems []Problem `json:"problems"`
	}
	Problem struct {
		Diagnostic api.JSONObject `json:"diagnostic" jsonschema:"as the language server sent it"`
		During     []id.Chat      `json:"during,omitzero" jsonschema:"the chats whose runs were going when the problem appeared and still are; absent when it is not from a run that is going"`
		Older      bool           `json:"older,omitzero" jsonschema:"with during: the file was not checked before the run changed the folder, so the problem may have been there before it"`
	}
)

func (p *Problems) Methods() []api.Method {
	return []api.Method{
		api.SnapshotStream("problems.watch", "Follow the problems the language servers find in a folder's open files and in the files that runs change there, as language.diagnostics has them for each. Every event is a full snapshot: replace what you hold with it. A problem that appeared after a file was changed on disk while a run was going, but not by documents.save, names the chats of the runs going then in during. That says when it appeared, not that the agent made it or will fix it. A problem that appeared after a client changed a document's text later than that names none. Once a run ends its chat is named no more, and what is left is a problem like any other. The run of a subagent is named only when its parent's isn't. A file that a run changed stays in the snapshot after the run until it has no problem. What was found is kept while a client watches the folder.", p.watch, api.Repeatable),
	}
}

// A folder is followed while a client watches it.
type folder struct {
	*Problems
	path  string
	users int
	stop  context.CancelFunc
	disk  *workspace.DiskWatch

	mu      sync.Mutex
	files   map[string]*file
	written map[string]time.Time
	left    map[string]bool
	changed chan struct{}
}

type file struct {
	stop    context.CancelFunc
	checked time.Time
	failed  bool
	found   []problem
}

type problem struct {
	diagnostic api.JSONObject
	key        string
	during     []id.Run
	older      bool
}

func (p *Problems) watch(ctx context.Context, _ api.Owner, params watchParams, snap *api.Snapshotter[Found]) (api.None, error) {
	f, release, err := p.follow(string(params.Folder))
	if err != nil {
		return api.None{}, err
	}
	defer release()
	for {
		going, moved := p.going()
		found, changed := f.now(going)
		if err := snap.Send(found); err != nil {
			return api.None{}, err
		}
		select {
		case <-changed:
		case <-moved:
		case <-ctx.Done():
			return api.None{}, ctx.Err()
		}
	}
}

func (p *Problems) follow(path string) (*folder, func(), error) {
	p.mu.Lock()
	defer p.mu.Unlock()
	f := p.folders[path]
	if f == nil {
		ctx, stop := context.WithCancel(context.Background())
		f = &folder{Problems: p, path: path, stop: stop, files: map[string]*file{}, written: map[string]time.Time{}, left: map[string]bool{}, changed: make(chan struct{})}
		var err error
		if f.disk, err = workspace.WatchDisk(path, f.onDisk); err != nil {
			stop()
			return nil, nil, err
		}
		p.folders[path] = f
		go func() {
			defer f.disk.Close()
			f.run(ctx)
		}()
	}
	f.users++
	return f, func() {
		p.mu.Lock()
		defer p.mu.Unlock()
		if f.users--; f.users == 0 {
			delete(p.folders, path)
			f.stop()
		}
	}, nil
}

// run follows the files that are open and those written while a run goes, and
// lets go of the others. It looks again whenever the servers of a file may
// have changed, as when it is assigned a language.
func (f *folder) run(ctx context.Context) {
	var since time.Time
	for {
		going, moved := f.here()
		if len(going) > 0 && since.IsZero() {
			// A run that began before the folder was followed, or before its
			// first write was heard of, may have written already.
			since = slices.MinFunc(going, func(a, b chats.AtWork) int { return a.Began.Compare(b.Began) }).Began
			f.writtenSince(ctx, since)
		}
		if len(going) == 0 {
			since = time.Time{}
		}
		open, opened := f.Problems.files.Documents(f.path)
		decided := f.language.Decisions()

		f.mu.Lock()
		if len(going) == 0 {
			clear(f.written)
		}
		clear(f.left)
		for path, file := range f.files {
			_, isOpen := open[path]
			_, isWritten := f.written[path]
			if !isOpen && !isWritten && len(file.found) == 0 {
				file.stop()
				delete(f.files, path)
			}
		}
		for path := range open {
			f.start(ctx, path)
		}
		for _, path := range slices.Sorted(maps.Keys(f.written)) {
			if f.files[path] == nil && len(f.files) >= mostFollowed+len(open) {
				f.left[path] = true
				continue
			}
			f.start(ctx, path)
		}
		changed := f.changed
		f.mu.Unlock()

		select {
		case <-moved:
		case <-decided:
		case <-opened:
		case <-changed:
		case <-ctx.Done():
			return
		}
	}
}

// here is the runs going in the folder, in one that holds it or in one it
// holds.
func (f *folder) here() ([]chats.AtWork, <-chan struct{}) {
	going, moved := f.going()
	return slices.DeleteFunc(going, func(run chats.AtWork) bool { return !within(f.path, run.Folder) && !within(run.Folder, f.path) }), moved
}

func within(folder, path string) bool {
	rel, err := filepath.Rel(folder, path)
	return err == nil && filepath.IsLocal(rel)
}

// start follows a file its language server isn't asked about yet. The caller
// holds mu.
func (f *folder) start(ctx context.Context, path string) {
	if f.files[path] != nil || f.language.Named(filepath.Join(f.path, path)) == "" {
		return
	}
	following, stop := context.WithCancel(ctx)
	followed := &file{stop: stop}
	f.files[path] = followed
	go func() {
		defer stop()
		for {
			err := f.language.Diagnostics(following, f.path, path, func(found []api.JSONObject, checked bool) error {
				f.report(path, followed, found, checked)
				return nil
			})
			f.mu.Lock()
			if following.Err() == nil {
				followed.failed, followed.found = true, nil
				f.wake()
			}
			f.mu.Unlock()
			death, died := errors.AsType[*language.DiedError](err)
			if died && f.language.Rewritten(following, f.path, path, death.Text) != nil {
				return
			}
			for ready := died; !ready; ready = f.language.Ready(f.path, path) {
				select {
				case <-time.After(askAgain):
				case <-following.Done():
					return
				}
			}
		}
	}()
}

func (f *folder) wake() {
	close(f.changed)
	f.changed = make(chan struct{})
}

// report takes in what a server finds in a file now. A problem it had before
// stays what it was, wherever in the file it is by now.
func (f *folder) report(path string, followed *file, found []api.JSONObject, checked bool) {
	// The write a problem comes from can be heard of after the problem.
	f.disk.Flush()
	going, _ := f.here()
	typed, _ := f.Problems.files.Documents(f.path)
	f.mu.Lock()
	defer f.mu.Unlock()
	fresh := problem{during: f.causes(path, followed.checked, typed, going), older: followed.checked.IsZero()}
	before := map[string][]problem{}
	for _, had := range followed.found {
		before[had.key] = append(before[had.key], had)
	}
	now := make([]problem, len(found))
	for i, diagnostic := range found {
		key := keyOf(diagnostic)
		now[i] = fresh
		if had := before[key]; len(had) > 0 {
			now[i], before[key] = had[0], had[1:]
		}
		now[i].diagnostic, now[i].key = diagnostic, key
	}
	followed.failed, followed.found = false, now
	if checked {
		followed.checked = time.Now()
	}
	f.wake()
}

// causes is the runs that were going when the last change that can have made
// a new problem in a file was written to the disk. That is the last change to
// the file, or to any file when this one is as it was when it was last
// checked. It is none when a client made the last change to a text.
func (f *folder) causes(path string, checked time.Time, typed map[string]time.Time, going []chats.AtWork) []id.Run {
	byClient, onDisk := typed[path], f.written[path]
	if !latest(byClient, onDisk).After(checked) {
		for _, at := range typed {
			byClient = latest(byClient, at)
		}
		for _, at := range f.written {
			onDisk = latest(onDisk, at)
		}
	}
	var runs []id.Run
	for _, run := range going {
		if onDisk.After(byClient) && !onDisk.Before(run.Began) {
			runs = append(runs, run.Run)
		}
	}
	return runs
}

func latest(a, b time.Time) time.Time {
	if b.After(a) {
		return b
	}
	return a
}

func keyOf(diagnostic api.JSONObject) string {
	var d struct {
		Source  string `json:"source"`
		Code    any    `json:"code"`
		Message string `json:"message"`
	}
	_ = json.Unmarshal(diagnostic, &d)
	key, _ := json.Marshal(d)
	return string(key)
}

// onDisk notes the files written while a run goes, but for the save of a
// document's text.
func (f *folder) onDisk(events []workspace.DiskEvent) {
	going, _ := f.here()
	if len(going) == 0 {
		return
	}
	root := f.path
	if resolved, err := filepath.EvalSymlinks(root); err == nil {
		root = resolved
	}
	typed, _ := f.Problems.files.Documents(f.path)
	var paths []string
	for _, event := range events {
		rel, err := filepath.Rel(root, event.Path)
		if event.Rescan {
			f.writtenSince(context.Background(), going[0].Began)
			return
		}
		if err != nil || f.language.Named(filepath.Join(f.path, rel)) == "" {
			continue
		}
		if !typed[rel].IsZero() {
			shared, err := f.Problems.files.Text(f.path, rel, "")
			disk, readErr := f.Problems.files.ReadText(f.path, rel)
			if err == nil && readErr == nil && shared.Text == disk {
				continue
			}
		}
		paths = append(paths, rel)
	}
	f.wrote(paths, func(string) time.Time { return time.Now() })
}

// writtenSince notes the files the disk says were written since a time.
func (f *folder) writtenSince(ctx context.Context, since time.Time) {
	listed, _, err := f.Problems.files.Listed(ctx, f.path)
	if err != nil {
		return
	}
	at := map[string]time.Time{}
	for _, path := range listed {
		if f.language.Named(filepath.Join(f.path, path)) == "" {
			continue
		}
		if info, err := os.Lstat(filepath.Join(f.path, path)); err == nil && !info.ModTime().Before(since) {
			at[path] = info.ModTime()
		}
	}
	f.wrote(slices.Collect(maps.Keys(at)), func(path string) time.Time { return at[path] })
}

func (f *folder) wrote(paths []string, at func(path string) time.Time) {
	if len(paths) == 0 {
		return
	}
	listed, _, err := f.Problems.files.Listed(context.Background(), f.path)
	if err != nil {
		return
	}
	f.mu.Lock()
	defer f.mu.Unlock()
	for _, path := range paths {
		if _, is := slices.BinarySearch(listed, filepath.ToSlash(path)); !is {
			// Gone, or ignored by git, as an installed package is.
			if file := f.files[path]; file != nil {
				file.stop()
				delete(f.files, path)
			}
			delete(f.written, path)
			continue
		}
		f.written[path] = latest(f.written[path], at(path))
		if file := f.files[path]; file != nil && file.failed {
			delete(f.files, path)
		}
	}
	f.wake()
}

// chatsOf is the chats of the runs that still go, without a subagent's whose
// parent is one of them.
func chatsOf(runs []id.Run, going []chats.AtWork) []id.Chat {
	still := slices.DeleteFunc(slices.Clone(going), func(run chats.AtWork) bool { return !slices.Contains(runs, run.Run) })
	var named []id.Chat
	for _, run := range still {
		if run.Parent == nil || !slices.ContainsFunc(still, func(other chats.AtWork) bool { return other.Chat == *run.Parent }) {
			named = append(named, run.Chat)
		}
	}
	return named
}

func (f *folder) now(going []chats.AtWork) (Found, <-chan struct{}) {
	f.mu.Lock()
	defer f.mu.Unlock()
	found := Found{Files: []File{}}
	for path, file := range f.files {
		if _, written := f.written[path]; written && file.failed {
			found.Unchecked = append(found.Unchecked, filepath.ToSlash(path))
		}
		if len(file.found) == 0 {
			continue
		}
		shown := File{Path: filepath.ToSlash(path), Problems: make([]Problem, len(file.found))}
		for i, each := range file.found {
			during := chatsOf(each.during, going)
			shown.Problems[i] = Problem{Diagnostic: each.diagnostic, During: during, Older: each.older && len(during) > 0}
		}
		found.Files = append(found.Files, shown)
	}
	found.Unchecked = append(found.Unchecked, slices.Collect(maps.Keys(f.left))...)
	slices.Sort(found.Unchecked)
	slices.SortFunc(found.Files, func(a, b File) int { return cmp.Compare(a.Path, b.Path) })
	return found, f.changed
}
