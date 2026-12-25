package language

import (
	"encoding/json/jsontext"
	"encoding/json/v2"
	"errors"
	"io/fs"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"

	"github.com/interfaces-lab/nyte/server/workspace"
)

const (
	fileCreated = 1
	fileChanged = 2
	fileDeleted = 3
)

type (
	watcher struct {
		glob *regexp.Regexp
		kind int
	}
	fileEvent struct {
		URI  string `json:"uri"`
		Type int    `json:"type"`
	}
	fileFilter struct {
		Scheme  string `json:"scheme"`
		Pattern struct {
			Glob    string `json:"glob"`
			Matches string `json:"matches"`
			Options struct {
				IgnoreCase bool `json:"ignoreCase"`
			} `json:"options"`
		} `json:"pattern"`
	}
	pathFilter struct {
		glob    *regexp.Regexp
		matches string
	}
	pathFilters []pathFilter
	renames     struct{ will, did pathFilters }
)

func (in *instance) register(params jsontext.Value) {
	var p struct {
		Registrations []struct {
			ID              string `json:"id"`
			Method          string `json:"method"`
			RegisterOptions struct {
				Watchers []struct {
					GlobPattern jsontext.Value `json:"globPattern"`
					Kind        *int           `json:"kind"`
				} `json:"watchers"`
			} `json:"registerOptions"`
		} `json:"registrations"`
	}
	if json.Unmarshal(params, &p) != nil {
		return
	}
	in.mu.Lock()
	defer in.mu.Unlock()
	for _, r := range p.Registrations {
		in.dynamic[r.ID] = r.Method
		if r.Method != "workspace/didChangeWatchedFiles" {
			continue
		}
		var watchers []watcher
		for _, w := range r.RegisterOptions.Watchers {
			glob, ok := globPattern(w.GlobPattern)
			if !ok {
				continue
			}
			kind := 7
			if w.Kind != nil {
				kind = *w.Kind
			}
			watchers = append(watchers, watcher{glob: glob, kind: kind})
		}
		in.watchers[r.ID] = watchers
	}
	if len(in.watchers) > 0 && in.watch == nil && !in.unwatched {
		if watch, err := workspace.WatchDisk(in.folder, in.changedOnDisk); err == nil {
			in.watch = watch
		}
	}
}

func (in *instance) unregister(params jsontext.Value) {
	var p struct {
		Unregisterations []struct {
			ID string `json:"id"`
		} `json:"unregisterations"`
	}
	if json.Unmarshal(params, &p) != nil {
		return
	}
	in.mu.Lock()
	defer in.mu.Unlock()
	for _, r := range p.Unregisterations {
		delete(in.watchers, r.ID)
		delete(in.dynamic, r.ID)
	}
}

// A path that is there is changed, and then created when the system says it
// was made or moved in there: the system may say so of a file made a moment
// before, and a server that took it for new alone would miss that it changed.
// Changed goes first because tsc --lsp drops a change that follows a create in
// the same batch.
func (in *instance) changedOnDisk(events []workspace.DiskEvent) {
	in.mu.Lock()
	var watchers []watcher
	for _, registered := range in.watchers {
		watchers = append(watchers, registered...)
	}
	in.mu.Unlock()

	// A change to a file can change whether the server loads it, and a change
	// to what marks a project whether it loads any file. The system names a
	// file by where the root's links lead.
	roots := []string{in.root}
	if resolved, err := filepath.EvalSymlinks(in.root); err == nil {
		roots = append(roots, resolved)
	}
	touched, all := map[string]bool{}, false
	in.mu.Lock()
	for _, event := range events {
		if event.Rescan || slices.Contains(in.server.markers, filepath.Base(event.Path)) {
			in.loaded = nil
		}
		all = all || event.Rescan
		for _, root := range roots {
			if rel, err := filepath.Rel(root, event.Path); err == nil {
				delete(in.loaded, rel)
				touched[filepath.Join(in.root, rel)] = true
			}
		}
	}
	in.mu.Unlock()
	// A file the server is shown and no editor holds is shown again as it
	// is on disk now: the server answers for it from the text it was shown.
	in.syncing.Lock()
	for path := range in.shown {
		touched[filepath.Join(in.root, path)] = touched[filepath.Join(in.root, path)] || all
	}
	in.reshow(touched)
	in.syncing.Unlock()

	var changes []fileEvent
	seen := map[string]bool{}
	for _, event := range events {
		if event.Rescan || seen[event.Path] {
			continue
		}
		seen[event.Path] = true
		var types []int
		info, err := os.Lstat(event.Path)
		switch {
		case errors.Is(err, fs.ErrNotExist):
			types = []int{fileDeleted}
		case err != nil:
			continue
		case info.IsDir() && event.Made:
			types = []int{fileCreated}
		case info.IsDir():
			continue
		case event.Made:
			types = []int{fileChanged, fileCreated}
		default:
			types = []int{fileChanged}
		}
		for _, kind := range types {
			for _, w := range watchers {
				if w.kind&(1<<(kind-1)) != 0 && w.glob.MatchString(event.Path) {
					changes = append(changes, fileEvent{URI: fileURI(event.Path), Type: kind})
					break
				}
			}
		}
	}
	if len(changes) > 0 {
		_ = in.notify("workspace/didChangeWatchedFiles", struct {
			Changes []fileEvent `json:"changes"`
		}{Changes: changes})
	}
}

func globPattern(raw jsontext.Value) (*regexp.Regexp, bool) {
	var pattern string
	if json.Unmarshal(raw, &pattern) == nil {
		glob, err := regexp.Compile(anchor(pattern) + globRegexp(pattern) + "$")
		return glob, err == nil
	}
	var relative struct {
		BaseURI jsontext.Value `json:"baseUri"`
		Pattern string         `json:"pattern"`
	}
	if json.Unmarshal(raw, &relative) != nil {
		return nil, false
	}
	var base string
	if json.Unmarshal(relative.BaseURI, &base) != nil {
		var folder struct {
			URI string `json:"uri"`
		}
		if json.Unmarshal(relative.BaseURI, &folder) != nil {
			return nil, false
		}
		base = folder.URI
	}
	dir, ok := uriPath(base)
	if !ok {
		return nil, false
	}
	glob, err := regexp.Compile("^" + regexp.QuoteMeta(strings.TrimSuffix(dir, "/")) + "/" + globRegexp(relative.Pattern) + "$")
	return glob, err == nil
}

func anchor(pattern string) string {
	if filepath.IsAbs(pattern) {
		return "^"
	}
	return "(?:^|/)"
}

func globRegexp(glob string) string {
	var b strings.Builder
	depth := 0
	for i := 0; i < len(glob); i++ {
		switch c := glob[i]; {
		case strings.HasPrefix(glob[i:], "**/"):
			b.WriteString("(?:.*/)?")
			i += 2
		case strings.HasPrefix(glob[i:], "**"):
			b.WriteString(".*")
			i++
		case c == '*':
			b.WriteString("[^/]*")
		case c == '?':
			b.WriteString("[^/]")
		case c == '{':
			depth++
			b.WriteString("(?:")
		case c == '}' && depth > 0:
			depth--
			b.WriteString(")")
		case c == ',' && depth > 0:
			b.WriteString("|")
		case c == '[' && strings.IndexByte(glob[i:], ']') > 1:
			end := i + strings.IndexByte(glob[i:], ']')
			class := glob[i+1 : end]
			if rest, ok := strings.CutPrefix(class, "!"); ok {
				class = "^" + rest
			}
			b.WriteString("[" + strings.ReplaceAll(class, `\`, `\\`) + "]")
			i = end
		default:
			b.WriteString(regexp.QuoteMeta(glob[i : i+1]))
		}
	}
	return b.String()
}

func compileFilters(filters []fileFilter) pathFilters {
	var compiled pathFilters
	for _, f := range filters {
		if f.Scheme != "" && f.Scheme != "file" {
			continue
		}
		flags := ""
		if f.Pattern.Options.IgnoreCase {
			flags = "(?i)"
		}
		glob, err := regexp.Compile(flags + anchor(f.Pattern.Glob) + globRegexp(f.Pattern.Glob) + "$")
		if err == nil {
			compiled = append(compiled, pathFilter{glob: glob, matches: f.Pattern.Matches})
		}
	}
	return compiled
}

func (filters pathFilters) match(path, kind string) bool {
	for _, f := range filters {
		if (f.matches == "" || f.matches == kind) && f.glob.MatchString(path) {
			return true
		}
	}
	return false
}

func uriPath(uri string) (string, bool) {
	u, err := url.Parse(uri)
	if err != nil || u.Scheme != "file" || !filepath.IsAbs(u.Path) {
		return "", false
	}
	return filepath.Clean(u.Path), true
}
