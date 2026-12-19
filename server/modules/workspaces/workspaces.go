// Package workspaces keeps the folders the owner works in, in the order they
// chose. Beside each folder it reports what clients show: whether the folder
// is there, whether it is in a git repository, whether the owner trusts it,
// and how many chats work in it.
package workspaces

import (
	"cmp"
	"context"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/google/jsonschema-go/jsonschema"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/internal/abs"
	"github.com/interfaces-lab/nyte/server/internal/id"
	"github.com/interfaces-lab/nyte/server/internal/poll"
	"github.com/interfaces-lab/nyte/server/store"
	"github.com/interfaces-lab/nyte/server/workspace"
)

const (
	workspacesSetting = "workspaces"
	workspaceLimit    = 200
	lookEvery         = time.Second
)

// gitProbe is what git worktree list said for a repository, kept while the
// stamps of the files git reads for it stay the same.
type gitProbe struct {
	stamps []fileStamp
	git    bool
	main   string
	linked []string
}

type fileStamp struct {
	size int64
	mode os.FileMode
	mod  int64
}

// Workspaces is the service that keeps the workspaces. It is safe for
// concurrent use.
type Workspaces struct {
	store    *store.Store
	home     string
	watching *poll.Group[struct{}, WorkspaceList]

	gitMu    sync.Mutex
	gitCache map[string]gitProbe
}

// New returns the service for the workspaces kept in s. home is the owner's
// home folder.
func New(s *store.Store, home string) *Workspaces {
	w := &Workspaces{store: s, home: home, gitCache: map[string]gitProbe{}}
	w.watching = poll.New(
		func(ctx context.Context, _ struct{}) (WorkspaceList, error) { return w.workspaces(ctx) },
		func(bool, time.Duration) time.Duration { return lookEvery },
	)

	if s != nil {
		w.watching.Wake(s.WatchList)
	}

	return w
}

// workspaceRecord is a workspace as the store keeps it, in the order the
// owner chose.
type workspaceRecord struct {
	ID     id.Workspace `json:"id"`
	Path   string       `json:"path"`
	Name   string       `json:"name,omitzero"`
	Pinned bool         `json:"pinned,omitzero"`
}

// Workspace is a folder the owner added, as workspaces.watch reports it. The
// method's description says what each field means.
type Workspace struct {
	ID      id.Workspace `json:"id"`
	Path    string       `json:"path"`
	Name    string       `json:"name"`
	Pinned  bool         `json:"pinned,omitzero"`
	Exists  bool         `json:"exists"`
	Git     bool         `json:"git"`
	Main    string       `json:"main,omitzero"`
	Trusted bool         `json:"trusted"`
	Chats   int          `json:"chats"`
}

// WorkspaceList is every workspace in the order clients show them.
type WorkspaceList struct {
	api.Object

	Workspaces []Workspace `json:"workspaces"`
}

type workspaceResult struct {
	api.Object

	Workspace
}

type addParams struct {
	api.Object

	ID   id.Workspace `json:"id"`
	Path abs.Path     `json:"path"`
	Name string       `json:"name,omitzero"`
}

type changeParams struct {
	api.Object

	Workspace id.Workspace `json:"workspace"`
	Name      string       `json:"name,omitzero"`
	Pinned    *bool        `json:"pinned,omitzero"`
	Position  *int         `json:"position,omitzero"`
}

// removal is how workspaces.remove answers: ok, or busy when a chat in the
// workspace still has a live run.
type removal string

const (
	removed removal = "ok"
	busy    removal = "busy"
)

func (removal) JSONSchema() *jsonschema.Schema {
	return &jsonschema.Schema{Type: "string", Enum: []any{removed, busy}}
}

type removeResult struct {
	api.Object
	Kind removal `json:"kind"`
}

type removeParams struct {
	api.Object

	Workspace id.Workspace `json:"workspace"`
}

// Methods returns the API methods the service serves.
func (w *Workspaces) Methods() []api.Method {
	return []api.Method{
		api.Stream("workspaces.watch", "Follow the workspaces, the folders the owner added, in the order to show them: the pinned ones first, then the others, each in the owner's order. Each has its ID and path; name, the folder's own name unless the owner gave another; exists, whether the folder is there; git, whether it is in a git repository, with main, the path of that repository's main checkout, unless the repository is bare; trusted, whether the owner trusts it, as workspace.trust decided for it or the nearest folder above it; and chats, how many chats no agent started work in it. A chat works in the workspace whose path is its folder or the nearest folder above it. A chat whose folder is in no workspace but in a linked worktree of a workspace's repository, as git worktree list names them, works where the same folder in the main checkout would. The first event is the whole list. The call then stays open and sends the whole list again whenever any of it has changed: replace what you hold. A change on disk, in git or in trust shows within two seconds. Cancel the request to stop.", w.watchWorkspaces, api.Repeatable),
		api.Define("workspaces.add", "Add a folder to the workspaces under the ID given, by its absolute path. It goes last among the workspaces not pinned. name is what to call it. Without one, it is called by the folder's own name. A path that names no folder is refused, and so is one a workspace already has, naming that workspace's ID. Answers with the workspace as workspaces.watch has it. The caller makes the ID, and it is what makes a resend safe: a call that names an ID already used for the same path answers with that workspace and changes nothing. For another path, it is refused as a conflict.", w.addWorkspace, api.Repeatable),
		api.Define("workspaces.update", "Change a workspace: give it another name, pin it or unpin it, or move it, whichever are given. A workspace pinned goes last among the pinned, and one unpinned first among the others, unless position is given: its place in the list as workspaces.watch sends it, counted from 0, kept among the pinned for a pinned workspace and among the others for the rest.", w.updateWorkspace, api.Repeatable),
		api.Define("workspaces.remove", "Forget a workspace. Its folder and chats stay as they are. The answer is busy, and the workspace stays, while a chat that works in it still has a live run. Otherwise it is ok. Removing one that was already removed answers as the first removal did and changes nothing, so it is safe to send again.", w.removeWorkspace, api.Repeatable),
	}
}

func (w *Workspaces) write(ctx context.Context, change func(*store.Tx) error) error {
	if err := w.store.Write(ctx, change); err != nil {
		return err
	}

	w.watching.Kick()

	return nil
}

func (w *Workspaces) watchWorkspaces(ctx context.Context, _ api.Owner, _ api.None, emit func(WorkspaceList) error) (api.None, error) {
	return api.None{}, w.watching.Watch(ctx, struct{}{}, emit)
}

// workspaces builds the list workspaces.watch sends.
func (w *Workspaces) workspaces(ctx context.Context) (WorkspaceList, error) {
	var (
		records   []workspaceRecord
		decisions map[string]bool
		folders   map[string]int
	)

	err := w.store.Read(ctx, func(from *store.Snapshot) error {
		var err error

		if records, err = store.Setting[[]workspaceRecord](ctx, from, workspacesSetting); err != nil {
			return err
		}

		if decisions, err = store.GetTrust(ctx, from); err != nil {
			return err
		}

		folders, err = store.ChatsByFolder(ctx, from)

		return err
	})
	if err != nil {
		return WorkspaceList{}, err
	}

	list := WorkspaceList{Workspaces: make([]Workspace, len(records))}
	paths, reals := make([]string, len(records)), make([]string, len(records))

	var linked, mains []string

	for i, r := range records {
		row := Workspace{
			ID:      r.ID,
			Path:    r.Path,
			Name:    cmp.Or(r.Name, filepath.Base(r.Path)),
			Pinned:  r.Pinned,
			Trusted: store.Trusted(decisions, r.Path, w.home),
		}
		realPath := r.Path

		if info, err := os.Stat(r.Path); err == nil && info.IsDir() {
			row.Exists = true

			if resolved, err := filepath.EvalSymlinks(r.Path); err == nil {
				realPath = resolved
			}

			isGit, main, worktrees, err := w.probeGit(ctx, realPath)
			if err != nil {
				return WorkspaceList{}, err
			}

			row.Git, row.Main = isGit, main
			for _, wt := range worktrees {
				linked, mains = append(linked, wt), append(mains, main)
			}
		}

		list.Workspaces[i], paths[i], reals[i] = row, r.Path, realPath
	}

	for folder, count := range folders {
		at := nearest(folder, paths)

		if worktree := nearest(folder, linked); at < 0 && worktree >= 0 {
			at = nearest(filepath.Join(mains[worktree], strings.TrimPrefix(folder, linked[worktree])), reals)
		}

		if at >= 0 {
			list.Workspaces[at].Chats += count
		}
	}

	return list, nil
}

// probeGit reports whether realPath is in a git repository, the path of the
// repository's main checkout, and its linked worktrees. It runs git again
// only when a file git reads for the answer has changed.
func (w *Workspaces) probeGit(ctx context.Context, realPath string) (bool, string, []string, error) {
	g, err := workspace.GitOf(ctx, realPath)
	if err != nil || g.Dir == "" {
		return false, "", nil, err
	}

	// Stamp what git reads to list the worktrees: the git directory, the
	// config, the worktrees folder and each linked worktree's gitdir file.
	paths := []string{g.Dir, filepath.Join(g.Common, "config"), filepath.Join(g.Common, "worktrees")}
	if linked, err := os.ReadDir(paths[2]); err == nil {
		for _, e := range linked {
			paths = append(paths, filepath.Join(paths[2], e.Name(), "gitdir"))
		}
	}
	stamps := make([]fileStamp, len(paths))
	for i, path := range paths {
		if info, err := os.Stat(path); err == nil {
			stamps[i] = fileStamp{size: info.Size(), mode: info.Mode(), mod: info.ModTime().UnixNano()}
		}
	}

	w.gitMu.Lock()
	cached, ok := w.gitCache[realPath]
	w.gitMu.Unlock()

	if ok && slices.Equal(cached.stamps, stamps) {
		return cached.git, cached.main, cached.linked, nil
	}

	isGit, main, linked, err := runGitWorktrees(ctx, realPath)
	if err != nil {
		return false, "", nil, err
	}

	w.gitMu.Lock()
	if len(w.gitCache) >= workspaceLimit*2 {
		clear(w.gitCache)
	}

	w.gitCache[realPath] = gitProbe{stamps: stamps, git: isGit, main: main, linked: linked}
	w.gitMu.Unlock()

	return isGit, main, linked, nil
}

// runGitWorktrees runs git worktree list in dir. A git that fails says dir
// is in no repository. The main checkout is empty for a bare repository,
// which then lists no linked worktrees either.
func runGitWorktrees(ctx context.Context, dir string) (bool, string, []string, error) {
	git := exec.CommandContext(ctx, "git", "worktree", "list", "--porcelain", "-z")
	git.Dir = dir
	git.Env = append(os.Environ(), "GIT_OPTIONAL_LOCKS=0", "GIT_TERMINAL_PROMPT=0", "LC_ALL=C")

	out, err := git.Output()
	if ctx.Err() != nil {
		return false, "", nil, ctx.Err()
	}

	if err != nil {
		return false, "", nil, nil
	}

	var (
		main      string
		linked    []string
		worktrees int
	)

	for field := range strings.SplitSeq(string(out), "\x00") {
		switch worktree, ok := strings.CutPrefix(field, "worktree "); {
		case ok && worktrees == 0:
			main = worktree
			worktrees++
		case ok:
			if main != "" {
				linked = append(linked, worktree)
			}

			worktrees++
		case field == "bare" && worktrees == 1:
			main = ""
		}
	}

	return true, main, linked, nil
}

// nearest returns the index of the deepest of folders that is folder or
// holds it, or -1 when none does.
func nearest(folder string, folders []string) int {
	found := -1

	for i, at := range folders {
		if (folder == at || strings.HasPrefix(folder, strings.TrimSuffix(at, "/")+"/")) && (found < 0 || len(at) > len(folders[found])) {
			found = i
		}
	}

	return found
}

func (w *Workspaces) addWorkspace(ctx context.Context, _ api.Owner, params addParams) (workspaceResult, error) {
	if params.Name != "" && strings.TrimSpace(params.Name) == "" {
		return workspaceResult{}, &api.Error{Code: api.CodeBadRequest, Message: "workspaces.add: give a name"}
	}

	path := string(params.Path)

	err := w.write(ctx, func(tx *store.Tx) error {
		records, err := store.Setting[[]workspaceRecord](ctx, tx, workspacesSetting)
		if err != nil {
			return err
		}

		if at := slices.IndexFunc(records, func(r workspaceRecord) bool { return r.ID == params.ID }); at >= 0 {
			if records[at].Path != path {
				return &api.Error{Code: api.CodeConflict, Message: fmt.Sprintf("the ID %s is already used for a workspace with another path; make a new ID for each workspace", params.ID)}
			}

			return nil
		}

		if at := slices.IndexFunc(records, func(r workspaceRecord) bool { return r.Path == path }); at >= 0 {
			return &api.Error{Code: api.CodeConflict, Message: fmt.Sprintf("%s is already workspace %s", path, records[at].ID)}
		}

		if len(records) >= workspaceLimit {
			return &api.Error{Code: api.CodeBadRequest, Message: fmt.Sprintf("there are %d workspaces already, the most the server keeps; remove one first", len(records))}
		}

		if info, err := os.Stat(path); err != nil || !info.IsDir() {
			return &api.Error{Code: api.CodeBadRequest, Message: fmt.Sprintf("workspaces.add: %s is no folder", path)}
		}

		return store.PutSetting(ctx, tx, workspacesSetting, append(records, workspaceRecord{ID: params.ID, Path: path, Name: params.Name}))
	})
	if err != nil {
		return workspaceResult{}, err
	}

	list, err := w.workspaces(ctx)
	if err != nil {
		return workspaceResult{}, err
	}

	at := slices.IndexFunc(list.Workspaces, func(item Workspace) bool { return item.ID == params.ID })
	if at < 0 {
		return workspaceResult{}, &api.Error{Code: api.CodeConflict, Message: fmt.Sprintf("workspace %s was removed while it was added", params.ID)}
	}

	return workspaceResult{Workspace: list.Workspaces[at]}, nil
}

func (w *Workspaces) updateWorkspace(ctx context.Context, _ api.Owner, params changeParams) (api.None, error) {
	if params.Name == "" && params.Pinned == nil && params.Position == nil {
		return api.None{}, &api.Error{Code: api.CodeBadRequest, Message: "workspaces.update: give a name, pinned or a position to change"}
	}

	if params.Name != "" && strings.TrimSpace(params.Name) == "" {
		return api.None{}, &api.Error{Code: api.CodeBadRequest, Message: "workspaces.update: give a name"}
	}

	return api.None{}, w.write(ctx, func(tx *store.Tx) error {
		records, err := store.Setting[[]workspaceRecord](ctx, tx, workspacesSetting)
		if err != nil {
			return err
		}

		at := slices.IndexFunc(records, func(r workspaceRecord) bool { return r.ID == params.Workspace })
		if at < 0 {
			return &api.Error{Code: api.CodeNotFound, Message: fmt.Sprintf("workspace %s doesn't exist", params.Workspace)}
		}

		moved := records[at]
		records = slices.Delete(records, at, at+1)
		pinned := 0

		for _, r := range records {
			if r.Pinned {
				pinned++
			}
		}

		if params.Name != "" {
			moved.Name = params.Name
		}

		if params.Pinned != nil && *params.Pinned != moved.Pinned {
			moved.Pinned, at = *params.Pinned, pinned
		}

		if params.Position != nil {
			at = *params.Position
		}

		if moved.Pinned {
			at = min(max(at, 0), pinned)
		} else {
			at = min(max(at, pinned), len(records))
		}

		return store.PutSetting(ctx, tx, workspacesSetting, slices.Insert(records, at, moved))
	})
}

func (w *Workspaces) removeWorkspace(ctx context.Context, _ api.Owner, params removeParams) (removeResult, error) {
	result := removeResult{Kind: removed}
	err := w.write(ctx, func(tx *store.Tx) error {
		records, err := store.Setting[[]workspaceRecord](ctx, tx, workspacesSetting)
		if err != nil {
			return err
		}

		at := slices.IndexFunc(records, func(r workspaceRecord) bool { return r.ID == params.Workspace })
		if at < 0 {
			return nil
		}

		folders, err := store.BusyFolders(ctx, tx)
		if err != nil {
			return err
		}
		paths := make([]string, len(records))
		for i, r := range records {
			paths[i] = r.Path
		}
		for _, folder := range folders {
			if nearest(folder, paths) == at {
				result.Kind = busy
				return nil
			}
		}
		return store.PutSetting(ctx, tx, workspacesSetting, slices.Delete(records, at, at+1))
	})
	return result, err
}
