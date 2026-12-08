// Package workspace is what the server knows about the folders chats work
// in: their git repositories and their files.
//
// It uses what the machine already has. Every git answer comes from the
// user's own git, so it is what git says with their configuration, hooks,
// filters, signing and credentials. Folders are read from the disk, with git
// saying what is ignored; files are removed with the system's trash; text is
// searched with ripgrep, or with git where there is none. What this package
// adds is speed: a file watcher says which paths changed, the status and the
// listing are read again for just those, and other answers are kept until
// something changes.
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
	"sync"
	"time"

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

	// trees has every folder whose files have been asked about.
	trees map[string]*tree

	// documents has the text of every file an editor has open, by the
	// file's path.
	documents map[string]*document

	// writing lets one file be written or moved at a time.
	writing sync.Mutex

	// pushes is the journal of pushes, opened by the first one.
	pushes *journal
}

// Cursor is a position in the changes of one repository.
type Cursor = api.Cursor

// written is what a write answers: the repository's position after it.
type written struct {
	api.Object

	Cursor Cursor `json:"cursor"`
}

func New(opts Options) *Workspace {
	return &Workspace{dir: opts.Dir, repos: map[string]*repository{}, folders: map[string]*repository{}, trees: map[string]*tree{}, documents: map[string]*document{}}
}

// Close stops watching every repository.
func (w *Workspace) Close() error {
	w.mu.Lock()
	defer w.mu.Unlock()

	var failed []error

	for _, repo := range w.repos {
		repo.close()
	}

	for _, tree := range w.trees {
		tree.stream.Close()
	}

	w.repos, w.folders, w.trees = map[string]*repository{}, map[string]*repository{}, map[string]*tree{}

	if w.pushes != nil {
		failed = append(failed, w.pushes.close())
	}

	return errors.Join(failed...)
}

func (w *Workspace) Methods() []api.Method {
	const (
		folder  = " folder is an absolute path anywhere inside a work tree; paths in the answer are relative to the repository's root, which git.status reports."
		states  = " old and new each name a state of the files: worktree, index, or a revision, which is HEAD, a branch, a tag, a commit, a tree or a snapshot, as git reads it. worktree is only ever new; index is new against a revision, or old against worktree. As old, A...B names the merge base of two revisions, HEAD where a side is empty. Unstaged changes are index against worktree, staged ones HEAD against index, and what a run changed is its changes.before against its changes.after. A revision git can't read is not_found with what git said."
		listed  = " folder is an absolute path. Paths in the answer are relative to root, which is that folder, use slashes, and end in one for a folder. Inside a repository, what git ignores is listed in ignored and not looked into; list an ignored folder itself to see inside it. Git directories are never listed, and a symbolic link is listed as a file. truncated says the folder holds more than the 200,000 paths listed, which are then the ones nearest the top."
		within  = " folder is an absolute path and path is relative to it; a path that leads out of the folder, through .. or a symbolic link, is refused."
		changed = " The answer has the folder's cursor after the change: a files.watch that has reached it has seen the change."
		wrote   = " The answer is the repository's cursor after the change: a git.watch that has reached it has seen the change. What git refuses comes back as a conflict that carries what git said."
	)

	return []api.Method{
		api.Define("git.status", "Read a folder's repository once: the first event git.watch would send for the same params, as a plain result."+folder, w.status),
		api.Stream("git.watch", "Follow a folder's repository. The call stays open and sends an event whenever the status has changed. repository is whole in every event: the root of the work tree, the commit and the branch HEAD is on, the branch's upstream with how far ahead and behind it is, and an operation in progress such as a merge. It is absent while the folder is in no repository, and the call stays open and says when one appears. files are the files whose status is new or has changed since your last event, and removed the files that no longer differ from HEAD: add or replace the first, drop the second. A file has status, which says in one word how it differs from HEAD: added, deleted, modified, renamed, untracked or conflicted, where what is in the folder wins over what is staged. Beside it are the parts: index, how the index differs from HEAD; worktree, how the file differs from the index, with untracked for a file the index doesn't know; or conflict when it is unmerged. A file is sent again when its content changed even if its status reads the same, so every path an event names is one whose patch to read again. Without after, or when after isn't the repository's latest cursor, the first event is everything and says snapshot: replace what you hold. Pass the last cursor you applied as after to pick up where you left off. Cancel the request to stop."+folder, w.watch, api.Repeatable),
		api.Define("git.changes", "List the files that differ between two states, with renames paired as git diff -M pairs them. Each file has its status, the lines added and removed unless it is binary or too large to count, and an id that changes whenever its patch would. An untracked file is an added file that says untracked. An unmerged file is conflicted when the new side is the work tree, with no counts, and is left out when it is the index. A commit with no parent is compared against the empty tree, 4b825dc642cb6eb9a060e54bf8d69288fbee4904."+states+folder, w.changes),
		api.Define("git.patches", "Read the patches of some of the files that differ between two states. patch is what git diff prints for the file, from its diff --git line to its last hunk, with full object names on the index line. A binary file's patch is git's one line saying so. A file too large to diff has no patch, and limit says how many bytes that is. A conflicted file has no patch either: read it with git.file, whose new side has the conflict markers. A path that doesn't differ is left out. Ask for the files in view, not for all of them."+states+folder, w.patches),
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
		api.Define("git.restore", "Return files to how a snapshot has them. Only the files that differ between from and to are looked at, and each is changed only if it is still as from has it; a file changed since is left alone and listed in kept. Without from, a snapshot taken now is used, which makes it a full restore. To undo what a run did and keep everything else, pass its changes.after as from and its changes.before as to. before in the answer is a snapshot taken just before, to undo the restore."+wrote+folder, w.restore),
		api.Define("git.push", "Push the current branch with the user's git. It goes to its upstream, or when it has none, to the repository's only remote, else origin, under the same name, which becomes its upstream. The caller makes the ID, and one ID pushes once: the intent is saved before git runs and the outcome after, and sending the ID again answers with what was saved. If the server died in between, the same call asks the remote what it has and answers pushed, failed if the push never arrived, or unknown with what the remote holds. The server never pushes again on its own. outcome is pushed, up_to_date, rejected, failed or unknown."+folder, w.push),
		api.Define("files.list", "List a folder's files once: the first event files.watch would send for the same params, as a plain result."+listed, w.list),
		api.Stream("files.watch", "Follow the files in a folder. The call stays open and sends an event whenever a file or folder was added or removed; a write to a file that is already listed sends nothing. files are the files and folders that are new since your last event, ignored the new ones that git ignores, and removed the ones that are gone: add the first two, marking the second, and drop the third. A path that went from ignored to not is in files, and the other way in ignored. Without after, or when after isn't the folder's latest cursor, the first event is everything and says snapshot: replace what you hold. Pass the last cursor you applied as after to pick up where you left off. Cancel the request to stop. When the folder itself is removed the call ends with not_found."+listed, w.watchFiles, api.Repeatable),
		api.Define("files.read", "Read a file. A file that is UTF-8 text has text, and any other says binary; with base64 the bytes come as base64 whatever they are. version names the content: pass it to files.write as expect. A file over the limit has no content and no version, and limit says how many bytes that is. An empty file has no text and is not binary."+within, w.read),
		api.Stream("files.follow", "Follow one file's content: files.read that stays open. The first event is what files.read answers, and another comes whenever the file holds something else. Since version names the content, a file touched or rewritten with the same bytes sends nothing. A file caught while it is being written is sent as it is, and again when the write is done. A file that is gone, or not there yet, is an event that says absent, with absent as its version, and the call stays open for its return. Pass the version you hold and the first event waits until the file differs from it. Open one per file a user has open; cancel it when they close the file."+within, w.follow, api.Repeatable),
		api.Define("files.write", "Write a file, making it and the folders above it when they aren't there. Give text, or base64 for other bytes; neither makes an empty file. With expect, the write happens only if the file is still as you read it: expect is the version files.read answered, or absent for a file that must not be there yet, and anything else on disk is a conflict that changes nothing. Without expect the file is replaced whatever it holds. The answer has the new content's version."+changed+within, w.write),
		api.Define("files.mkdir", "Make a folder, and the folders above it. One that is already there is left as it is."+changed+within, w.mkdir),
		api.Define("files.move", "Move or rename a file or a folder, making the folders above where it goes. A path that is already taken is a conflict."+changed+within, w.move),
		api.Define("files.remove", "Remove files and folders by moving them to the user's Trash, where they can be put back from. In a repository a snapshot of the folder is taken first and returned as before, so git.restore can bring back what git doesn't ignore."+changed+within, w.remove),
		api.Stream("documents.open", "Follow a file's text as its editors share it, unsaved changes included. The first event is a snapshot with the whole text and its version, a number that goes up by one with each change. Each later event has the changes that make its version from the one before, to apply in order, and origin, which is whatever the one who made them called itself; skip the events with your own. disk is the version of the file the text was read from or last saved as, dirty says the text differs from that file, and conflict that the file changed on disk under unsaved text. A file that changes on disk under text that isn't dirty is taken as a change with the origin disk. A file that isn't there yet opens as an empty text. The text is kept while anyone follows it, and while it is dirty."+within, w.openDocument, api.Repeatable),
		api.Define("documents.read", "Read a file's text as its editors share it, unsaved changes included: the first event documents.open would send."+within, w.readDocument),
		api.Define("documents.change", "Change a document's text. changes are applied in order; each replaces the span from start to end with text, where a position is a line counted from 0 and a character counted in UTF-16 units, or replaces the whole text when it has no range. version is the version the changes were made against, and they are taken only when that is the latest: otherwise the call is a conflict that changes nothing, and the changes you missed are on your documents.open. Pass an origin to know your own changes when they come back to you. The answer is the new version."+within, w.changeDocument),
		api.Define("documents.save", "Write a document's text to its file. If the file changed on disk since the document read it, the save is a conflict that writes nothing and marks the document; overwrite writes anyway. The answer is what files.write answers."+within, w.saveDocument),
		api.Define("documents.reload", "Replace a document's text with its file's, which drops the unsaved changes. With merge, the unsaved changes are kept and merged with the file's as git merge-file merges them: where both changed the same lines, both stay in the text between conflict markers. Either way the conflict is settled, and the text arrives as a change with the origin disk or merge."+within, w.reloadDocument),
		api.Stream("files.search", "Search the text of a folder's files, in everything git doesn't ignore, hidden files included. query is taken as written unless regex says it is a pattern; case is ignored unless case_sensitive. include and exclude are globs, and one without a slash matches a name in any folder. Each event is one file with its matches: line and column count from 1, column and length are in UTF-16 units, and text is the line, cut when very long. The search stops at limit matches, 2000 unless given, and the result says truncated. It is run by ripgrep when the machine has it and by git grep when not; git grep reads extended regular expressions and gives a length only for a query taken as written."+within, w.search),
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
