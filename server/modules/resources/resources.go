// Package resources finds what a folder brings to an agent's prompt: context
// files such as AGENTS.md, skills, and the SYSTEM.md files that replace or
// extend the system prompt. It serves each folder's catalog to clients, keeps
// the owner's decision on whether to trust a folder, and builds the
// instructions each run is given, with the prompt sections and skills that
// extensions add.
package resources

import (
	"cmp"
	"context"
	"fmt"
	"path"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"github.com/google/jsonschema-go/jsonschema"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/internal/poll"
	"github.com/interfaces-lab/nyte/server/store"
)

const (
	lookEvery = time.Second

	// descriptionLimit is how many bytes of a skill's description a run's
	// prompt carries. The catalog keeps the whole of it.
	descriptionLimit = 250
)

// Resources is the service that serves folder catalogs, keeps trust
// decisions and builds run instructions. Its methods are safe for concurrent
// use once [Resources.Add] has been called.
type Resources struct {
	store    *store.Store
	home     string
	catalogs *poll.Group[string, Catalog]
	adder    Adder

	cacheMu sync.Mutex
	cached  map[string]*cachedSkills
}

type (
	// Added holds the prompt sections and skills that extensions add.
	Added struct {
		Sections []Section
		Skills   []Skill
	}
	// Adder reports the prompt sections and skills that extensions add. Its
	// Added method is called for every catalog and every run, so it should
	// be quick.
	Adder interface{ Added() Added }

	// Scope says where a context file or skill was found.
	Scope string

	// ContextFile is a context file, such as AGENTS.md, found for a folder.
	// ID is unique within a catalog. Name is the file's base name.
	ContextFile struct {
		ID    string `json:"id"`
		Name  string `json:"name"`
		Scope Scope  `json:"scope"`
		Path  string `json:"path"`
	}
	// Skill is a skill found for a folder. Path is the absolute path of its
	// SKILL.md, and Description comes from that file's front matter. The
	// description of catalog.watch says how a skill is named.
	Skill struct {
		Name        string `json:"name"`
		Description string `json:"description"`
		Scope       Scope  `json:"scope"`
		Path        string `json:"path"`
	}
	// Catalog is what catalog.watch sends for a folder: its context files and
	// skills, whether the owner trusts it, and the home the user scope's
	// files are found in.
	Catalog struct {
		api.Object
		Home         string        `json:"home,omitzero"`
		Trusted      bool          `json:"trusted"`
		ContextFiles []ContextFile `json:"context_files"`
		Skills       []Skill       `json:"skills"`
	}
	// Instructions is what a run's prompt is built from. Sections go into the
	// prompt in their Order. System is the text of the SYSTEM.md that
	// replaces the system prompt, and Append that of the APPEND_SYSTEM.md
	// added after it. Either is empty when no such file applies.
	Instructions struct {
		Sections []Section `json:"sections"`
		System   string    `json:"system,omitzero"`
		Append   string    `json:"append,omitzero"`
	}
	// Section is one block of a run's prompt. ID names it, and Order places
	// it among the others, lowest first.
	Section struct {
		ID    string `json:"id"`
		Order int    `json:"order"`
		Text  string `json:"text"`
	}
	folderParams struct {
		api.Object
		Folder string `json:"folder,omitzero"`
	}
	trustParams struct {
		api.Object
		Folder  string `json:"folder"`
		Trusted bool   `json:"trusted,omitzero"`
	}
)

const (
	// ScopeUser is the .nyte folder of the owner's home.
	ScopeUser Scope = "user"
	// ScopeAncestor is a folder above the chat's.
	ScopeAncestor Scope = "ancestor"
	// ScopeProject is the chat's folder.
	ScopeProject Scope = "project"
	// ScopeExtension is a skill an extension adds.
	ScopeExtension Scope = "extension"
)

// JSONSchema returns the JSON Schema the API checks a Scope against.
func (Scope) JSONSchema() *jsonschema.Schema {
	return &jsonschema.Schema{Type: "string", Enum: []any{ScopeUser, ScopeAncestor, ScopeProject, ScopeExtension}}
}

// New returns the service. It keeps trust decisions in s, and finds the user
// scope's files in home. With home empty, there is no user scope.
func New(s *store.Store, home string) *Resources {
	if home != "" {
		home = filepath.Clean(home)
	}
	r := &Resources{store: s, home: home, cached: map[string]*cachedSkills{}}
	r.catalogs = poll.New(func(ctx context.Context, folder string) (Catalog, error) {
		found, err := r.find(ctx, folder, scanCatalog)
		return found.catalog(r.home), err
	}, func(bool, time.Duration) time.Duration { return lookEvery })
	return r
}

// Add has the catalogs and instructions include what adder adds. Call it
// once, before the service serves.
func (r *Resources) Add(adder Adder) { r.adder = adder }

func (r *Resources) added() Added {
	if r.adder == nil {
		return Added{}
	}
	return r.adder.Added()
}

// Methods returns the API methods the service serves.
func (r *Resources) Methods() []api.Method {
	const folder = " folder is the chat's absolute path. Without one, only the home's are found."
	return []api.Method{
		api.Stream("catalog.watch", "Follow what a folder brings to a chat: its context files and its skills. The call stays open and sends the whole catalog again whenever it has changed: replace what you hold. A file's change shows within a second. A context file is the first of AGENTS.override.md, AGENTS.md, AGENTS.MD, CLAUDE.md and CLAUDE.MD found in the .nyte folder of the owner's home (scope user), in each folder above the chat's from the root down (ancestor), and in the chat's folder (project). A file found twice, through a link or as a worktree's main checkout, counts once. Every run in the folder is given them, in that order. A skill is a folder, not a hidden one, holding a SKILL.md, in .nyte/skills, .agents/skills or .gemini/skills of the chat's folder (project) or the home (user). Its name and description come from the file's front matter, the name falling back to the folder's. A folder inside a skills folder that holds its own SKILL.md, up to six folders down and leaving out hidden folders and node_modules, is a skill too, named by its path from the skills folder, such as react-native-best-practices/references/svg. A project skill hides a home skill of the same name. home is the owner's home folder, the one the user skills are found in, so a client can show those paths from it and make a skill there; it is absent when the server has none. trusted says whether the owner trusts the folder: until workspace.trust does, context_files has only the home's, and a run is given neither the folder's .nyte/SYSTEM.md and .nyte/APPEND_SYSTEM.md, the home's counting instead, nor its skills in its list. skills lists them either way. Cancel the request to stop."+folder, r.watch, api.Repeatable),
		api.Define("workspace.trust", "Say whether the owner trusts what a folder preloads into every run's prompt: its context files and those of the folders above it, its .nyte/SYSTEM.md and .nyte/APPEND_SYSTEM.md, and its skills in the list of skills a run is given. Trust touches nothing else: tools, files and the catalog's skills work the same either way. A folder nobody has decided on is untrusted. A decision covers the folders below it that have none of their own, up to the home, which is never trusted: its files are the owner's already. A run claimed after the call reads the folder as decided, and catalog.watch sends the catalog again.", r.trust),
	}
}

// Instructions returns what a run in folder is given: a section with the
// context files, the sections extensions add, a section listing the skills,
// and the SYSTEM.md and APPEND_SYSTEM.md that apply. A folder the owner
// doesn't trust adds none of its own files. With folder empty, only the
// home's files apply. It fails only when the trust decisions can't be read.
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
		// List the skills under the folder that holds them, so a skill is
		// named by its own folder and no line repeats a path. A skill whose
		// name isn't its folder's has the name after the folder.
		skills := slices.Clone(found.preloaded)
		slices.SortStableFunc(skills, func(a, b Skill) int {
			return cmp.Or(cmp.Compare(a.Scope, b.Scope), cmp.Compare(filepath.Dir(filepath.Dir(a.Path)), filepath.Dir(filepath.Dir(b.Path))))
		})
		var b strings.Builder
		b.WriteString("Skills: when a skill's description matches the task, read <folder>/<skill>/SKILL.md.")
		var group string
		for _, s := range skills {
			dir := filepath.Dir(s.Path)
			if parent := filepath.Dir(dir); parent != group {
				group = parent
				if rest, ok := strings.CutPrefix(parent, r.home+string(filepath.Separator)); ok && r.home != "" {
					parent = "~/" + rest
				}
				fmt.Fprintf(&b, "\nIn %s:", parent)
			}
			folder := filepath.Base(dir)
			fmt.Fprintf(&b, "\n- %s", folder)
			if path.Base(s.Name) != folder {
				fmt.Fprintf(&b, " (%s)", s.Name)
			}
			description := cmp.Or(s.Description, "(no description)")
			if len(description) > descriptionLimit {
				// Cut at the last space, unless text without spaces, such as
				// Chinese or a URL, puts it far back: then at a character.
				end := strings.LastIndexByte(description[:descriptionLimit], ' ')
				if end < descriptionLimit/2 {
					end = descriptionLimit
					for !utf8.RuneStart(description[end]) {
						end--
					}
				}
				description = strings.TrimRight(description[:end], " ,;:") + "…"
			}
			b.WriteString(": ")
			b.WriteString(description)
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
	if folder == "" || folder == r.home {
		return api.None{}, &api.Error{Code: api.CodeBadRequest, Message: fmt.Sprintf("workspace.trust: folder is %q; give a folder other than the home, whose files are the owner's already", p.Folder)}
	}
	if err := r.store.Write(ctx, func(tx *store.Tx) error { return store.PutTrust(ctx, tx, folder, p.Trusted) }); err != nil {
		return api.None{}, err
	}
	r.catalogs.Kick()
	return api.None{}, nil
}

// find reads whether the owner trusts folder and scans what it brings,
// for a catalog or for a run as mode says.
func (r *Resources) find(ctx context.Context, folder string, mode scanMode) (scanned, error) {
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
	trust := untrusted
	if store.Trusted(decisions, folder, r.home) {
		trust = trusted
	}
	return r.scan(folder, trust, mode, r.added().Skills), nil
}

func (s scanned) catalog(home string) Catalog {
	files := make([]ContextFile, len(s.contexts))
	for i, f := range s.contexts {
		files[i] = f.file
	}
	return Catalog{Home: home, Trusted: s.trusted, ContextFiles: files, Skills: s.skills}
}

// cleanFolder cleans the folder a call to method gave. It refuses a relative
// path, and keeps an empty one empty.
func cleanFolder(method, folder string) (string, error) {
	if folder == "" {
		return "", nil
	}
	if !filepath.IsAbs(folder) {
		return "", &api.Error{Code: api.CodeBadRequest, Message: fmt.Sprintf("%s: folder is %q; give an absolute path", method, folder)}
	}
	return filepath.Clean(folder), nil
}
