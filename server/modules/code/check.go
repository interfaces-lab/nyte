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
	"time"

	"github.com/google/jsonschema-go/jsonschema"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/internal/abs"
	"github.com/interfaces-lab/nyte/server/modules/language"
)

const (
	// checkLimit is how many files one call checks with a server. A server
	// that answers for the projects it has loaded loads the project of each
	// file it is asked about.
	checkLimit = 1500
	// toldWithin is how long one call waits for what servers publish about
	// the files it opened in them.
	toldWithin = 30 * time.Second
	// foldersNamed is how many folders an answer names for one reason their
	// files were not checked. More are named by the folder they are under.
	foldersNamed = 3
)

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
	Code     string   `json:"code,omitzero" jsonschema:"the checker's name or number for the finding, such as TS2554 without the TS, or UndeclaredName; absent where the checker has none, or writes one that only says so, as gopls writes default"`
	Source   string   `json:"source,omitzero" jsonschema:"what within the checker found it, such as compiler or the name of an analyzer"`
	Message  string   `json:"message"`
	Checkers []string `json:"checkers" jsonschema:"the checkers that found it, by their names in checkers, sorted: one, or each of those that say the same of the same place"`
}

type Counts struct {
	Errors      int `json:"errors"`
	Warnings    int `json:"warnings"`
	Information int `json:"information"`
	Hints       int `json:"hints"`
}

type Checker struct {
	Name  string `json:"name" jsonschema:"the language server asked, or the checker the folder declares"`
	Files int    `json:"files" jsonschema:"how many files it was asked about and answered for, or for a command how many of the files asked about it covers and ran to its end over"`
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
	// by names the checkers that found it, where no server did or several
	// checkers did.
	by []string
}

// scope is the files a call is about: the files given, and under a folder
// given every file git doesn't ignore and every open document that a language
// server serves, or all of the folder for no path. given says a file was
// named itself. A folder with no such file is left in the query's gaps.
func (q *query) scope(paths []string) (files []string, given map[string]bool, err error) {
	listed, truncated, err := q.code.files.Listed(q.ctx, q.folder)
	if err != nil {
		return nil, nil, err
	}
	if truncated {
		q.gap(fmt.Sprintf("files past the first %d paths", len(listed)), "more than one listing reads")
	}
	// The listing is the workspace's own, which is not to be sorted again
	// in place with the documents among it.
	listed = slices.Concat(listed, q.code.files.Open(q.folder))
	slices.Sort(listed)
	given = map[string]bool{}
	if len(paths) == 0 {
		paths = []string{"."}
	}
	for _, path := range paths {
		if !filepath.IsLocal(path) {
			return nil, nil, &api.Error{Code: api.CodeBadRequest, Message: fmt.Sprintf("path is %q; give paths inside the folder", path)}
		}
		path = filepath.Clean(path)
		info, err := os.Stat(filepath.Join(q.folder, path))
		_, known := slices.BinarySearch(listed, filepath.ToSlash(path))
		switch {
		case err == nil && info.IsDir():
			served := false
			for _, rel := range listed {
				if under, err := filepath.Rel(path, rel); err == nil && filepath.IsLocal(under) && !strings.HasSuffix(rel, "/") && (language.Named(rel) != "" || q.own.covers(filepath.Join(q.folder, rel))) {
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
			return nil, nil, &api.Error{Code: api.CodeNotFound, Message: path + " is not there"}
		}
	}
	slices.Sort(files)
	files = slices.Compact(files)
	return files, given, nil
}

// pulled asks a server what it finds in a file, and answers with its
// findings as LSP writes diagnostics, or with what it said when it refused.
func (q *query) pulled(server *language.Server, file string) (items []jsontext.Value, refusal string, err error) {
	answer, err := server.Request(q.ctx, checks.method, map[string]any{"textDocument": map[string]string{"uri": language.URI(file)}})
	if refused(err) {
		return nil, brief(err.Error()), nil
	}
	if err != nil {
		return nil, "", err
	}
	var report struct {
		Items []jsontext.Value `json:"items"`
	}
	if err := json.Unmarshal(answer, &report); err != nil {
		return nil, "", fmt.Errorf("%s answered %s with what isn't a report: %w", server.Name(), checks.method, err)
	}
	return report.Items, "", nil
}

func (c *Code) check(ctx context.Context, _ api.Owner, p checkParams) (checkResult, error) {
	least := max(slices.Index(severities, p.Severity), 0)
	q := c.ask(ctx, string(p.Folder))
	defer q.done()
	declared, err := c.declares(ctx, q.folder)
	if err != nil {
		return checkResult{}, err
	}
	q.own = q.checking(declared)

	files, given, err := q.scope(p.Paths)
	if err != nil {
		return checkResult{}, err
	}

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
			if !q.own.covers(file) {
				unread["no language server serves it"] = append(unread["no language server serves it"], file)
			}
			continue
		}
		if because, ok := unserved[row]; ok {
			unread[because.Reason] = append(unread[because.Reason], file)
			continue
		}
		at := slices.IndexFunc(readers, func(s *language.Server) bool { return s.Language(file) != "" && s.Within(file) })
		if at < 0 {
			server, err := q.serve(file)
			if because, ok := q.unserved(err); ok {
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
			because := q.lacks(server, checks)
			unserved[row], unread[because.Reason] = because, append(unread[because.Reason], file)
		case !server.Pulls(file) && !server.Tells():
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

	// A provider says what it finds in a file in one of two ways: asked, or
	// by publishing it once the file is opened in it. Either way it is a
	// list of what LSP calls diagnostics.
	found, refusals := make([][]finding, len(asks)), make([]string, len(asks))
	read := func(i int, items []jsontext.Value) error {
		found[i], refusals[i] = nil, ""
		for _, raw := range items {
			var item struct {
				Range struct {
					Start position `json:"start"`
				} `json:"range"`
				Severity int            `json:"severity"`
				Code     jsontext.Value `json:"code"`
				Source   string         `json:"source"`
				Message  string         `json:"message"`
			}
			if err := json.Unmarshal(raw, &item); err != nil {
				return fmt.Errorf("%s answered for %s with what isn't a diagnostic: %w", asks[i].server.Name(), q.shown(asks[i].file), err)
			}
			code := string(item.Code)
			if item.Code.Kind() == '"' {
				_ = json.Unmarshal(item.Code, &code)
			}
			if code == asks[i].server.Uncoded() {
				code = ""
			}
			// A finding without a severity is the client's to rank.
			severity := min(max(item.Severity, 1), len(severities)) - 1
			found[i] = append(found[i], finding{file: asks[i].file, at: item.Range.Start, server: asks[i].server, severity: severity, code: code, source: item.Source, message: item.Message})
		}
		return nil
	}
	pull := func(i int) error {
		items, refusal, err := q.pulled(asks[i].server, asks[i].file)
		if err != nil || refusal != "" {
			refusals[i] = refusal
			return err
		}
		return read(i, items)
	}
	over := func(pick func(asked) bool) []int {
		var picked []int
		for i, ask := range asks {
			if pick(ask) {
				picked = append(picked, i)
			}
		}
		return picked
	}
	some := func(picked []int, do func(i int) error) error {
		return each(len(picked), func(n int) error { return do(picked[n]) })
	}

	// A provider that loads its root answers about a file it has in none of
	// the projects it loaded as if the file were all there is, and finds
	// errors the file doesn't have where it is built. So it is first asked
	// which files those are, and is not asked what is wrong in them.
	outside := make([]bool, len(asks))
	place := func(i int) error {
		placed, err := asks[i].server.Placed(ctx, asks[i].file)
		outside[i] = !placed
		return err
	}
	if err := some(over(func(a asked) bool { return a.server.Pulls(a.file) && a.server.Places() != "" }), place); err != nil {
		return checkResult{}, err
	}
	if err := some(slices.DeleteFunc(over(func(a asked) bool { return a.server.Pulls(a.file) }), func(i int) bool { return outside[i] }), pull); err != nil {
		return checkResult{}, err
	}
	// It may load more once it is shown a file: the file, when it refused
	// it, and a project for a folder, when it had a file of the folder in
	// none. So each file it refused is shown to it, and the first of each
	// folder's files it had in no project, and it is asked again. A file it
	// still has in no project is not checked.
	var (
		unplaced = slices.DeleteFunc(over(func(asked) bool { return true }), func(i int) bool { return !outside[i] })
		again    = slices.DeleteFunc(over(func(asked) bool { return true }), func(i int) bool { return refusals[i] == "" })
		folders  = map[string]bool{}
	)
	for _, i := range unplaced {
		if folder := asks[i].server.Root() + "\x00" + filepath.Dir(asks[i].file); !folders[folder] {
			folders[folder] = true
			again = append(again, i)
		}
	}
	for _, i := range again {
		if err := asks[i].server.Show(asks[i].file); err != nil {
			return checkResult{}, err
		}
	}
	if err := some(unplaced, place); err != nil {
		return checkResult{}, err
	}
	again = slices.DeleteFunc(slices.Concat(again, unplaced), func(i int) bool { return outside[i] })
	slices.Sort(again)
	if err := some(slices.Compact(again), pull); err != nil {
		return checkResult{}, err
	}

	// A provider that publishes what it finds is told to open each file, and
	// the wait for what it publishes ends with the call or after a while,
	// whichever is first. A file it published nothing for is not checked.
	telling := over(func(a asked) bool { return !a.server.Pulls(a.file) })
	silent := make([]bool, len(asks))
	if len(telling) > 0 {
		waiting, stop := context.WithCancel(ctx)
		late := c.after(toldWithin)
		go func() {
			select {
			case <-late:
				stop()
			case <-waiting.Done():
			}
		}()
		err := some(telling, func(i int) error {
			told, ok, err := asks[i].server.Told(waiting, asks[i].file)
			if err != nil || !ok {
				silent[i] = true
				return err
			}
			return read(i, told)
		})
		stop()
		if err := cmp.Or(err, ctx.Err()); err != nil {
			return checkResult{}, err
		}
	}

	var (
		all     []finding
		checked = map[string]int{}
		// covered is the files some checker answered for.
		covered = map[string]bool{}
		// apart is the files left unchecked for a reason that holds for a
		// folder's files together, by the reason and then the folder.
		apart = map[string]map[string][]string{}
	)
	for i, ask := range asks {
		errors := slices.ContainsFunc(found[i], func(f finding) bool { return f.severity == 0 })
		why := ""
		switch {
		case outside[i]:
			why = ask.server.Places()
		case silent[i]:
			why = fmt.Sprintf("nothing from %s in %d s", ask.server.Name(), int(toldWithin.Seconds()))
		case refusals[i] != "":
			unread[refusals[i]] = append(unread[refusals[i]], ask.file)
			continue
		case errors:
			// A provider that builds a file by guess is believed when it
			// finds nothing wrong, and not when it finds errors.
			why = ask.server.Guesses(ask.file)
		}
		if why != "" {
			if apart[why] == nil {
				apart[why] = map[string][]string{}
			}
			apart[why][filepath.Dir(ask.file)] = append(apart[why][filepath.Dir(ask.file)], ask.file)
			continue
		}
		checked[ask.server.Name()]++
		covered[ask.file] = true
		all = append(all, found[i]...)
	}
	// The checkers the folder declares are asked beside the servers, each
	// for the files it covers.
	declaredFound, err := q.own.run(files, p.Paths, checked, covered)
	if err != nil {
		return checkResult{}, err
	}
	all = merged(append(all, declaredFound...))

	for why, files := range unread {
		q.leave("", files, why)
	}
	for why, folders := range apart {
		if len(folders) <= foldersNamed {
			for folder, files := range folders {
				q.gap(fmt.Sprintf("%s in %s", count(len(files), "file"), q.shown(folder)), why, files...)
			}
			continue
		}
		// Many folders are named by the one they are all under.
		var (
			under string
			all   []string
			slash = string(filepath.Separator)
		)
		for folder, files := range folders {
			all = append(all, files...)
			for under = cmp.Or(under, folder); !strings.HasPrefix(folder+slash, strings.TrimSuffix(under, slash)+slash); {
				under = filepath.Dir(under)
			}
		}
		q.gap(fmt.Sprintf("%s under %s", count(len(all), "file"), q.shown(under)), why, all...)
	}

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
			result.Diagnostics = append(result.Diagnostics, Diagnostic{Location: q.found(f), Severity: severities[f.severity], Code: f.code, Source: f.source, Message: f.message, Checkers: f.by})
		}
	}
	for _, name := range slices.Sorted(maps.Keys(checked)) {
		result.Checkers = append(result.Checkers, Checker{Name: name, Files: checked[name]})
	}
	// With nothing checked for one reason a provider gave, the provider is
	// what the answer is about.
	if len(asks) == 0 && len(unserved) == 1 && len(q.gaps) == 1 && len(result.Checkers) == 0 {
		for _, because := range unserved {
			result.Answer = q.unavailable(because.Provider, because.Reason)
		}
		return result, nil
	}
	provider := ""
	if len(result.Checkers) == 1 {
		provider = result.Checkers[0].Name
	}
	result.Answer = q.answer(provider, count(len(covered), "file"))
	return result, nil
}
