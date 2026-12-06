// Package resources finds what a folder brings to a chat: the context files
// that instruct a model, the skills it may follow, and the commands a client
// offers after /. One scan of the folder, the folders above it and the
// owner's home feeds all three: the catalog a client shows, the sections a
// run's system prompt is made of, and running a command.
//
// Nothing is cached. A scan is a few dozen small reads, a run reads it once
// when it is claimed, and catalog.watch scans again every second and on
// every trust decision, so no file watcher has to cover links, ancestors and
// the home.
package resources

import (
	"context"
	"fmt"
	"path/filepath"
	"reflect"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/google/jsonschema-go/jsonschema"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/store"
)

// lookEvery is how often catalog.watch scans again. Nothing tells the
// server that a file in a folder above the chat's or in the home changed.
const lookEvery = time.Second

type Resources struct {
	store *store.Store

	// home is the owner's home folder, "" for none.
	home string

	mu sync.Mutex

	// changed is closed, and made again, whenever the owner decides on a
	// folder's trust.
	changed chan struct{}
}

// New finds resources in the folders chats name and in home, the owner's
// home folder. An empty home finds none of the owner's own.
func New(s *store.Store, home string) *Resources {
	return &Resources{store: s, home: home, changed: make(chan struct{})}
}

// Scope says where a context file or a skill was found: in the owner's home,
// in a folder above the chat's, or in the chat's folder.
type Scope string

const (
	ScopeUser     Scope = "user"
	ScopeAncestor Scope = "ancestor"
	ScopeProject  Scope = "project"
)

func (Scope) JSONSchema() *jsonschema.Schema {
	return &jsonschema.Schema{Type: "string", Enum: []any{ScopeUser, ScopeAncestor, ScopeProject}}
}

// ContextFile is a file of instructions every run in the folder is given.
type ContextFile struct {
	ID    string `json:"id"`
	Name  string `json:"name"`
	Scope Scope  `json:"scope"`
	Path  string `json:"path"`
}

// Skill is a SKILL.md a model reads when its description matches the task.
type Skill struct {
	Name        string `json:"name"`
	Description string `json:"description"`
	Scope       Scope  `json:"scope"`
	Path        string `json:"path"`
}

// Command is what a client offers after /.
type Command struct {
	Name        string `json:"name"`
	Description string `json:"description"`
}

// Catalog is what a folder brings to a chat.
type Catalog struct {
	api.Object

	Trusted      bool          `json:"trusted"`
	ContextFiles []ContextFile `json:"context_files"`
	Skills       []Skill       `json:"skills"`
	Commands     []Command     `json:"commands"`
}

// Instructions are what a folder adds to a run's system prompt.
type Instructions struct {
	// Sections are placed by their order among the engine's own.
	Sections []Section `json:"sections"`

	// System is the text of .nyte/SYSTEM.md, which replaces every section,
	// and Append the text of .nyte/APPEND_SYSTEM.md, which goes after them.
	System string `json:"system,omitzero"`
	Append string `json:"append,omitzero"`
}

// Section is one part of a system prompt. The engine wraps its text in a tag
// of its order and ID, such as <0010-project-context>.
type Section struct {
	ID    string `json:"id"`
	Order int    `json:"order"`
	Text  string `json:"text"`
}

type folderParams struct {
	api.Object

	Folder string `json:"folder,omitzero"`
}

type trustParams struct {
	api.Object

	Folder  string `json:"folder"`
	Trusted bool   `json:"trusted,omitzero"`
}

type runParams struct {
	api.Object

	Folder string `json:"folder,omitzero"`
	Name   string `json:"name"`
	Text   string `json:"text,omitzero"`
}

type ranResult struct {
	api.Object

	Text string `json:"text"`
}

func (r *Resources) Methods() []api.Method {
	const folder = " folder is the chat's absolute path; without one, only the home's are found."

	return []api.Method{
		api.Define("catalog.read", "Read what a folder brings to a chat once: the first event catalog.watch would send for the same params, as a plain result."+folder, r.read),
		api.Stream("catalog.watch", "Follow what a folder brings to a chat: its context files, its skills, and the commands to offer after /. The call stays open and sends the whole catalog again whenever it has changed; replace what you hold. A file's change shows within a second. A context file is the first of AGENTS.override.md, AGENTS.md, AGENTS.MD, CLAUDE.md and CLAUDE.MD found in the .nyte folder of the owner's home (scope user), in each folder above the chat's from the root down (ancestor), and in the chat's folder (project); a file found twice, through a link or as a worktree's main checkout, counts once. Every run in the folder is given them, in that order. A skill is a folder holding a SKILL.md, in .nyte/skills, .agents/skills or .gemini/skills of the chat's folder (project) or the home (user); its name and description come from the file's front matter, the name falling back to the folder's. A project skill hides a home skill of the same name. Every skill is also a command that commands.run runs. trusted says whether the owner trusts the folder: until workspace.trust does, the folder's own skills and its .nyte/SYSTEM.md and .nyte/APPEND_SYSTEM.md are left out, and the home's prompt files count instead; its context files count either way. Cancel the request to stop."+folder, r.watch),
		api.Define("workspace.trust", "Say whether the owner trusts a folder's own skills and its .nyte/SYSTEM.md and .nyte/APPEND_SYSTEM.md. A folder nobody has decided on is untrusted. A decision covers the folders below it that have none of their own, up to the home, which is never trusted: its files are the owner's already. A run claimed after the call reads the folder as decided, and catalog.watch sends the catalog again.", r.trust),
		api.Define("commands.run", "Run a command of the folder's catalog with the text typed after it, and answer with the message it makes; send that with chats.send. A skill's message asks the model to read the skill's file and follow it, with the text after. A name the catalog doesn't have is not found."+folder, r.run),
	}
}

// Instructions reads what folder, an absolute path or "" for none, and the
// owner's home add to a run's system prompt: the project context at order
// 10 and the skills at 90.
func (r *Resources) Instructions(ctx context.Context, folder string) (Instructions, error) {
	if folder != "" {
		folder = filepath.Clean(folder)
	}

	found, err := r.find(ctx, folder)
	if err != nil {
		return Instructions{}, err
	}

	instructions := Instructions{System: found.system, Append: found.appended}

	if len(found.contexts) > 0 {
		parts := []string{"Instructions from the user and the project, in order; later files are more specific:"}

		for _, file := range found.contexts {
			parts = append(parts, "# "+file.file.Path+"\n\n"+strings.TrimSpace(file.content))
		}

		instructions.Sections = append(instructions.Sections, Section{ID: "project-context", Order: 10, Text: strings.Join(parts, "\n\n")})
	}

	if len(found.skills) > 0 {
		lines := []string{"Skills: read a skill's file when its description matches the task."}

		for _, skill := range found.skills {
			description := skill.Description
			if description == "" {
				description = "(no description)"
			}

			lines = append(lines, fmt.Sprintf("- %s: %s (%s)", skill.Name, description, skill.Path))
		}

		instructions.Sections = append(instructions.Sections, Section{ID: "skills", Order: 90, Text: strings.Join(lines, "\n")})
	}

	return instructions, nil
}

func (r *Resources) read(ctx context.Context, _ api.Owner, p folderParams) (Catalog, error) {
	folder, err := cleanFolder("catalog.read", p.Folder)
	if err != nil {
		return Catalog{}, err
	}

	found, err := r.find(ctx, folder)

	return found.catalog(), err
}

func (r *Resources) watch(ctx context.Context, _ api.Owner, p folderParams, emit func(Catalog) error) (api.None, error) {
	folder, err := cleanFolder("catalog.watch", p.Folder)
	if err != nil {
		return api.None{}, err
	}

	look := time.NewTicker(lookEvery)
	defer look.Stop()

	var sent *Catalog

	for {
		r.mu.Lock()
		changed := r.changed
		r.mu.Unlock()

		found, err := r.find(ctx, folder)
		if err != nil {
			return api.None{}, err
		}

		if catalog := found.catalog(); sent == nil || !reflect.DeepEqual(catalog, *sent) {
			if err := emit(catalog); err != nil {
				return api.None{}, err
			}

			sent = &catalog
		}

		select {
		case <-changed:
		case <-look.C:
		case <-ctx.Done():
			return api.None{}, ctx.Err()
		}
	}
}

func (r *Resources) trust(ctx context.Context, _ api.Owner, p trustParams) (api.None, error) {
	folder, err := cleanFolder("workspace.trust", p.Folder)
	if err != nil {
		return api.None{}, err
	}

	if folder == "" || folder == r.home {
		return api.None{}, &api.Error{Code: api.CodeBadRequest, Message: fmt.Sprintf("workspace.trust: folder is %q; give a folder other than the home, whose files are the owner's already", p.Folder)}
	}

	if err := r.store.Write(ctx, func(tx *store.Tx) error { return store.PutTrust(ctx, tx, folder, p.Trusted) }); err != nil {
		return api.None{}, err
	}

	r.mu.Lock()
	close(r.changed)
	r.changed = make(chan struct{})
	r.mu.Unlock()

	return api.None{}, nil
}

func (r *Resources) run(ctx context.Context, _ api.Owner, p runParams) (ranResult, error) {
	folder, err := cleanFolder("commands.run", p.Folder)
	if err != nil {
		return ranResult{}, err
	}

	found, err := r.find(ctx, folder)
	if err != nil {
		return ranResult{}, err
	}

	at := slices.IndexFunc(found.skills, func(skill Skill) bool { return skill.Name == p.Name })
	if at < 0 {
		return ranResult{}, &api.Error{Code: api.CodeNotFound, Message: fmt.Sprintf("commands.run: the catalog has no command %q", p.Name)}
	}

	escape := strings.NewReplacer("&", "&amp;", `"`, "&quot;", "<", "&lt;")
	skill := found.skills[at]
	text := `<skill name="` + escape.Replace(skill.Name) + `" location="` + escape.Replace(skill.Path) + "\">\nRead the skill's file at its location and follow it.\n</skill>"

	if typed := strings.TrimSpace(p.Text); typed != "" {
		text += "\n\n" + typed
	}

	return ranResult{Text: text}, nil
}

// find scans folder, trusted as the owner decided: by the decision for it or
// for the nearest folder above it, short of the home.
func (r *Resources) find(ctx context.Context, folder string) (scanned, error) {
	var decisions map[string]bool

	if folder != "" {
		err := r.store.Read(ctx, func(from *store.Snapshot) error {
			var err error

			decisions, err = store.GetTrust(ctx, from)

			return err
		})
		if err != nil {
			return scanned{}, err
		}
	}

	trusted := false

	for at := folder; at != "" && at != r.home; at = filepath.Dir(at) {
		if decided, ok := decisions[at]; ok {
			trusted = decided

			break
		}

		if at == filepath.Dir(at) {
			break
		}
	}

	return scan(folder, r.home, trusted), nil
}

func (s scanned) catalog() Catalog {
	catalog := Catalog{Trusted: s.trusted, ContextFiles: make([]ContextFile, len(s.contexts)), Skills: s.skills, Commands: make([]Command, len(s.skills))}

	for i, file := range s.contexts {
		catalog.ContextFiles[i] = file.file
	}

	for i, skill := range s.skills {
		catalog.Commands[i] = Command{Name: skill.Name, Description: skill.Description}
	}

	return catalog
}

// cleanFolder refuses a folder that isn't an absolute path. "" stays "".
func cleanFolder(method, folder string) (string, error) {
	if folder == "" {
		return "", nil
	}

	if !filepath.IsAbs(folder) {
		return "", &api.Error{Code: api.CodeBadRequest, Message: fmt.Sprintf("%s: folder is %q; give an absolute path", method, folder)}
	}

	return filepath.Clean(folder), nil
}
