// Package workspace is what the server knows about the folders chats work
// in. Today that is their git repositories.
//
// Every answer comes from the user's own git, so it is what git says with
// their configuration, hooks, filters, signing and credentials. What this
// package adds is speed: a file watcher says which paths changed, the status
// is read again for just those, and other answers are kept until something
// changes.
//
// The workspace never touches the store. It keeps three things on disk, in a
// folder of its own: the objects of work tree snapshots, an index per work
// tree to write them with, and a journal of pushes.
package workspace

import (
	"context"
	"errors"
	"fmt"
	"path/filepath"
	"strconv"
	"sync"
	"time"

	"github.com/google/jsonschema-go/jsonschema"

	"github.com/interfaces-lab/nyte/server/api"
)

// snapshotWithin is how long a snapshot for a chat may take. One is taken
// before a run starts and after each of its tools, so a slow one holds the
// agent up; a snapshot is a few milliseconds once a work tree has been read,
// and past this the point is given up, not the run.
const snapshotWithin = 5 * time.Second

type Options struct {
	// Dir is the folder the workspace keeps its own files in.
	Dir string
}

type Workspace struct {
	dir string

	mu sync.Mutex

	// repos has every repository that has been asked about, by the root of
	// its work tree. folders remembers which root a folder led to.
	repos   map[string]*repository
	folders map[string]*repository

	// pushes is the journal of pushes, opened by the first one.
	pushes *journal
}

// Cursor is a position in the changes of one repository. It travels as a
// decimal string, because a JSON number loses precision above 2^53.
type Cursor uint64

// written is what a write answers: the repository's position after it.
type written struct {
	api.Object

	Cursor Cursor `json:"cursor"`
}

func New(opts Options) *Workspace {
	return &Workspace{dir: opts.Dir, repos: map[string]*repository{}, folders: map[string]*repository{}}
}

// Close stops watching every repository.
func (w *Workspace) Close() error {
	w.mu.Lock()
	defer w.mu.Unlock()

	var failed []error

	for _, repo := range w.repos {
		repo.close()
	}

	w.repos, w.folders = map[string]*repository{}, map[string]*repository{}

	if w.pushes != nil {
		failed = append(failed, w.pushes.close())
	}

	return errors.Join(failed...)
}

func (w *Workspace) Methods() []api.Method {
	const (
		folder = " folder is an absolute path anywhere inside a work tree; paths in the answer are relative to the repository's root, which git.status reports."
		states = " old and new each name a state of the files: worktree, index, or a revision, which is HEAD, a branch, a tag, a commit, a tree or a snapshot, as git reads it. worktree is only ever new; index is new against a revision, or old against worktree. As old, A...B names the merge base of two revisions, HEAD where a side is empty. Unstaged changes are index against worktree, staged ones HEAD against index, and what a run changed is its before against its after. A revision git can't read is not_found with what git said."
		wrote  = " The answer is the repository's cursor after the change: a git.watch that has reached it has seen the change. What git refuses comes back as a conflict that carries what git said."
	)

	return []api.Method{
		api.Define("git.status", "Read a folder's repository once: the first event git.watch would send for the same params, as a plain result."+folder, w.status),
		api.Stream("git.watch", "Follow a folder's repository. The call stays open and sends an event whenever the status has changed. repository is whole in every event: the root of the work tree, the commit and the branch HEAD is on, the branch's upstream with how far ahead and behind it is, and an operation in progress such as a merge. It is absent while the folder is in no repository, and the call stays open and says when one appears. files are the files whose status is new or has changed since your last event, and removed the files that no longer differ from HEAD: add or replace the first, drop the second. A file has index, how the index differs from HEAD; worktree, how the file differs from the index, with untracked for a file the index doesn't know; or conflict when it is unmerged. A file is sent again when its content changed even if its status reads the same, so every path an event names is one whose patch to read again. Without after, or when after isn't the repository's latest cursor, the first event is everything and says snapshot: replace what you hold. Pass the last cursor you applied as after to pick up where you left off. Cancel the request to stop."+folder, w.watch),
		api.Define("git.changes", "List the files that differ between two states, with renames paired as git diff -M pairs them. Each file has its status, the lines added and removed unless it is binary or too large to count, and an id that changes whenever its patch would. An untracked file is an added file that says untracked. A commit with no parent is compared against the empty tree, 4b825dc642cb6eb9a060e54bf8d69288fbee4904."+states+folder, w.changes),
		api.Define("git.patches", "Read the patches of some of the files that differ between two states. patch is what git diff prints for the file, from its diff --git line to its last hunk, with full object names on the index line. A binary file's patch is git's one line saying so. A file too large to diff has no patch, and limit says how many bytes that is. A path that doesn't differ is left out. Ask for the files in view, not for all of them."+states+folder, w.patches),
		api.Define("git.file", "Read both sides of one file between two states, to draw a full diff or to edit against. A side that has no such file is absent. Text longer than the limit is cut and says truncated; a binary side carries no text. For a renamed file, path is its new name and old is read from where it came from."+states+folder, w.file),
		api.Define("git.refs", "List a repository's branches, each with its commit and its upstream, the commit and branch HEAD is on, and the remotes."+folder, w.refs),
		api.Define("git.log", "List commits from a revision back through history, newest first as git log does: HEAD unless rev is given, limit at a time, skipping the first skip. more says whether there are older ones."+folder, w.log),
		api.Define("git.blame", "Say which commit last changed each line of a file as it is in the work tree. ranges cover the file's lines in order; a range without a commit is lines not committed yet. commits has each commit the ranges name, once."+folder, w.blame),
		api.Define("git.stage", "Stage files: record them in the index as they are in the work tree, deletions included."+wrote+folder, w.stage),
		api.Define("git.unstage", "Unstage files: make the index match HEAD for them. The work tree is not changed."+wrote+folder, w.unstage),
		api.Define("git.discard", "Throw away the changes to files in the work tree: a tracked file goes back to what the index has, and an untracked file is removed. A snapshot of the folder is taken first and returned as before, so git.restore can bring the changes back."+wrote+folder, w.discard),
		api.Define("git.commit", "Commit what is staged, with the user's git, so their hooks, signing and identity apply. To commit everything, stage it first."+wrote+folder, w.commit),
		api.Define("git.branch", "Create a branch at HEAD and switch to it."+wrote+folder, w.branch),
		api.Define("git.checkout", "Switch to a branch."+wrote+folder, w.checkout),
		api.Define("git.restore", "Return files to how a snapshot has them. Only the files that differ between from and to are looked at, and each is changed only if it is still as from has it; a file changed since is left alone and listed in kept. Without from, a snapshot taken now is used, which makes it a full restore. To undo what a run did and keep everything else, pass the run's after as from and its before as to. before in the answer is a snapshot taken just before, to undo the restore."+wrote+folder, w.restore),
		api.Define("git.push", "Push the current branch with the user's git. It goes to its upstream, or when it has none, to the repository's only remote, else origin, under the same name, which becomes its upstream. The caller makes the ID, and one ID pushes once: the intent is saved before git runs and the outcome after, and sending the ID again answers with what was saved. If the server died in between, the same call asks the remote what it has and answers pushed, failed if the push never arrived, or unknown with what the remote holds. The server never pushes again on its own. outcome is pushed, up_to_date, rejected, failed or unknown."+folder, w.push),
	}
}

// repository finds the repository a folder is in and starts watching it the
// first time. A folder in no repository is a not_found error.
func (w *Workspace) repository(ctx context.Context, folder string) (*repository, error) {
	if !filepath.IsAbs(folder) {
		return nil, &api.Error{Code: api.CodeBadRequest, Message: fmt.Sprintf("folder is %q; give an absolute path", folder)}
	}

	folder = filepath.Clean(folder)

	w.mu.Lock()
	defer w.mu.Unlock()

	if known, ok := w.folders[folder]; ok {
		return known, nil
	}

	found, err := locate(ctx, folder)
	if err != nil {
		return nil, err
	}

	if known, ok := w.repos[found.root]; ok {
		w.folders[folder] = known

		return known, nil
	}

	if err := found.follow(w.dir); err != nil {
		return nil, err
	}

	w.repos[found.root], w.folders[folder] = found, found

	return found, nil
}

// forget stops watching a repository whose work tree is gone.
func (w *Workspace) forget(repo *repository) {
	w.mu.Lock()
	defer w.mu.Unlock()

	delete(w.repos, repo.root)

	for folder, known := range w.folders {
		if known == repo {
			delete(w.folders, folder)
		}
	}

	repo.close()
}

// Snapshot writes down the state of a folder's files and names it, for a
// chat to return to. It answers nothing when the folder is in no repository
// or the snapshot couldn't be taken: that point then can't be returned to,
// which is no reason to hold up the run that asked.
func (w *Workspace) Snapshot(ctx context.Context, folder string) string {
	within, cancel := context.WithTimeout(ctx, snapshotWithin)
	defer cancel()

	repo, err := w.repository(within, folder)
	if err != nil {
		return ""
	}

	taken, err := repo.snapshot(within)
	if err != nil {
		return ""
	}

	return taken
}

func (c Cursor) MarshalText() ([]byte, error) {
	return strconv.AppendUint(nil, uint64(c), 10), nil
}

func (c *Cursor) UnmarshalText(text []byte) error {
	value, err := strconv.ParseUint(string(text), 10, 64)
	if err != nil {
		return fmt.Errorf("%q isn't a cursor; it should be the decimal digits an event or result carried", text)
	}

	*c = Cursor(value)

	return nil
}

func (Cursor) JSONSchema() *jsonschema.Schema {
	return &jsonschema.Schema{Type: "string", Pattern: "^[0-9]+$"}
}
