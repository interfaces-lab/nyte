// Package moves carries the work in a folder, and a chat's transcript, from one
// server to another in one file, which a client connected to both relays.
package moves

import (
	"cmp"
	"context"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"uuid"

	"github.com/google/jsonschema-go/jsonschema"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/chats"
	"github.com/interfaces-lab/nyte/server/internal/abs"
	"github.com/interfaces-lab/nyte/server/internal/id"
	"github.com/interfaces-lab/nyte/server/internal/turn"
	"github.com/interfaces-lab/nyte/server/modules/attachments"
	"github.com/interfaces-lab/nyte/server/modules/models"
	"github.com/interfaces-lab/nyte/server/modules/workspaces"
	"github.com/interfaces-lab/nyte/server/store"
	"github.com/interfaces-lab/nyte/server/workspace"
)

type Options struct {
	// Dir is where the packages are.
	Dir string
	// Attachments is where the files of the chats' messages are.
	Attachments string
	Store       *store.Store
	Files       *workspace.Workspace
	Chats       *chats.Chats
	Models      *models.Models
	Workspaces  *workspaces.Workspaces
}

type Moves struct {
	opts    Options
	turn    turn.Each
	uploads attachments.Uploads
}

func New(opts Options) *Moves { return &Moves{opts: opts} }

type (
	packParams struct {
		api.Object
		ID     string   `json:"id"`
		Folder abs.Path `json:"folder"`
		Chat   *id.Chat `json:"chat,omitzero"`
	}
	packResult struct {
		api.Object
		Bytes   int64            `json:"bytes"`
		Tip     string           `json:"tip"`
		Branch  string           `json:"branch,omitzero"`
		Remote  string           `json:"remote,omitzero"`
		Files   int              `json:"files"`
		Commits int              `json:"commits"`
		Left    []workspace.Left `json:"left"`
	}
	remoteParams struct {
		api.Object
		Folder abs.Path `json:"folder"`
	}
	remoteResult struct {
		api.Object
		Remote string `json:"remote,omitzero"`
	}
	matchParams struct {
		api.Object
		Remote string `json:"remote"`
	}
	matchResult struct {
		api.Object
		Folders []string `json:"folders"`
	}
	openParams struct {
		api.Object
		ID     string   `json:"id"`
		Folder abs.Path `json:"folder"`
		Chat   id.Chat  `json:"chat"`
		Branch string   `json:"branch,omitzero"`
	}
	openResult struct {
		api.Object
		Folder string `json:"folder"`
		Branch string `json:"branch"`
		Chat   bool   `json:"chat"`
	}
	landParams struct {
		api.Object
		ID     string   `json:"id"`
		Folder abs.Path `json:"folder"`
		Branch string   `json:"branch,omitzero"`
	}
	landResult struct {
		api.Object
		Branch string `json:"branch"`
		Files  int    `json:"files"`
		Mixed  bool   `json:"mixed"`
	}
	applyParams struct {
		api.Object
		ID     string   `json:"id"`
		Folder abs.Path `json:"folder"`
	}
	applyResult struct {
		api.Object
		Kind  outcome  `json:"kind"`
		Files []string `json:"files"`
	}
)

type outcome string

const (
	applied   outcome = "applied"
	conflicts outcome = "conflicts"
)

func (outcome) JSONSchema() *jsonschema.Schema {
	return &jsonschema.Schema{Type: "string", Enum: []any{applied, conflicts}}
}

func (m *Moves) Methods() []api.Method {
	const (
		ids  = " id names the package: a lowercase UUID the caller makes, the same on every server the package goes to."
		here = " A package is kept for a day, and is not_found after that."
	)
	return []api.Method{
		api.Define("moves.pack", "Pack the work in a folder of a Git repository into one file, the package, to open on another server. The client reads it with GET /api/moves?id= and sends it to the other server with PUT /api/moves?id=. The package has the commit HEAD is on, the commits the remote lacks, and the uncommitted changes: what is staged, what is not, and untracked files, without what git ignores. Nothing in the repository changes. branch is the branch HEAD is on, tip its commit, and remote the address moves.remote answers with, which the package builds on: a server that has the remote's commits can open it. Without a remote it has all the history. files counts the files with uncommitted changes that go along, and commits the commits the remote lacks. left lists the paths that stay behind, whole or in part, each with reason, which completes a sentence that starts with the path: untracked files larger than 8 MB, repositories inside this one, changed submodules, and files Git LFS keeps, of which only the pointer goes along. With chat, the messages on that chat's path go along, with the files and images kept for them, and moves.open makes a chat of them. The chats its subagents had stay behind. The chat must have no live run, and it stays here as it is. A folder where moves.open opened a package has what arrived then packed too, which moves.land needs to tell what changed since. A folder in no repository or without a commit is refused, and so is one with a merge, a rebase or a conflict in progress. A package of more than 100 MB is refused as a conflict: push the branch first. Packing again under the same ID replaces the package."+ids+here, m.pack, api.Repeatable),
		api.Define("moves.remote", "Say which remote moves.pack would build on for a folder: origin, else the remote of the branch HEAD is on, else the only one. remote is its address, without credentials, as moves.match and workspaces.clone take it. It is absent when the repository has no remote. A folder in no repository is not_found.", m.remote, api.Repeatable),
		api.Define("moves.match", "Find the workspaces whose repository has a remote that is the same repository as remote, an address as moves.remote gives it. The addresses of one repository match over ssh and https, with or without a user and .git. folders has the path of each workspace, those that have it as origin first, and of them the ones at the top of their checkout.", m.match, api.Repeatable),
		api.Define("moves.open", "Open a package in a new linked work tree of folder's repository, in the state its folder was in: git status reads the same there, but for the paths moves.pack left out. The work tree is where chats.create makes one for the chat named, on a new branch, branch or nyte/ and the last 8 characters of the chat's ID when left out, which starts at the commit the work was on. A branch that is there already is refused as a conflict. When the repository lacks the commits the package builds on, its remotes are fetched once. When they lack them too, it is a conflict: push the branch first. folder in the answer is the folder inside the work tree that matches the one packed. When the package has a chat's messages, the chat is made in that folder under the ID chat, read through and with no run, and chat in the answer is true. It keeps its title, its times, its thinking level and its tools, and its model when this server offers it, or else it follows the default. A file sent along with a message that isn't in the package reads as a line that names it. Otherwise chat is false, and the caller makes the chat with chats.create and the folder. A call that fails leaves no work tree and no branch behind. Sending it again answers as the first did and makes nothing."+ids+here, m.open, api.Repeatable),
		api.Define("moves.land", "Bring back what was changed in a folder where moves.open opened a package, or in any other folder of the repository, from the package moves.pack made of it. It makes a new local branch in folder's repository, branch or nyte/from- and the last 8 characters of id when left out, and touches no work tree and no index. The branch has the commits made there and, when what changed isn't all in them, one commit more, which takes the name of the chat that worked there. The uncommitted changes that went along when the package was opened are taken out again. When what was changed builds on the same lines, they can't be, and the branch then has both, with mixed true. files counts the files changed there. When none were, it is a conflict: there is nothing to bring back. A branch that is there already is a conflict too. Sending it again answers as the first did."+ids+here, m.land, api.Repeatable),
		api.Define("moves.apply", "Put what was changed there, as moves.land has it, into the work tree folder is in, as uncommitted changes on top of what is there now. The index stays as it is. kind is applied, with files the files the change is in, or conflicts, with files those that were changed in the same place here, or where something else is that git doesn't track. Then nothing was changed. moves.land doesn't have to come first. Sending it again changes nothing that is there already."+ids+here, m.apply, api.Repeatable),
	}
}

func checkID(name string) error {
	if parsed, err := uuid.Parse(name); err != nil || parsed.String() != name {
		return &api.Error{Code: api.CodeBadRequest, Message: fmt.Sprintf("the package's ID %q isn't a lowercase UUID", name)}
	}
	return nil
}

func (m *Moves) take(ctx context.Context, name string) (func(), error) {
	if err := checkID(name); err != nil {
		return nil, err
	}
	return m.turn.Take(ctx, name)
}

func (m *Moves) pack(ctx context.Context, _ api.Owner, p packParams) (packResult, error) {
	done, err := m.take(ctx, p.ID)
	if err != nil {
		return packResult{}, err
	}
	defer done()

	folder := string(p.Folder)
	if had, closed, err := m.read(p.ID); err == nil {
		closed()
		if had.Folder != folder {
			return packResult{}, &api.Error{Code: api.CodeConflict, Message: fmt.Sprintf("the ID %s is already used for a package of %s; make a new ID for each package", p.ID, had.Folder)}
		}
	}

	packed := parcel{Manifest: manifest{Version: format, Folder: folder}}
	if p.Chat != nil {
		exported, err := m.opts.Chats.Export(ctx, *p.Chat)
		if err != nil {
			return packResult{}, err
		}
		packed.Manifest.Title = exported.Title
		if len(exported.Said) > 0 {
			packed.said = &exported
		}
	} else if packed.Manifest.Title, err = m.titleIn(ctx, folder); err != nil {
		return packResult{}, err
	}

	scratch, err := m.scratch()
	if err != nil {
		return packResult{}, err
	}
	defer os.RemoveAll(scratch)
	packed.bundle = filepath.Join(scratch, bundleEntry)
	work, err := m.opts.Files.Pack(ctx, folder, packed.bundle, sizeLimit)
	if err != nil {
		return packResult{}, err
	}
	packed.Manifest.Work = work
	size, err := packed.write(filepath.Join(scratch, "package"), m.path(p.ID))
	if err != nil {
		return packResult{}, err
	}
	return packResult{Bytes: size, Tip: work.Tip, Branch: work.Branch, Remote: work.Remote, Files: work.Files, Commits: work.Commits, Left: work.Left}, nil
}

// titleIn is the title of the chat a work tree was made for, which names a
// folder the work tree is in, or nothing for any other folder.
func (m *Moves) titleIn(ctx context.Context, folder string) (string, error) {
	for name := range strings.SplitSeq(folder, string(filepath.Separator)) {
		var chat id.Chat
		if chat.UnmarshalText([]byte(name)) != nil {
			continue
		}
		if found, ok, err := store.GetChat(ctx, m.opts.Store, chat); err != nil || ok {
			return found.Title, err
		}
	}
	return "", nil
}

func (m *Moves) remote(ctx context.Context, _ api.Owner, p remoteParams) (remoteResult, error) {
	address, err := m.opts.Files.Remote(ctx, string(p.Folder))
	return remoteResult{Remote: address}, err
}

func (m *Moves) match(ctx context.Context, _ api.Owner, p matchParams) (matchResult, error) {
	if strings.TrimSpace(p.Remote) == "" {
		return matchResult{}, &api.Error{Code: api.CodeBadRequest, Message: "moves.match: give the remote's address"}
	}
	paths, err := m.opts.Workspaces.Paths(ctx)
	if err != nil {
		return matchResult{}, err
	}
	folders, err := workspace.MatchRemote(ctx, paths, p.Remote)
	return matchResult{Folders: folders}, err
}

// opened is a package taken apart for one call.
type opened struct {
	*contents
	bundle string
	close  func()
}

// unpack takes a package's turn and its bundle out of it, and saves that the
// repository has refs of it, which Expire then removes.
func (m *Moves) unpack(ctx context.Context, name, folder string) (opened, error) {
	done, err := m.take(ctx, name)
	if err != nil {
		return opened{}, err
	}
	found, closeFile, err := m.read(name)
	if err != nil {
		done()
		return opened{}, err
	}
	scratch, err := m.scratch()
	if err != nil {
		closeFile()
		done()
		return opened{}, err
	}
	o := opened{contents: found, bundle: filepath.Join(scratch, bundleEntry), close: func() {
		_ = os.RemoveAll(scratch)
		closeFile()
		done()
	}}
	git, err := workspace.GitOf(ctx, folder)
	if err == nil && git.Common != "" {
		err = m.note(name, git.Common)
	}
	if err == nil {
		err = found.extract(bundleEntry, o.bundle)
	}
	if err != nil {
		o.close()
		return opened{}, err
	}
	return o, nil
}

func (m *Moves) open(ctx context.Context, _ api.Owner, p openParams) (openResult, error) {
	o, err := m.unpack(ctx, p.ID, string(p.Folder))
	if err != nil {
		return openResult{}, err
	}
	defer o.close()

	had, exists, err := store.GetChat(ctx, m.opts.Store, p.Chat)
	if err != nil {
		return openResult{}, err
	}
	branch := cmp.Or(p.Branch, chats.WorktreeBranch(p.Chat))
	unpacked, err := m.opts.Files.Unpack(ctx, string(p.Folder), o.bundle, p.ID, o.Work, p.Chat.String(), branch)
	if err != nil {
		return openResult{}, err
	}
	answer := openResult{Folder: unpacked.Folder, Branch: branch, Chat: o.Chat}
	if !o.Chat || exists && had.Folder == unpacked.Folder {
		return answer, nil
	}
	if err := m.makeChat(ctx, o.contents, p.Chat, unpacked.Folder); err != nil {
		unpacked.Undo()
		return openResult{}, err
	}
	return answer, nil
}

func (m *Moves) land(ctx context.Context, _ api.Owner, p landParams) (landResult, error) {
	o, err := m.unpack(ctx, p.ID, string(p.Folder))
	if err != nil {
		return landResult{}, err
	}
	defer o.close()

	branch := cmp.Or(p.Branch, "nyte/from-"+p.ID[len(p.ID)-8:])
	landed, err := m.opts.Files.Land(ctx, string(p.Folder), o.bundle, p.ID, o.Work, branch, cmp.Or(o.Title, "Changes made on another machine"))
	if err != nil {
		return landResult{}, err
	}
	return landResult{Branch: landed.Branch, Files: landed.Files, Mixed: landed.Mixed}, nil
}

func (m *Moves) apply(ctx context.Context, _ api.Owner, p applyParams) (applyResult, error) {
	o, err := m.unpack(ctx, p.ID, string(p.Folder))
	if err != nil {
		return applyResult{}, err
	}
	defer o.close()

	put, err := m.opts.Files.Apply(ctx, string(p.Folder), o.bundle, p.ID, o.Work)
	if err != nil {
		return applyResult{}, err
	}
	kind := applied
	if put.Conflicts {
		kind = conflicts
	}
	return applyResult{Kind: kind, Files: put.Files}, nil
}
