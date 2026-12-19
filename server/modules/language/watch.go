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
	"strings"

	"github.com/interfaces-lab/nyte/server/workspace"
)

// The FileChangeTypes of LSP.
const (
	fileCreated = 1
	fileChanged = 2
	fileDeleted = 3
)

type (
	// watcher is files the server asked to be told of, and the kinds of
	// change it wants told as WatchKind's bits: 1 created, 2 changed and 4
	// deleted.
	watcher struct {
		glob *regexp.Regexp
		kind int
	}
	fileEvent struct {
		URI  string `json:"uri"`
		Type int    `json:"type"`
	}
	// fileFilter is a FileOperationFilter, which says which file moves a
	// server wants to be told of.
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
		glob *regexp.Regexp
		// matches is file or folder, or empty for both.
		matches string
	}
	pathFilters []pathFilter
	// renames are the moves a server is asked about before they happen,
	// with workspace/willRenameFiles, and told of after, with
	// workspace/didRenameFiles.
	renames struct{ will, did pathFilters }
)

// register takes client/registerCapability. It keeps the files a
// workspace/didChangeWatchedFiles registration names, and starts watching
// for them the folder the server was started for, which holds its root and,
// in a repository of several projects, the others its project uses. Files
// outside that folder are never reported.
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
	if len(in.watchers) > 0 && in.unwatch == nil && !in.unwatched {
		// The stream calls back on a goroutine of its own, never while
		// WatchDisk runs, so starting it under in.mu is safe.
		if stop, err := workspace.WatchDisk(in.folder, in.changedOnDisk); err == nil {
			in.unwatch = stop
		}
	}
}

// unregister takes client/unregisterCapability, forgetting the files a
// registration named.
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
	}
}

// changedOnDisk tells the server of the changes on disk that its watchers
// want. A path that is gone is deleted. A path that is there is changed, and
// then created when the system says it was made or moved in there: the
// system may say so of a file made a moment before, and a server that took
// it for new alone would miss that it changed. Changed goes first because
// tsc --lsp drops a change that follows a create in the same batch. A
// folder is told of only when made or deleted. When the system lost track
// of what changed, nothing is told.
func (in *instance) changedOnDisk(events []workspace.DiskEvent) {
	in.mu.Lock()
	var watchers []watcher
	for _, registered := range in.watchers {
		watchers = append(watchers, registered...)
	}
	in.mu.Unlock()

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

// globPattern compiles an LSP GlobPattern: a pattern, matched against an
// absolute path whole when it is absolute and else against its end, or a
// RelativePattern, matched below its base.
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

// anchor is where a pattern starts to match a path: at its start when the
// pattern is absolute, and else at the start of any of its names.
func anchor(pattern string) string {
	if filepath.IsAbs(pattern) {
		return "^"
	}
	return "(?:^|/)"
}

// globRegexp writes an LSP glob as a regular expression: * matches within a
// name, ? one character of one, ** any names, {a,b} either, and [a-z] or
// [!a-z] a character of a range or out of one.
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

// compileFilters compiles the filters for file:// URIs, and skips those for
// other schemes and those whose glob doesn't compile.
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

// match says whether a filter takes path, of kind file or folder.
func (filters pathFilters) match(path, kind string) bool {
	for _, f := range filters {
		if (f.matches == "" || f.matches == kind) && f.glob.MatchString(path) {
			return true
		}
	}
	return false
}

// uriPath is the path a file:// URI names.
func uriPath(uri string) (string, bool) {
	u, err := url.Parse(uri)
	if err != nil || u.Scheme != "file" || !filepath.IsAbs(u.Path) {
		return "", false
	}
	return filepath.Clean(u.Path), true
}
