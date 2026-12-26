package resources

import (
	"cmp"
	"context"
	"errors"
	"fmt"
	"path"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/google/jsonschema-go/jsonschema"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/internal/poll"
	"github.com/interfaces-lab/nyte/server/internal/trust"
	"github.com/interfaces-lab/nyte/server/store"
)

const (
	lookEvery = time.Second

	descriptionLimit = 250
)

type Resources struct {
	// TrustChanged, where it is set, is told when the owner decided on a folder.
	TrustChanged func()

	// decided is what the owner decided, as the store has it. Git asks for it
	// before each of its commands. deciding is held while it changes.
	decided  atomic.Pointer[map[string]bool]
	deciding sync.Mutex

	store    *store.Store
	home     string
	catalogs *poll.Group[string, Catalog]
	added    func() Added

	cacheMu sync.Mutex
	cached  map[string]*cachedSkills
}

type (
	Added struct {
		Sections []Section
		Skills   []Skill
	}

	Scope string

	ContextFile struct {
		ID    string `json:"id"`
		Name  string `json:"name"`
		Scope Scope  `json:"scope"`
		Path  string `json:"path"`
	}
	Skill struct {
		Name        string `json:"name"`
		Description string `json:"description"`
		Scope       Scope  `json:"scope"`
		Path        string `json:"path"`

		manual bool
	}
	Catalog struct {
		api.Object
		Home         string        `json:"home,omitzero"`
		Trusted      bool          `json:"trusted"`
		ContextFiles []ContextFile `json:"context_files"`
		Skills       []Skill       `json:"skills"`
	}
	Instructions struct {
		Sections []Section `json:"sections"`
		System   string    `json:"system,omitzero"`
		Append   string    `json:"append,omitzero"`
	}
	Section struct {
		ID    string `json:"id"`
		Order int    `json:"order"`
		Text  string `json:"text"`
	}
	folderParams struct {
		api.Object
		Folder string `json:"folder,omitzero"`
	}
	trustedFolders struct {
		api.Object
		Folders []string `json:"folders"`
	}
	trustParams struct {
		api.Object
		Folder  string `json:"folder"`
		Trusted bool   `json:"trusted,omitzero"`
	}
)

const (
	ScopeUser      Scope = "user"
	ScopeAncestor  Scope = "ancestor"
	ScopeProject   Scope = "project"
	ScopeExtension Scope = "extension"
)

func (Scope) JSONSchema() *jsonschema.Schema {
	return &jsonschema.Schema{Type: "string", Enum: []any{ScopeUser, ScopeAncestor, ScopeProject, ScopeExtension}}
}

func New(s *store.Store, home string, added func() Added) *Resources {
	if home != "" {
		home = filepath.Clean(home)
	}
	r := &Resources{store: s, home: home, added: added, cached: map[string]*cachedSkills{}}
	r.catalogs = poll.New(func(ctx context.Context, folder string) (Catalog, error) {
		found, err := r.find(ctx, folder, scanCatalog)
		return found.catalog(r.home), err
	}, func(bool, time.Duration) time.Duration { return lookEvery })
	return r
}

func (r *Resources) Methods() []api.Method {
	const folder = " folder is the chat's absolute path. Without one, only the home's are found."
	return []api.Method{
		api.Stream("catalog.watch", "Follow what a folder brings to a chat: its context files and its skills. The call stays open and sends the whole catalog again whenever it has changed: replace what you hold. A file's change shows within a second. A context file is the first of AGENTS.override.md, AGENTS.md, AGENTS.MD, CLAUDE.md and CLAUDE.MD found in the .nyte folder of the owner's home (scope user), in each folder above the chat's from the root down (ancestor), and in the chat's folder (project). A file found twice, through a link or as a worktree's main checkout, counts once. Every run in the folder is given them, in that order. A skill is a folder, not a hidden one, holding a SKILL.md, in .nyte/skills, .agents/skills or .gemini/skills of the chat's folder (project) or the home (user). Its name and description come from the file's front matter, the name falling back to the folder's. A folder inside a skills folder that holds its own SKILL.md, up to six folders down and leaving out hidden folders and node_modules, is a skill too, named by its path from the skills folder, such as react-native-best-practices/references/svg. A project skill hides a home skill of the same name once the folder is trusted; until then a run is given the home one, and skills lists both. home is the owner's home folder, the one the user skills are found in, so a client can show those paths from it and make a skill there; it is absent when the server has none. trusted says whether the owner trusts the folder: until workspace.trust does, context_files has only the home's, and a run is given neither the folder's .nyte/SYSTEM.md and .nyte/APPEND_SYSTEM.md, the home's counting instead, nor its skills in its list. skills lists them either way. Cancel the request to stop."+folder, r.watch, api.Repeatable),
		api.Define("workspace.trust", "Say whether the owner trusts a folder, which decides four things. One is what the folder preloads into every run's prompt: its context files and those of the folders above it, its .nyte/SYSTEM.md and .nyte/APPEND_SYSTEM.md, and its skills in the list of skills a run is given. The other is what the folder may have started: the commands and language servers its .nyte/code.json declares, as checkers for code.check, as test runners for tests.run, and as the way a built-in language server is started there, and with them the folder's own language servers, such as those in its node_modules/.bin, and what a language server would load or run there, such as the folder's TypeScript, Python or Rust toolchain. In a folder that is not trusted none of those is started, and each answer that would have used one says so. What a caller asks to have run is run in every folder: its tests with tests.run and profile.capture, its programs with debug.launch, a terminal, and an agent with its tools. Nothing in the file can make its folder trusted: only this call does, and the file is read again by each call, as it is then. The third is what the folder's git repository may start: the filters, hooks and other programs its own config names, and its hook files. In a folder that is not trusted git runs without them, git.status names them in withheld, and a call that would write a file or commit without one is refused. The owner's own, from their git config, run in every folder. The fourth is what Codex keeps of its own: in a trusted folder it marks the repository as trusted in the owner's ~/.codex/config.toml and loads the project's .codex/config.toml with the MCP servers in it. In a folder that is not trusted, or in a repository that isn't trusted whole, Nyte has it mark nothing, and it loads them only where it trusts the folder already. In a folder the owner denied it loads none of them, whatever it has marked. Nothing here takes back what Codex has marked. Trust touches nothing else: tools, files and the catalog's skills work the same either way. A folder nobody has decided on is untrusted, except a linked worktree, which is trusted as its repository's main checkout is, or as the repository is when it is bare. Folders are compared by where they really are, so a decision counts under every name that leads to the folder. A folder denied in the main checkout is denied in a worktree too, unless the worktree's own was decided on by itself. What can't be told for sure is not trusted. A decision covers the folders below it that have none of their own, up to the home, which is never trusted: its files are the owner's already. A run claimed after the call reads the folder as decided, and catalog.watch sends the catalog again.", r.trust),
		api.Define("workspace.trusted", "List the folders the owner trusts, by path with links followed, each once, as workspace.trust decided. A folder below one of them is trusted too unless workspace.trust decided otherwise for it, and is listed only when it was decided on by itself. Call workspace.trust for a folder without trusted to take its trust back.", r.trusted, api.Repeatable),
	}
}

func (r *Resources) Instructions(ctx context.Context, folder string) (Instructions, error) {
	if folder != "" {
		folder = filepath.Clean(folder)
	}
	found, err := r.find(ctx, folder, scanInstructions)
	if err != nil {
		return Instructions{}, err
	}

	out := Instructions{System: found.system, Append: found.appended}
	if len(found.contexts) > 0 {
		var b strings.Builder
		b.WriteString("Instructions from the user and the project, in order; later files are more specific:")
		for _, f := range found.contexts {
			b.WriteString("\n\n# ")
			b.WriteString(f.file.Path)
			b.WriteString("\n\n")
			b.WriteString(strings.TrimSpace(f.content))
		}
		out.Sections = append(out.Sections, Section{ID: "project-context", Order: 10, Text: b.String()})
	}
	out.Sections = append(out.Sections, r.added().Sections...)
	if len(found.preloaded) > 0 {
		skills := slices.Clone(found.preloaded)
		slices.SortStableFunc(skills, func(a, b Skill) int {
			return cmp.Or(cmp.Compare(a.Scope, b.Scope), cmp.Compare(filepath.Dir(filepath.Dir(a.Path)), filepath.Dir(filepath.Dir(b.Path))))
		})
		var b strings.Builder
		b.WriteString("Skills: when a skill's name or description matches the task, read <folder>/<skill>/SKILL.md. Use one marked * only when the user names it.")
		var group string
		for _, s := range skills {
			dir := filepath.Dir(s.Path)
			separator := ", "
			if parent := filepath.Dir(dir); parent != group {
				group = parent
				if rest, ok := strings.CutPrefix(parent, r.home+string(filepath.Separator)); ok && r.home != "" {
					parent = "~/" + rest
				}
				fmt.Fprintf(&b, "\nIn %s:", parent)
				separator = " "
			}
			if s.Scope == ScopeProject {
				separator = "\n- "
			}
			folder := filepath.Base(dir)
			b.WriteString(separator + folder)
			if path.Base(s.Name) != folder {
				fmt.Fprintf(&b, " (%s)", s.Name)
			}
			if s.manual {
				b.WriteString("*")
			}
			if s.Scope != ScopeProject || s.Description == "" {
				continue
			}
			description := s.Description
			if len(description) > descriptionLimit {
				description = strings.ToValidUTF8(description[:descriptionLimit], "") + "…"
			}
			b.WriteString(": " + description)
		}
		out.Sections = append(out.Sections, Section{ID: "skills", Order: 90, Text: b.String()})
	}
	return out, nil
}

func (r *Resources) watch(ctx context.Context, _ api.Owner, p folderParams, emit func(Catalog) error) (api.None, error) {
	folder, err := cleanFolder("catalog.watch", p.Folder)
	if err != nil {
		return api.None{}, err
	}
	return api.None{}, r.catalogs.Watch(ctx, folder, emit)
}

func (r *Resources) trust(ctx context.Context, _ api.Owner, p trustParams) (api.None, error) {
	folder, err := cleanFolder("workspace.trust", p.Folder)
	if err != nil {
		return api.None{}, err
	}
	if folder == "" || r.home != "" && trust.Same(folder, r.home) {
		return api.None{}, &api.Error{Code: api.CodeBadRequest, Message: fmt.Sprintf("workspace.trust: folder is %q; give a folder other than the home, whose files are the owner's already", p.Folder)}
	}
	r.deciding.Lock()
	defer r.deciding.Unlock()
	decisions, err := r.decisions(ctx)
	if err != nil {
		return api.None{}, err
	}
	forget, names := trust.Names(decisions, folder, p.Trusted)
	if err := r.store.Write(ctx, func(tx *store.Tx) error { return store.PutTrust(ctx, tx, forget, names, p.Trusted) }); err != nil {
		return api.None{}, err
	}
	if err := r.Load(context.WithoutCancel(ctx)); err != nil {
		r.decided.Store(nil) // Nothing is trusted that can't be read.
		return api.None{}, err
	}
	r.catalogs.Kick()
	if r.TrustChanged != nil {
		r.TrustChanged()
	}
	return api.None{}, nil
}

func (r *Resources) trusted(ctx context.Context, _ api.Owner, _ api.None) (trustedFolders, error) {
	decisions, err := r.decisions(ctx)
	if err != nil {
		return trustedFolders{}, err
	}
	return trustedFolders{Folders: trust.Folders(decisions)}, nil
}

// Load reads what the owner decided, for Trusts.
func (r *Resources) Load(ctx context.Context) error {
	decisions, err := r.decisions(ctx)
	if err == nil {
		r.decided.Store(&decisions)
	}
	return err
}

// Trusts says whether the owner trusts a folder, and the whole of it.
func (r *Resources) Trusts(ctx context.Context, folder string) (trusted, whole bool, err error) {
	decided := r.decided.Load()
	if decided == nil {
		return false, false, nil
	}
	decisions := *decided
	if trusted, err = trust.Of(ctx, decisions, folder, r.home); err != nil || !trusted {
		return false, false, err
	}
	denied, err := trust.Below(ctx, decisions, folder)
	return true, denied == "" && err == nil, err
}

// Trust is what the owner decided that counts for a folder.
func (r *Resources) Trust(ctx context.Context, folder string) (trust.Answer, error) {
	decided := r.decided.Load()
	if decided == nil {
		return trust.Answer{}, nil
	}
	return trust.Ask(ctx, *decided, folder, r.home)
}

// DeniedBelow is a folder below one that the owner denied, or nothing.
func (r *Resources) DeniedBelow(ctx context.Context, folder string) (string, error) {
	decided := r.decided.Load()
	if decided == nil {
		return "", nil
	}
	return trust.Below(ctx, *decided, folder)
}

// AgentTrust is what an agent with a trust of its own is told of a folder:
// whether the owner trusts it and the whole of the repository it is in, and the
// folders it has to take for untrusted. What can't be told is not trusted.
func (r *Resources) AgentTrust(ctx context.Context, folder string) (trusted bool, distrust []string, err error) {
	decided := r.decided.Load()
	if folder == "" {
		return false, nil, nil
	}
	if decided == nil {
		return false, nil, errors.New("what the owner decided to trust can't be read")
	}
	folder = filepath.Clean(folder)
	if distrust, err = trust.Distrust(ctx, *decided, folder, r.home); err != nil || len(distrust) > 0 {
		return false, distrust, err
	}
	trusted, err = trust.Repository(ctx, *decided, folder, r.home)
	return trusted, nil, err
}

func (r *Resources) decisions(ctx context.Context) (map[string]bool, error) {
	var decisions map[string]bool
	err := r.store.Read(ctx, func(from *store.Snapshot) (err error) {
		decisions, err = store.GetTrust(ctx, from)
		return err
	})
	return decisions, err
}

func (r *Resources) find(ctx context.Context, folder string, mode scanMode) (scanned, error) {
	var decisions map[string]bool
	if folder != "" {
		var err error
		if decisions, err = r.decisions(ctx); err != nil {
			return scanned{}, err
		}
	}
	yes, err := trust.Of(ctx, decisions, folder, r.home)
	if err != nil {
		return scanned{}, err
	}
	decided := untrusted
	if yes {
		decided = trusted
	}
	return r.scan(folder, decided, mode, r.added().Skills), nil
}

func (s scanned) catalog(home string) Catalog {
	files := make([]ContextFile, len(s.contexts))
	for i, f := range s.contexts {
		files[i] = f.file
	}
	return Catalog{Home: home, Trusted: s.trusted, ContextFiles: files, Skills: s.skills}
}

func cleanFolder(method, folder string) (string, error) {
	if folder == "" {
		return "", nil
	}
	if !filepath.IsAbs(folder) {
		return "", &api.Error{Code: api.CodeBadRequest, Message: fmt.Sprintf("%s: folder is %q; give an absolute path", method, folder)}
	}
	return filepath.Clean(folder), nil
}
