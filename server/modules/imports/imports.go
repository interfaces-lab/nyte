// Package imports brings the chats Claude Code and Codex had on this machine
// into Nyte, each going on in the same session of its agent.
package imports

import (
	"bytes"
	"cmp"
	"context"
	"crypto/sha256"
	"encoding/json/v2"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"time"
	"uuid"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/chats"
	"github.com/interfaces-lab/nyte/server/internal/id"
	"github.com/interfaces-lab/nyte/server/modules/models"
	"github.com/interfaces-lab/nyte/server/modules/workspaces"
	"github.com/interfaces-lab/nyte/server/store"
)

const (
	scanDays     = 30
	sessionLimit = 1000
	importing    = 4
)

type Options struct {
	Store      *store.Store
	Chats      *chats.Chats
	Models     *models.Models
	Workspaces *workspaces.Workspaces
	// Attachments is the folder the files of the chats' messages are kept in.
	Attachments string
	// Home is the owner's home folder, where ~/.claude and ~/.codex are.
	Home   string
	Getenv func(string) string
}

type Imports struct {
	opts    Options
	service *api.Service
	read    api.Callback[readParams, Said, readResult]
}

func New(opts Options) *Imports {
	service := api.NewService[api.Engine]("imports", "What the engine does to bring the owner's Claude Code and Codex chats into Nyte with imports.run. The server finds each session's file, and the latest engine connection that serves imports reads it.")
	return &Imports{
		opts:    opts,
		service: service,
		read:    api.StreamCallback[readParams, Said, readResult](service, "imports.read", "Read one session of Claude Code or Codex for imports.run: provider names the agent, id is the agent's own ID for the session, path the file the server found it in and folder where it ran. Send what was said in it as events, oldest first, the way a run of that agent would have saved it, each a message with at, when it was written in milliseconds since the epoch: the owner's messages as user, the agent's text, thinking and tool calls as assistant, each call's result as tool with the call's ID in call, and a summary the agent went on from as compaction. Leave out what the agent wrote there for itself, such as a command's output or its own instructions. Answer with model, the ID of the model the session last answered with, when it says. Fail with the reason when the session can't be read."),
	}
}

type (
	// Session is a Claude Code or Codex session imports.scan lists.
	Session struct {
		Provider    string `json:"provider" jsonschema:"the agent that ran it, as models.watch names it: claude-code or codex-cli"`
		ID          string `json:"id" jsonschema:"the agent's own ID for the session"`
		Folder      string `json:"folder" jsonschema:"the absolute path it ran in"`
		Title       string `json:"title"`
		UpdatedAt   int64  `json:"updated_at" jsonschema:"when it last changed, in milliseconds since the epoch"`
		Continuable bool   `json:"continuable"`
	}
	scanParams struct {
		api.Object
		Since int64 `json:"since,omitzero" jsonschema:"in milliseconds since the epoch; 30 days ago when left out"`
	}
	scanResult struct {
		api.Object
		Sessions []Session `json:"sessions"`
	}
	Named struct {
		Provider string `json:"provider"`
		ID       string `json:"id"`
	}
	runParams struct {
		api.Object
		Sessions []Named `json:"sessions"`
	}
	Made struct {
		Provider string  `json:"provider"`
		ID       string  `json:"id"`
		Chat     id.Chat `json:"chat"`
	}
	Failed struct {
		Provider string `json:"provider"`
		ID       string `json:"id"`
		Message  string `json:"message"`
	}
	runResult struct {
		api.Object
		Chats  []Made   `json:"chats"`
		Failed []Failed `json:"failed"`
	}
	readParams struct {
		api.Object
		Provider string `json:"provider"`
		ID       string `json:"id"`
		Path     string `json:"path"`
		Folder   string `json:"folder"`
	}
	// Said is a message of a session as the engine reads it.
	Said struct {
		api.Object
		At      int64         `json:"at" jsonschema:"when it was written, in milliseconds since the epoch"`
		Role    chats.Role    `json:"role"`
		Parts   []chats.Part  `json:"parts"`
		Call    string        `json:"call,omitzero" jsonschema:"on a tool result, the ID of its call"`
		Outcome chats.Outcome `json:"outcome,omitzero"`
	}
	readResult struct {
		api.Object
		Model string `json:"model,omitzero"`
	}
)

func (i *Imports) Methods() []api.Method {
	return []api.Method{
		i.service.Method(),
		api.Define("imports.scan", "List the Claude Code and Codex sessions on the server's machine that changed since since, in milliseconds since the epoch, or in the last 30 days without it, newest first, to bring into Nyte with imports.run. Each has provider, the agent that ran it as models.watch names it, id, the agent's own ID for it, folder, the absolute path it ran in, title, the title the agent gave it or else its first message, on one line of at most 60 characters, and updated_at, when it last changed. continuable is false for a session Nyte can't go on with, because its folder is gone or is temporary, as the system's temporary folder and the folders Nyte makes in it to hand a chat over are. Claude Code's sessions are read from CLAUDE_CONFIG_DIR, or ~/.claude without it, and Codex's from CODEX_HOME, or ~/.codex without it, archived ones included. Left out are the sessions Nyte's own chats ran, those imported already, even when their chat was deleted since, subagents' sessions, sessions nobody wrote in, and runs that are no chat: claude -p and the Agent SDK, codex exec and Codex serving another agent.", i.scan, api.Repeatable),
		api.Define("imports.run", "Bring sessions imports.scan lists into Nyte, each by its provider and ID, as a chat of its own in the session's folder, titled as imports.scan titles it and read through. The chat holds what was said in the session, as a run of its agent would have saved it: the owner's messages, each starting a run, completed, and the agent's replies, thinking and tool calls with their results, without the files they wrote. It answers with the session's agent, on the model the session used while the agent offers it, or else the agent's first model, and its next run goes on in that same session, so the agent has all of it in context. Each chat's folder is added to the workspaces, as workspaces.add adds it, unless a workspace has it or a folder above it. Answers with the chats made, each with the session's provider and ID, in chats, and the sessions that weren't brought in, with why, in failed: one that isn't on the machine, isn't continuable, ran in one of Nyte's chats, is no chat, or whose chat was deleted, and one the engine couldn't read. The engine reads each session, so without one connected every session fails. A session imported already answers with its chat again and changes nothing, so the call is safe to send again.", i.run, api.Repeatable),
	}
}

// ChatOf is the ID of the chat a session is imported as, the same each time.
func ChatOf(provider, session string) id.Chat {
	sum := sha256.Sum256([]byte("nyte import\x00" + provider + "\x00" + session))
	var made uuid.UUID
	copy(made[:], sum[:16])
	made[6] = made[6]&0x0f | 0x80
	made[8] = made[8]&0x3f | 0x80
	var chat id.Chat
	if err := chat.UnmarshalText([]byte("chat_" + made.String())); err != nil {
		panic(err)
	}
	return chat
}

// sessions finds the sessions on disk and leaves out those Nyte's chats ran or
// that were imported, answering also with why each one left out was.
func (i *Imports) sessions(ctx context.Context, since time.Time, wanted map[key]bool) ([]session, map[key]string, error) {
	codexHome := cmp.Or(i.opts.Getenv("CODEX_HOME"), filepath.Join(i.opts.Home, ".codex"))
	all := files(cmp.Or(i.opts.Getenv("CLAUDE_CONFIG_DIR"), filepath.Join(i.opts.Home, ".claude")), codexHome, since, wanted)
	// The names Codex gave its threads, the last one each.
	names := map[string]string{}
	index, _ := os.ReadFile(filepath.Join(codexHome, "session_index.jsonl")) //nolint:gosec // G304: CODEX_HOME names where Codex keeps its threads.
	for line := range bytes.SplitSeq(index, []byte("\n")) {
		var named struct {
			ID   string `json:"id"`
			Name string `json:"thread_name"`
		}
		if json.Unmarshal(line, &named) == nil && named.ID != "" && strings.TrimSpace(named.Name) != "" {
			names[named.ID] = named.Name
		}
	}
	slots := make(chan struct{}, readers)
	var wg sync.WaitGroup
	for at := range all {
		slots <- struct{}{}
		wg.Go(func() {
			defer func() { <-slots }()
			if all[at].provider == claudeCode {
				readClaude(&all[at])
			} else {
				readCodex(&all[at], names)
			}
		})
	}
	wg.Wait()

	gone := map[key]string{}
	err := i.opts.Store.Read(ctx, func(from *store.Snapshot) error {
		checkpoints, err := store.Blobs(ctx, from, "sessions/")
		if err != nil {
			return err
		}
		for name, value := range checkpoints {
			provider, _, _ := strings.Cut(strings.TrimPrefix(name, "sessions/"), "/")
			var checkpoint struct {
				Session string `json:"session"`
				Turns   []struct {
					Session string `json:"session"`
				} `json:"turns"`
			}
			if json.Unmarshal([]byte(value), &checkpoint) == nil {
				gone[key{provider, checkpoint.Session}] = "it ran in one of Nyte's chats"
				for _, turn := range checkpoint.Turns {
					gone[key{provider, turn.Session}] = "it ran in one of Nyte's chats"
				}
			}
		}
		for _, found := range all {
			chat := ChatOf(found.provider, found.id)
			if _, there, err := store.GetChat(ctx, from, chat); err != nil {
				return err
			} else if there {
				gone[found.key] = ""
				continue
			}
			if deleted, err := store.Deleted(ctx, from, chat); err != nil {
				return err
			} else if deleted {
				gone[found.key] = fmt.Sprintf("it was imported as chat %s, which was deleted", chat)
			}
		}
		return nil
	})
	return all, gone, err
}

func (i *Imports) scan(ctx context.Context, _ api.Owner, p scanParams) (scanResult, error) {
	since := time.Now().AddDate(0, 0, -scanDays)
	if p.Since != 0 {
		since = time.UnixMilli(p.Since)
	}
	all, gone, err := i.sessions(ctx, since, nil)
	if err != nil {
		return scanResult{}, err
	}
	result := scanResult{Sessions: []Session{}}
	for _, found := range all {
		if _, left := gone[found.key]; left || found.left != "" {
			continue
		}
		result.Sessions = append(result.Sessions, Session{Provider: found.provider, ID: found.id, Folder: found.folder, Title: found.title, UpdatedAt: found.updated.UnixMilli(), Continuable: unfit(found.folder) == ""})
	}
	slices.SortStableFunc(result.Sessions, func(a, b Session) int { return cmp.Compare(b.UpdatedAt, a.UpdatedAt) })
	return result, nil
}

func (i *Imports) run(ctx context.Context, _ api.Owner, p runParams) (runResult, error) {
	if len(p.Sessions) > sessionLimit {
		return runResult{}, &api.Error{Code: api.CodeBadRequest, Message: fmt.Sprintf("imports.run: %d sessions are named; name at most %d at a time", len(p.Sessions), sessionLimit)}
	}
	wanted := map[key]bool{}
	var named []key
	for _, s := range p.Sessions {
		k := key{s.Provider, s.ID}
		if !wanted[k] {
			wanted[k] = true
			named = append(named, k)
		}
	}
	all, gone, err := i.sessions(ctx, time.Time{}, wanted)
	if err != nil {
		return runResult{}, err
	}

	byKey := make(map[key]session, len(all))
	for _, found := range all {
		byKey[found.key] = found
	}
	outcomes := make([]string, len(named))
	slots := make(chan struct{}, importing)
	var wg sync.WaitGroup
	for at, k := range named {
		found, there := byKey[k]
		why, left := gone[k]
		switch {
		case !there:
			outcomes[at] = "no session of this agent with this ID is on the server's machine"
		case left:
			outcomes[at] = why
		case found.left != "":
			outcomes[at] = found.left
		default:
			if outcomes[at] = unfit(found.folder); outcomes[at] == "" {
				slots <- struct{}{}
				wg.Go(func() {
					defer func() { <-slots }()
					if err := i.bring(ctx, found); err != nil {
						outcomes[at] = err.Error()
					}
				})
			}
		}
	}
	wg.Wait()

	result := runResult{Chats: []Made{}, Failed: []Failed{}}
	var folders []string
	for at, k := range named {
		if outcomes[at] != "" {
			result.Failed = append(result.Failed, Failed{Provider: k.provider, ID: k.id, Message: outcomes[at]})
			continue
		}
		result.Chats = append(result.Chats, Made{Provider: k.provider, ID: k.id, Chat: ChatOf(k.provider, k.id)})
		if folder := byKey[k].folder; !slices.Contains(folders, folder) {
			folders = append(folders, folder)
		}
	}
	if len(folders) > 0 {
		if err := i.opts.Workspaces.Include(ctx, folders); err != nil {
			return runResult{}, err
		}
	}
	return result, nil
}

// bring reads a session through the engine and makes its chat, with the
// checkpoint that has the agent's next run go on in the session.
func (i *Imports) bring(ctx context.Context, found session) error {
	var said []chats.Said
	read, err := i.read.Call(ctx, readParams{Provider: found.provider, ID: found.id, Path: found.path, Folder: found.folder}, func(s Said) error {
		said = append(said, chats.Said{At: time.UnixMilli(s.At), Message: chats.Message{Role: s.Role, Parts: s.Parts, Call: s.Call, Outcome: s.Outcome}})
		return nil
	})
	if err != nil {
		return fmt.Errorf("the engine couldn't read it: %w", models.EngineError(err))
	}
	known := found.updated
	for at := range slices.Backward(said) {
		if said[at].At.UnixMilli() <= 0 {
			said[at].At = known
		}
		known = said[at].At
	}

	model := store.Model{Provider: found.provider, ID: pick(i.opts.Models.Listed(found.provider), read.Model)}
	if model.ID == "" {
		return fmt.Errorf("the session doesn't say which model it used, and %s offers none now; sign in to it, then import again", found.provider)
	}
	chat := ChatOf(found.provider, found.id)
	return i.opts.Chats.Import(ctx, chats.Imported{ID: chat, Title: found.title, Folder: found.folder, Model: model, Said: said}, func(tx *store.Tx, last id.Entry) error {
		checkpoint, err := json.Marshal(struct {
			Session   string   `json:"session"`
			CWD       string   `json:"cwd"`
			LastEntry id.Entry `json:"lastEntry"`
		}{found.id, found.folder, last})
		if err != nil {
			return err
		}
		_, err = store.PutBlob(ctx, tx, "sessions/"+found.provider+"/"+chat.String(), string(checkpoint))
		return err
	})
}

// pick chooses the model an imported chat answers with: the one the session
// used, when its agent offers it under that ID or under the name of its family,
// such as opus for claude-opus-4-5; else the agent's first; else, while the
// agent offers none, the one the session used, which may be none.
func pick(offered []string, used string) string {
	if slices.Contains(offered, used) {
		return used
	}
	words := strings.FieldsFunc(used, func(r rune) bool { return r == '-' || r == '.' || r == '/' })
	for _, listed := range offered {
		family, _, _ := strings.Cut(listed, "[")
		if slices.Contains(words, family) {
			return listed
		}
	}
	if len(offered) > 0 {
		return offered[0]
	}
	return used
}
