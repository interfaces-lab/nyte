// Package workspace serves the owner's folders: their files, the documents
// editors share, and their git repositories. It lists, reads, writes, watches
// and searches files, keeps each open document's unsaved text, and runs the
// owner's git and gh for status, diffs, history, commits, pushes and pull
// requests. It also keeps the server's own git data: the snapshots that
// record what each run changed, and the work trees chats are made in. It
// watches folders with FSEvents, so it works on macOS.
package workspace

import (
	"context"
	"fmt"
	"maps"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"github.com/interfaces-lab/nyte/server/api"
)

const (
	snapshotWithin = 5 * time.Second
	idleFor        = 5 * time.Minute
)

// Options configures New.
type Options struct {
	// Dir is the folder of the server's own git data: snapshot objects and
	// indexes, the work trees chats are made in, and the record of pushes.
	Dir string
}

// Workspace serves the owner's folders, through the API methods that Methods
// returns and through its exported methods. Make one with [New] and stop it
// with Close. It is safe for concurrent use.
type Workspace struct {
	// Review, when not nil, is told about each file the API writes, moves or
	// removes for the owner. Set it before the first call.
	Review Reviewer

	dir  string
	idle time.Duration

	// mu guards the maps below. It is never held while git runs or a file
	// is read.
	mu             sync.Mutex
	repos, folders map[string]*repository
	trees          map[string]*tree
	documents      map[string]*document

	// changing is held for reading while a document's text changes, and
	// whole by Stopping. stopping says the server stops, so no document
	// changes any more.
	changing sync.RWMutex
	stopping bool

	writing sync.Mutex
	pushes  *journal
	pruning sync.RWMutex
}

type lease struct {
	users   int
	idle    *time.Timer
	closed  bool
	release func()
}

// Cursor marks a point in what a watch follows. A call that changes a folder
// or a repository answers the cursor after its change, and a watch event at
// that cursor or a later one has seen the change.
type Cursor = api.Cursor

type written struct {
	api.Object
	Cursor Cursor `json:"cursor"`
}

// New returns a Workspace that keeps the server's own git data in opts.Dir.
// It follows a folder only while a call or a watch uses it, and for a few
// minutes after.
func New(opts Options) *Workspace {
	return &Workspace{dir: opts.Dir, idle: idleFor, repos: map[string]*repository{}, folders: map[string]*repository{}, trees: map[string]*tree{}, documents: map[string]*document{}}
}

// Close stops watching every folder and repository, drops every open
// document with its unsaved text, and closes the record of pushes.
func (w *Workspace) Close() error {
	w.mu.Lock()
	defer w.mu.Unlock()
	for _, repo := range w.repos {
		w.unfollow(repo)
	}
	for _, t := range w.trees {
		w.unwatch(t)
	}
	clear(w.documents)
	if w.pushes != nil {
		return w.pushes.close()
	}
	return nil
}

// Methods returns the files, documents, git and github API methods the
// workspace serves.
func (w *Workspace) Methods() []api.Method {
	const (
		folder  = " folder is an absolute path anywhere inside a work tree; paths in the answer are relative to the repository's root, which git.status reports."
		states  = " old and new each name a state of the files: worktree, index, or a revision, which is HEAD, a branch, a tag, a commit, a tree or a snapshot, as git reads it. worktree is only ever new; index is new against a revision, or old against worktree. As old, A...B names the merge base of two revisions, HEAD where a side is empty. Unstaged changes are index against worktree, staged ones HEAD against index, and what a run changed is its changes.before against its changes.after. A revision git can't read is not_found with what git said."
		within  = " folder is an absolute path and path is relative to it; a path that leads out of the folder, through .. or a symbolic link, is refused."
		changed = " The answer has the folder's cursor after the change: a files.watch that has reached it has seen the change."
		wrote   = " The answer is the repository's cursor after the change: a git.watch that has reached it has seen the change. What git refuses comes back as a conflict that carries what git said."
	)

	return []api.Method{
		api.Define("git.status", "Read a folder's repository and every dirty file, sorted by path. Each file has an id that changes when its status or content changes."+folder, w.status, api.Repeatable),
		api.Stream("git.watch", "Follow a folder's repository. Replace your view on every event, including the initial one. repository includes the worktree root, HEAD, branch, upstream and current operation. It is absent while there is no repository. files lists dirty paths in order, up to 500 files or 64 KiB of rows. more counts the omitted files. Read git.status for all of them. Compare a file's id to tell when to refresh its patch, even if its status is unchanged. A file has status, which says in one word how it differs from HEAD: added, deleted, modified, renamed, untracked or conflicted, where what is in the folder wins over what is staged. Beside it are the parts: index, how the index differs from HEAD; worktree, how the file differs from the index, with untracked for a file the index doesn't know; or conflict when it is unmerged. The cursor identifies the state after a write. Cancel the request to stop."+folder, w.watch, api.Repeatable),
		api.Define("git.changes", "List the files that differ between two states, with renames paired as git diff -M pairs them. Each file has its status, the lines added and removed unless it is binary or too large to count, and an id that changes whenever its patch would. An untracked file is an added file that says untracked. An unmerged file is conflicted when the new side is the work tree, with no counts, and is left out when it is the index. A commit with no parent is compared against the empty tree, 4b825dc642cb6eb9a060e54bf8d69288fbee4904."+states+folder, w.changes, api.Repeatable),
		api.Define("git.patches", "Read the patches of some of the files that differ between two states. patch is what git diff prints for the file, from its diff --git line to its last hunk, with full object names on the index line. A binary file's patch is git's one line saying so. A file too large to diff has no patch, and limit says how many bytes that is. A conflicted file has no patch either: read it with git.file, whose new side has the conflict markers. A path that doesn't differ is left out. Ask for the files in view, not for all of them."+states+folder, w.patches, api.Repeatable),
		api.Define("git.file", "Read both sides of one file between two states, to draw a full diff or to edit against. A side that has no such file is absent. Text longer than the limit is cut and says truncated; a binary side carries no text. For a renamed file, path is its new name and old is read from where it came from."+states+folder, w.file, api.Repeatable),
		api.Define("git.blob", "Read a file's content by its blob id, such as the old or new of an edit a chat's step shows. Text longer than the limit is cut and says truncated; a binary blob carries no text. A blob the repository doesn't hold is not_found with what git said."+folder, w.blob, api.Repeatable),
		api.Define("git.refs", "List a repository's branches, each with its commit and its upstream, the commit and branch HEAD is on, and the remotes."+folder, w.refs, api.Repeatable),
		api.Define("git.log", "List commits from a revision back through history, newest first as git log does: HEAD unless rev is given, limit at a time, skipping the first skip. more says whether there are older ones."+folder, w.log, api.Repeatable),
		api.Define("git.blame", "Say which commit last changed each line of a file as it is in the work tree. ranges cover the file's lines in order; a range without a commit is lines not committed yet. commits has each commit the ranges name, once."+folder, w.blame, api.Repeatable),
		api.Define("git.stage", "Stage files: record them in the index as they are in the work tree, deletions included."+wrote+folder, w.stage),
		api.Define("git.unstage", "Unstage files: make the index match HEAD for them. The work tree is not changed."+wrote+folder, w.unstage),
		api.Define("git.discard", "Throw away the changes to files in the work tree: a tracked file goes back to what the index has, and an untracked file is removed."+wrote+folder, w.discard),
		api.Define("git.commit", "Commit what is staged, with the user's git, so their hooks, signing and identity apply. To commit everything, stage it first."+wrote+folder, w.commit),
		api.Define("git.branch", "Create a branch at HEAD and switch to it."+wrote+folder, w.branch),
		api.Define("git.checkout", "Switch to a branch."+wrote+folder, w.checkout),
		api.Define("git.push", "Push the current branch with the user's git. It goes to its upstream, or when it has none, to the repository's only remote, else origin, under the same name, which becomes its upstream. The caller makes the ID, and one ID pushes once: the intent is saved before git runs and the outcome after, and sending the ID again answers with what was saved. If the server died in between, the same call asks the remote what it has and answers pushed, failed if the push never arrived, or unknown with what the remote holds. The server never pushes again on its own. outcome is pushed, up_to_date, rejected, failed or unknown."+folder, w.push, api.Repeatable),
		api.Define("github.status", "Read what GitHub says about a folder's repository, through the GitHub CLI (gh) on the server's machine and the account it is signed in to. gh is ready, with that account's login; missing when gh isn't installed; signed_out when it has no github.com account; or failed, with problem saying why. repository is the GitHub repository a remote points at, upstream, github and origin before any other, and is absent when no remote points at github.com. pull_request is the branch's pull request as gh pr view finds it, open or the latest closed or merged one, with its checks, each pending, passed, failed or skipped; the branch is HEAD's, as owner:branch when it tracks a fork. It is absent when gh isn't ready, there is no repository, HEAD is on no branch, or the branch has none; problem says why when gh couldn't read it. Nothing is cached: each call asks GitHub again."+folder, w.gitHubStatus, api.Repeatable),
		api.Define("github.create_pull_request", "Open a pull request for the branch HEAD is on with gh pr create, into the repository's default branch, as github.status names them. Push the branch first. Without a title or a body, gh fills what is missing from the branch's commits; draft opens it as a draft. GitHub holds one open pull request per branch, so sending the call again is safe: when one is open, outcome is exists and it is that one, with nothing opened. Otherwise outcome is created. gh missing or signed out, no GitHub remote, HEAD on no branch, and what gh refuses come back as a conflict that says why."+folder, w.openPullRequest, api.Repeatable),
		api.Define("files.stat", "Say whether something is at an absolute path on the server's machine, and whether it is a folder, without reading it, listing it or watching it. A path that isn't there, or that the server may not look at, answers exists false.", w.stat, api.Repeatable),
		api.Stream("files.watch", "Follow the files in a folder. The first event lists the whole folder in files, ignored and truncated, with every write answered before the call. Each event after it has from, the cursor of the event before, and lists only what changed since then: files has the paths that became listed, ignored the paths that became ignored, and removed the paths that are in neither list any more. A path that moves from one list to the other is named only in the list it joined. Paths are relative to root, which is the folder, use slashes, and end in a slash for a folder. Inside a repository, what git ignores is listed in ignored and not looked into; watch an ignored folder itself to see inside it. Git directories are never listed, and a symbolic link is listed as a file. truncated says the folder holds more than the 200,000 paths listed, which are then the ones nearest the top. The cursor identifies the state after a write. Editing a listed file alone sends nothing. Removing the folder ends the call with not_found. Cancel the request to stop. folder is an absolute path.", w.watchFiles, api.Repeatable),
		api.Define("files.read", "Read a file. A file that is UTF-8 text has text, and any other says binary; with base64 the bytes come as base64 whatever they are. version names the content: pass it to files.write as expect. A file over the limit has no content and no version, and limit says how many bytes that is. An empty file has no text and is not binary."+within, w.read, api.Repeatable),
		api.Stream("files.follow", "Follow one file's content: files.read that stays open. The first event is what files.read answers, and another comes whenever the file holds something else. Since version names the content, a file touched or rewritten with the same bytes sends nothing. A file caught while it is being written is sent as it is, and again when the write is done. A file that is gone, or not there yet, is an event that says absent, with absent as its version, and the call stays open for its return. Pass the version you hold and the first event waits until the file differs from it. Open one per file a user has open; cancel it when they close the file."+within, w.follow, api.Repeatable),
		api.Define("files.write", "Write a file, making it and the folders above it when they aren't there. Give text, or base64 for other bytes; neither makes an empty file. With expect, the write happens only if the file is still as you read it: expect is the version files.read answered, or absent for a file that must not be there yet, and anything else on disk is a conflict that changes nothing. Without expect the file is replaced whatever it holds. The answer has the new content's version."+changed+within, w.write),
		api.Define("files.mkdir", "Make a folder, and the folders above it. One that is already there is left as it is."+changed+within, w.mkdir),
		api.Define("files.move", "Move or rename a file or a folder, making the folders above where it goes. A path that is already taken is a conflict."+changed+within, w.move),
		api.Define("files.copy", "Copy a file, or a folder with everything in it, making the folders above where the copy goes. A path that is already taken is a conflict, and so is a folder copied into itself. A symbolic link is copied as a link."+changed+within, w.copy),
		api.Define("files.remove", "Remove files and folders by moving them to the user's Trash, where they can be put back from."+changed+within, w.remove),
		api.Stream("documents.open", "Follow a file's text as its editors share it, unsaved changes included. The first event has the whole text and its version. Each event after it has from, the version of the event before, and edits, which turn the text at from into the text at version when applied in order as documents.change applies changes. When those edits are no longer kept, as for a follower far behind, the event has the whole text again and no from. An event whose from equals its version changes no text, only disk, dirty or conflict. Every change increments the version by one, however many edits it holds. origin identifies who made the event's edits. disk is the version of the file the text was read from or last saved as, dirty says the text differs from that file, and conflict that the file changed on disk under unsaved text. A file that changes on disk under text that isn't dirty is taken as a change with the origin disk. A file that isn't there yet opens as an empty text. The text is kept while anyone follows it, and while it is dirty."+within, w.openDocument, api.Repeatable),
		api.Define("documents.read", "Read a file's text as its editors share it, unsaved changes included: the first event documents.open would send."+within, w.readDocument, api.Repeatable),
		api.Define("documents.change", "Change a document's text. changes are applied in order; each replaces the span from start to end with text, where a position is a line counted from 0 and a character counted in UTF-16 units, or replaces the whole text when it has no range. A character past the end of its line stands for the end of the line, before the line break, and documents.open sends the edit with the character where it landed. version is the version the changes were made against, and they are taken only when that is the latest: otherwise the call is a conflict that changes nothing, and documents.open sends the edits made meanwhile. Pass an origin to know your own changes when they come back to you. A document holds up to 8 MB of text, as much as files.read reads; changes that would make it longer are refused as bad_request and change nothing. The answer is the new version."+within, w.changeDocument),
		api.Define("documents.save", "Write a document's text to its file. If the file changed on disk since the document read it, the save is a conflict that writes nothing and marks the document; overwrite writes anyway. The answer is what files.write answers."+within, w.saveDocument),
		api.Define("documents.reload", "Replace a document's text with its file's, which drops the unsaved changes. With merge, the unsaved changes are kept and merged with the file's as git merge-file merges them: where both changed the same lines, both stay in the text between conflict markers. Either way the conflict is settled, and the text arrives as a change with the origin disk or merge."+within, w.reloadDocument),
		api.Stream("files.search", "Search the text of a folder's files, in everything git doesn't ignore, hidden files included. query is taken as written unless regex says it is a pattern; case is ignored unless case_sensitive. include and exclude are globs, and one without a slash matches a name in any folder. Each event is one file with its matches: line and column count from 1, column and length are in UTF-16 units, and text is the line, cut when very long. The search stops at limit matches, 2000 unless given, and the result says truncated. It is run by ripgrep when the machine has it and by git grep when not; git grep reads extended regular expressions and gives a length only for a query taken as written."+within, w.search),
	}
}

func (w *Workspace) repository(ctx context.Context, folder string) (*repository, func(), error) {
	folder, err := absFolder(folder)
	if err != nil {
		return nil, nil, err
	}
	w.mu.Lock()
	if repo, ok := w.folders[folder]; ok {
		repo.hold()
		w.mu.Unlock()
		return repo, repo.release, nil
	}
	w.mu.Unlock()

	found, err := locate(ctx, folder)
	if err != nil {
		return nil, nil, err
	}
	w.mu.Lock()
	_, known := w.repos[found.root]
	w.mu.Unlock()
	if !known {
		if err := found.follow(w.dir); err != nil {
			return nil, nil, err
		}
	}

	w.mu.Lock()
	defer w.mu.Unlock()
	repo, ok := w.repos[found.root]
	if ok && found.stream != nil {
		found.stream.Close() // Another call followed it first.
	}
	if !ok {
		if found.stream == nil {
			// The repository was let go while git was asked.
			if err := found.follow(w.dir); err != nil {
				return nil, nil, err
			}
		}
		found.pruning = &w.pruning
		found.release = w.letGo(&found.lease, func() { w.unfollow(found) })
		repo, w.repos[found.root] = found, found
	}
	w.folders[folder] = repo
	repo.hold()
	return repo, repo.release, nil
}

func (l *lease) hold() {
	l.users++
	l.stop()
}

func (l *lease) stop() {
	if l.idle != nil {
		l.idle.Stop()
		l.idle = nil
	}
}

func (l *lease) close() {
	l.closed = true
	l.stop()
}

func (w *Workspace) left(l *lease, end func()) {
	if l.users--; l.users == 0 && !l.closed {
		var timer *time.Timer
		timer = time.AfterFunc(w.idle, func() {
			w.mu.Lock()
			defer w.mu.Unlock()
			if l.idle == timer {
				l.idle = nil
				end()
			}
		})
		l.idle = timer
	}
}

func (w *Workspace) letGo(l *lease, end func()) func() {
	return func() {
		w.mu.Lock()
		defer w.mu.Unlock()
		w.left(l, end)
	}
}

func (w *Workspace) unfollow(repo *repository) {
	if w.repos[repo.root] != repo {
		return
	}
	repo.lease.close()
	delete(w.repos, repo.root)
	maps.DeleteFunc(w.folders, func(_ string, known *repository) bool { return known == repo })
	repo.close()
}

// Snapshot records the files of the git repository folder is in, as they are
// now, and returns the ID of the git tree that holds them. Untracked files
// over a size limit are left out. It returns "" when folder isn't in a
// repository or the snapshot fails.
func (w *Workspace) Snapshot(ctx context.Context, folder string) string {
	within, cancel := context.WithTimeout(ctx, snapshotWithin)
	defer cancel()
	repo, release, err := w.repository(within, folder)
	if err != nil {
		return ""
	}
	defer release()
	snap, _ := repo.snapshot(within)
	return snap
}

// absFolder cleans folder, which a Go caller or an HTTP request gives
// unchecked. The API checks a folder it is given against abs.Path's schema.
func absFolder(folder string) (string, error) {
	if !filepath.IsAbs(folder) {
		return "", &api.Error{Code: api.CodeBadRequest, Message: fmt.Sprintf("folder is %q; give an absolute path", folder)}
	}
	return filepath.Clean(folder), nil
}

func sleepCtx(ctx context.Context, d time.Duration) error {
	timer := time.NewTimer(d)
	defer timer.Stop()
	select {
	case <-timer.C:
		return nil
	case <-ctx.Done():
		return ctx.Err()
	}
}

func waitSettled(ctx context.Context, wake <-chan struct{}) error {
	select {
	case <-wake:
		return sleepCtx(ctx, settleFor)
	case <-ctx.Done():
		return ctx.Err()
	}
}

func relPath(root, p string) (string, bool) {
	rest, ok := strings.CutPrefix(p, root)
	if !ok {
		return "", false
	}
	if rest == "" || rest == "/" {
		return ".", true
	}
	if root != "/" {
		if rest[0] != '/' {
			return "", false
		}
		rest = rest[1:]
	}
	if len(rest) > 0 && rest[len(rest)-1] == '/' {
		rest = rest[:len(rest)-1]
	}
	return rest, true
}

func joinRoot(root, rel string) string {
	if rel == "." {
		return root
	}
	if root == "/" {
		return "/" + rel
	}
	return root + "/" + rel
}

func wakeChan(ch *chan struct{}) {
	close(*ch)
	*ch = make(chan struct{})
}
