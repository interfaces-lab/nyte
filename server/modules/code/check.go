package code

import (
	"cmp"
	"context"
	"encoding/json/jsontext"
	"encoding/json/v2"
	"fmt"
	"maps"
	"os"
	"path/filepath"
	"slices"
	"strings"

	"github.com/google/jsonschema-go/jsonschema"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/internal/abs"
	"github.com/interfaces-lab/nyte/server/modules/language"
)

// checkLimit is how many files one call checks with a server. A server that
// answers for the projects it has loaded loads the project of each file it
// is asked about.
const checkLimit = 1500

var checks = operation{"check", "textDocument/diagnostic", "diagnosticProvider"}

type Severity string

// The severities LSP has, from the worst.
var severities = []Severity{"error", "warning", "information", "hint"}

func (Severity) JSONSchema() *jsonschema.Schema {
	return &jsonschema.Schema{Type: "string", Enum: []any{severities[0], severities[1], severities[2], severities[3]}}
}

type Diagnostic struct {
	Location
	Severity Severity `json:"severity"`
	Code     string   `json:"code,omitzero" jsonschema:"the checker's name or number for the finding, such as TS2554 without the TS, or UndeclaredName"`
	Source   string   `json:"source,omitzero" jsonschema:"what within the checker found it, such as compiler or the name of an analyzer"`
	Message  string   `json:"message"`
}

type Counts struct {
	Errors      int `json:"errors"`
	Warnings    int `json:"warnings"`
	Information int `json:"information"`
	Hints       int `json:"hints"`
}

type Checker struct {
	Name  string `json:"name" jsonschema:"the language server asked"`
	Files int    `json:"files" jsonschema:"how many files it was asked about and answered for"`
}

type (
	checkParams struct {
		api.Object
		Folder   abs.Path `json:"folder"`
		Paths    []string `json:"paths,omitzero" jsonschema:"files and folders to check, relative to folder; the whole folder when there are none"`
		Severity Severity `json:"severity,omitzero" jsonschema:"the least severe findings to list; error when absent"`
	}
	checkResult struct {
		api.Object
		Diagnostics []Diagnostic `json:"diagnostics"`
		Counts      Counts       `json:"counts" jsonschema:"every finding in what was checked, listed or not"`
		Checkers    []Checker    `json:"checkers" jsonschema:"each checker that ran, sorted by name"`
		Answer      Answer       `json:"answer"`
	}
)

// finding is one thing a checker says is wrong, whatever kind of checker it
// is. Findings from every checker are merged into one list of rows.
type finding struct {
	place
	server                *language.Server
	severity              int
	code, source, message string
}

func (c *Code) check(ctx context.Context, _ api.Owner, p checkParams) (checkResult, error) {
	least := max(slices.Index(severities, p.Severity), 0)
	q := c.ask(ctx, string(p.Folder))
	defer q.done()

	// The scope is the files given, and under a folder given every file git
	// doesn't ignore and every open document. A file is named when it was
	// given itself.
	listed, truncated, err := c.files.Listed(ctx, q.folder)
	if err != nil {
		return checkResult{}, err
	}
	if truncated {
		q.gap(fmt.Sprintf("files past the first %d paths", len(listed)), "more than one listing reads")
	}
	listed = append(listed, c.files.Open(q.folder)...)
	slices.Sort(listed)
	given := map[string]bool{}
	var files []string
	paths := p.Paths
	if len(paths) == 0 {
		paths = []string{"."}
	}
	for _, path := range paths {
		if !filepath.IsLocal(path) {
			return checkResult{}, &api.Error{Code: api.CodeBadRequest, Message: fmt.Sprintf("path is %q; give paths inside the folder", path)}
		}
		path = filepath.Clean(path)
		info, err := os.Stat(filepath.Join(q.folder, path))
		_, known := slices.BinarySearch(listed, filepath.ToSlash(path))
		switch {
		case err == nil && info.IsDir():
			served := false
			for _, rel := range listed {
				if under, err := filepath.Rel(path, rel); err == nil && filepath.IsLocal(under) && !strings.HasSuffix(rel, "/") && language.Named(rel) != "" {
					files, served = append(files, filepath.Join(q.folder, rel)), true
				}
			}
			if !served {
				q.gap(filepath.ToSlash(path), "no language server serves a file in it")
			}
		case err == nil || known:
			file := filepath.Join(q.folder, path)
			files, given[file] = append(files, file), true
		default:
			return checkResult{}, &api.Error{Code: api.CodeNotFound, Message: path + " is not there"}
		}
	}
	slices.Sort(files)
	files = slices.Compact(files)

	// Each file goes to the server for it, in path order, and the servers
	// are then asked together. A repository's own checkers would be asked
	// beside them here, each for the files it covers, and add their findings
	// and their gaps to the same lists.
	type asked struct {
		file   string
		server *language.Server
	}
	var (
		readers  []*language.Server
		taken    []int
		asks     []asked
		unserved = map[string]Answer{}
		unread   = map[string][]string{}
	)
	for _, file := range files {
		row := language.Named(file)
		if row == "" {
			unread["no language server serves it"] = append(unread["no language server serves it"], file)
			continue
		}
		if because, ok := unserved[row]; ok {
			unread[because.Reason] = append(unread[because.Reason], file)
			continue
		}
		at := slices.IndexFunc(readers, func(s *language.Server) bool { return s.Language(file) != "" && s.Within(file) })
		if at < 0 {
			server, err := q.serve(file)
			if because, ok := unavailable(err); ok {
				unserved[row], unread[because.Reason] = because, append(unread[because.Reason], file)
				continue
			}
			if err != nil {
				return checkResult{}, err
			}
			at, readers, taken = len(readers), append(readers, server), append(taken, 0)
		}
		server := readers[at]
		switch {
		case !server.Checks():
			because := lacks(server, checks)
			unserved[row], unread[because.Reason] = because, append(unread[because.Reason], file)
		case !server.Diagnoses(file):
			// What a server doesn't check is outside every scope but one
			// that names it.
			if given[file] {
				why := server.Name() + " doesn't check a file of this kind"
				unread[why] = append(unread[why], file)
			}
		case taken[at] >= checkLimit:
			why := fmt.Sprintf("over the %d files a call checks with %s", checkLimit, server.Name())
			unread[why] = append(unread[why], file)
		default:
			taken[at]++
			asks = append(asks, asked{file, server})
		}
	}

	found, refusals := make([][]finding, len(asks)), make([]string, len(asks))
	pull := func(i int) error {
		file, server := asks[i].file, asks[i].server
		answer, err := server.Request(ctx, checks.method, map[string]any{"textDocument": map[string]string{"uri": language.URI(file)}})
		if refused(err) {
			refusals[i] = brief(err.Error())
			return nil
		}
		if err != nil {
			return err
		}
		var report struct {
			Items []struct {
				Range struct {
					Start position `json:"start"`
				} `json:"range"`
				Severity int            `json:"severity"`
				Code     jsontext.Value `json:"code"`
				Source   string         `json:"source"`
				Message  string         `json:"message"`
			} `json:"items"`
		}
		if err := json.Unmarshal(answer, &report); err != nil {
			return fmt.Errorf("%s answered %s with what isn't a report: %w", server.Name(), checks.method, err)
		}
		found[i], refusals[i] = nil, ""
		for _, item := range report.Items {
			code := string(item.Code)
			if item.Code.Kind() == '"' {
				_ = json.Unmarshal(item.Code, &code)
			}
			// A finding without a severity is the client's to rank.
			severity := min(max(item.Severity, 1), len(severities)) - 1
			found[i] = append(found[i], finding{file: file, at: item.Range.Start, server: server, severity: severity, code: code, source: item.Source, message: item.Message})
		}
		return nil
	}
	if err := each(len(asks), pull); err != nil {
		return checkResult{}, err
	}
	// A server is asked about a file as it is. One that refuses is shown the
	// file. One that loads its root answers about a file it didn't load by
	// loading the file alone, where it can, and then finds errors the file
	// doesn't have beside the rest of its project: so a file it finds errors
	// in is shown to it too. Being shown a file is what makes it load what
	// the file belongs to, so every file of the same folder is asked about
	// again while it is.
	beside := map[string]bool{}
	for i, ask := range asks {
		if refusals[i] == "" && !(ask.server.LoadsRoot() && slices.ContainsFunc(found[i], func(f finding) bool { return f.severity == 0 })) {
			continue
		}
		if err := ask.server.Show(ask.file); err != nil {
			return checkResult{}, err
		}
		beside[ask.server.Root()+"\x00"+filepath.Dir(ask.file)] = true
	}
	var again []int
	for i, ask := range asks {
		if beside[ask.server.Root()+"\x00"+filepath.Dir(ask.file)] && (refusals[i] != "" || ask.server.LoadsRoot()) {
			again = append(again, i)
		}
	}
	if err := each(len(again), func(i int) error { return pull(again[i]) }); err != nil {
		return checkResult{}, err
	}

	var (
		all     []finding
		checked = map[string]int{}
		total   int
	)
	for i, ask := range asks {
		if refusals[i] != "" {
			unread[refusals[i]] = append(unread[refusals[i]], ask.file)
			continue
		}
		checked[ask.server.Name()]++
		total++
		all = append(all, found[i]...)
	}
	for why, files := range unread {
		q.gap(q.some(files), why)
	}
	slices.SortFunc(all, func(a, b finding) int {
		return cmp.Or(comparePlaces(a.place, b.place), cmp.Compare(a.severity, b.severity), cmp.Compare(a.code, b.code), cmp.Compare(a.source, b.source), cmp.Compare(a.message, b.message))
	})
	all = slices.CompactFunc(all, func(a, b finding) bool {
		return a.place == b.place && a.severity == b.severity && a.code == b.code && a.source == b.source && a.message == b.message
	})

	result := checkResult{Diagnostics: []Diagnostic{}, Checkers: []Checker{}}
	for _, f := range all {
		switch f.severity {
		case 0:
			result.Counts.Errors++
		case 1:
			result.Counts.Warnings++
		case 2:
			result.Counts.Information++
		default:
			result.Counts.Hints++
		}
		if f.severity <= least {
			result.Diagnostics = append(result.Diagnostics, Diagnostic{Location: q.location(f.server, f.place), Severity: severities[f.severity], Code: f.code, Source: f.source, Message: f.message})
		}
	}
	for _, name := range slices.Sorted(maps.Keys(checked)) {
		result.Checkers = append(result.Checkers, Checker{Name: name, Files: checked[name]})
	}
	// With nothing checked for one reason a provider gave, the provider is
	// what the answer is about.
	if len(asks) == 0 && len(unserved) == 1 && len(q.gaps) == 1 {
		for _, because := range unserved {
			result.Answer = because
		}
		return result, nil
	}
	provider := ""
	if len(result.Checkers) == 1 {
		provider = result.Checkers[0].Name
	}
	result.Answer = q.answer(provider, count(total, "file"))
	return result, nil
}
