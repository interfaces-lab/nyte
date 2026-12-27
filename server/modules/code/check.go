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
	checkLimit   = 1500
	toldWithin   = 30 * time.Second
	foldersNamed = 3
)

var checks = operation{"check", "textDocument/diagnostic", "diagnosticProvider"}

type Severity string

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
		Published   []string     `json:"published,omitzero" jsonschema:"the files left unchecked because their provider can't be asked what it finds and only publishes it, relative to folder, in path order: language.diagnostics follows what it publishes"`
		Answer      Answer       `json:"answer"`
	}
)

type finding struct {
	place
	server                *language.Server
	severity              int
	code, source, message string
	by                    []string
}

func (q *query) scope(paths []string) (files []string, given map[string]bool, err error) {
	listed, truncated, err := q.code.files.Listed(q.ctx, q.folder)
	if err != nil {
		return nil, nil, err
	}
	if truncated {
		q.gap(fmt.Sprintf("files past the first %d paths", len(listed)), "more than one listing reads")
	}
	// Concat copies: the listing belongs to the workspace cache and must not be sorted in place.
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
				if under, err := filepath.Rel(path, rel); err == nil && filepath.IsLocal(under) && !strings.HasSuffix(rel, "/") && (q.code.language.Named(filepath.Join(q.folder, rel)) != "" || q.own.covers(filepath.Join(q.folder, rel))) {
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

func (q *query) pulled(server *language.Server, file string) (items []jsontext.Value, refusal string, err error) {
	answer, err := server.Request(q.ctx, checks.method, map[string]any{"textDocument": textDoc(file)})
	if refused(err) {
		return nil, firstLine(err.Error()), nil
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

type rawDiagnostic struct {
	Range    span           `json:"range"`
	Severity int            `json:"severity"`
	Code     jsontext.Value `json:"code"`
	Source   string         `json:"source"`
	Message  string         `json:"message"`
}

func (d rawDiagnostic) codeString() string {
	code := string(d.Code)
	if d.Code.Kind() == '"' {
		_ = json.Unmarshal(d.Code, &code)
	}
	return code
}

// parseDiagnostics reads LSP diagnostics for file. by names the declared
// checker that reported them; for a language server's own (by nil), the
// server's placeholder code (Uncoded) is dropped.
func (q *query) parseDiagnostics(server *language.Server, file string, items []jsontext.Value, by []string) ([]finding, error) {
	out := make([]finding, 0, len(items))
	for _, raw := range items {
		var item rawDiagnostic
		if err := json.Unmarshal(raw, &item); err != nil {
			return nil, fmt.Errorf("%s answered for %s with what isn't a diagnostic: %w", server.Name(), q.rel(file), err)
		}
		code := item.codeString()
		if by == nil && code == server.Uncoded() {
			code = ""
		}
		// LSP leaves a missing severity to the client; treat it as error.
		severity := min(max(item.Severity, 1), len(severities)) - 1
		out = append(out, finding{
			file: file, at: item.Range.Start, server: server, severity: severity,
			code: code, source: item.Source, message: item.Message, by: by,
		})
	}
	return out, nil
}

type fileCheck struct {
	file     string
	server   *language.Server
	findings []finding
	refusal  string
	outside  bool
	silent   bool
}

type checkTally struct {
	findings []finding
	checked  map[string]int
	covered  map[string]bool
	refusals map[string][]string
	apart    map[string]map[string][]string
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

	var (
		toRoute       []string
		unservedFiles = []string{}
	)
	for _, file := range files {
		if q.code.language.Named(file) == "" {
			if !q.own.covers(file) {
				unservedFiles = append(unservedFiles, file)
			}
			continue
		}
		toRoute = append(toRoute, file)
	}
	unasked := map[string]bool{}
	asks, unread, unservedByKey, err := q.route(toRoute, routePolicy{
		supports: func(server *language.Server) *Answer {
			if !server.Checks() {
				because := q.lacks(server, checks)
				unasked[because.Reason] = true
				return &because
			}
			return nil
		},
		skipFile: func(server *language.Server, file string) (string, bool) {
			if !server.Pulls(file) && !server.Tells() {
				// What a server doesn't check is outside every scope except one that names it.
				if given[file] {
					why := server.Name() + " doesn't check a file of this kind"
					unasked[why] = true
					return why, true
				}
				return "", true
			}
			return "", false
		},
		limit:     func(*language.Server) int { return checkLimit },
		limitVerb: "checks",
	})
	if err != nil {
		return checkResult{}, err
	}
	var result checkResult
	for why := range unasked {
		for _, file := range unread[why] {
			result.Published = append(result.Published, q.rel(file))
		}
	}
	slices.Sort(result.Published)
	if len(unservedFiles) > 0 {
		unread["no language server serves it"] = unservedFiles
	}

	var pulling, publishing []routed
	for _, ask := range asks {
		if ask.server.Pulls(ask.file) {
			pulling = append(pulling, ask)
		} else {
			publishing = append(publishing, ask)
		}
	}
	pulled, err := q.pullDiagnostics(pulling)
	if err != nil {
		return checkResult{}, err
	}
	published, err := q.waitPublished(ctx, publishing)
	if err != nil {
		return checkResult{}, err
	}
	tally := tallyChecks(slices.Concat(pulled, published))
	for why, refusedFiles := range tally.refusals {
		unread[why] = append(unread[why], refusedFiles...)
	}

	// Declared checkers run beside the language servers for the files they cover.
	ran, err := q.own.run(files, p.Paths)
	if err != nil {
		return checkResult{}, err
	}
	for name, n := range ran.checked {
		tally.checked[name] += n
	}
	maps.Copy(tally.covered, ran.covered)
	allFindings := merged(append(tally.findings, ran.findings...))

	for why, skippedFiles := range unread {
		q.skipFiles("", skippedFiles, why)
	}
	q.skipByFolder(tally.apart)

	for _, f := range allFindings {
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
			result.Diagnostics = append(result.Diagnostics, Diagnostic{Location: q.findingLocation(f), Severity: severities[f.severity], Code: f.code, Source: f.source, Message: f.message, Checkers: f.by})
		}
	}
	for _, name := range slices.Sorted(maps.Keys(tally.checked)) {
		result.Checkers = append(result.Checkers, Checker{Name: name, Files: tally.checked[name]})
	}
	if len(asks) == 0 && len(q.gaps) == 1 && len(result.Checkers) == 0 {
		if because, ok := singleUnserved(unservedByKey); ok {
			result.Answer = q.unavailable(because.Provider, because.Reason)
			return result, nil
		}
	}
	provider := ""
	if len(result.Checkers) == 1 {
		provider = result.Checkers[0].Name
	}
	result.Answer = q.answer(provider, count(len(tally.covered), "file"))
	return result, nil
}

func (q *query) pullFile(c *fileCheck) error {
	items, refusal, err := q.pulled(c.server, c.file)
	c.findings, c.refusal = nil, refusal
	if err != nil || refusal != "" {
		return err
	}
	c.findings, err = q.parseDiagnostics(c.server, c.file, items, nil)
	return err
}

func (q *query) pullDiagnostics(asks []routed) ([]fileCheck, error) {
	checks := make([]fileCheck, len(asks))
	for i, ask := range asks {
		checks[i] = fileCheck{file: ask.file, server: ask.server}
	}
	// A root-loading server answers about a file in none of its projects as if
	// the file were all there is, and reports errors it doesn't have. So it is
	// asked which files those are first, and they are not pulled.
	if err := each(len(checks), func(i int) error {
		if checks[i].server.Places() == "" {
			return nil
		}
		placed, err := checks[i].server.Placed(q.ctx, checks[i].file)
		checks[i].outside = !placed
		return err
	}); err != nil {
		return nil, err
	}
	if err := each(len(checks), func(i int) error {
		if checks[i].outside {
			return nil
		}
		return q.pullFile(&checks[i])
	}); err != nil {
		return nil, err
	}

	// Showing a refused file or the first unplaced file of a folder can load its project.
	// Refused files are shown before unplaced folders, keeping the original order.
	var unplaced, again []int
	for i, c := range checks {
		switch {
		case c.outside:
			unplaced = append(unplaced, i)
		case c.refusal != "":
			again = append(again, i)
		}
	}
	folders := map[string]bool{}
	for _, i := range unplaced {
		if folder := checks[i].server.Root() + "\x00" + filepath.Dir(checks[i].file); !folders[folder] {
			folders[folder] = true
			again = append(again, i)
		}
	}
	for _, i := range again {
		if err := checks[i].server.Show(checks[i].file); err != nil {
			return nil, err
		}
	}
	if err := each(len(unplaced), func(n int) error {
		i := unplaced[n]
		placed, err := checks[i].server.Placed(q.ctx, checks[i].file)
		checks[i].outside = !placed
		return err
	}); err != nil {
		return nil, err
	}
	again = slices.DeleteFunc(slices.Concat(again, unplaced), func(i int) bool { return checks[i].outside })
	slices.Sort(again)
	again = slices.Compact(again)
	if err := each(len(again), func(n int) error { return q.pullFile(&checks[again[n]]) }); err != nil {
		return nil, err
	}
	return checks, nil
}

func (q *query) waitPublished(ctx context.Context, asks []routed) ([]fileCheck, error) {
	checks := make([]fileCheck, len(asks))
	for i, ask := range asks {
		checks[i] = fileCheck{file: ask.file, server: ask.server}
	}
	if len(checks) == 0 {
		return checks, nil
	}
	waiting, stop := context.WithCancel(ctx)
	late := q.code.after(toldWithin)
	go func() {
		select {
		case <-late:
			stop()
		case <-waiting.Done():
		}
	}()
	err := each(len(checks), func(i int) error {
		told, ok, err := checks[i].server.Told(waiting, checks[i].file)
		if err != nil || !ok {
			checks[i].silent = true
			return err
		}
		checks[i].findings, err = q.parseDiagnostics(checks[i].server, checks[i].file, told, nil)
		return err
	})
	stop()
	if err := cmp.Or(err, ctx.Err()); err != nil {
		return nil, err
	}
	return checks, nil
}

func tallyChecks(checks []fileCheck) checkTally {
	t := checkTally{
		checked:  map[string]int{},
		covered:  map[string]bool{},
		refusals: map[string][]string{},
		apart:    map[string]map[string][]string{},
	}
	for _, c := range checks {
		hasError := slices.ContainsFunc(c.findings, func(f finding) bool { return f.severity == 0 })
		why := ""
		switch {
		case c.outside:
			why = c.server.Places()
		case c.silent:
			why = fmt.Sprintf("nothing from %s in %d s", c.server.Name(), int(toldWithin.Seconds()))
		case c.refusal != "":
			t.refusals[c.refusal] = append(t.refusals[c.refusal], c.file)
			continue
		case hasError:
			// Guessed builds are trusted only when they report no errors.
			why = c.server.Guesses(c.file)
		}
		if why != "" {
			if t.apart[why] == nil {
				t.apart[why] = map[string][]string{}
			}
			t.apart[why][filepath.Dir(c.file)] = append(t.apart[why][filepath.Dir(c.file)], c.file)
			continue
		}
		t.checked[c.server.Name()]++
		t.covered[c.file] = true
		t.findings = append(t.findings, c.findings...)
	}
	return t
}

func (q *query) skipByFolder(apart map[string]map[string][]string) {
	slash := string(filepath.Separator)
	for why, folders := range apart {
		if len(folders) <= foldersNamed {
			for folder, files := range folders {
				q.gap(fmt.Sprintf("%s in %s", count(len(files), "file"), q.rel(folder)), why, files...)
			}
			continue
		}
		// Many folders are named by the one they are all under.
		var (
			under string
			files []string
		)
		for folder, inFolder := range folders {
			files = append(files, inFolder...)
			for under = cmp.Or(under, folder); !strings.HasPrefix(folder+slash, strings.TrimSuffix(under, slash)+slash); {
				under = filepath.Dir(under)
			}
		}
		q.gap(fmt.Sprintf("%s under %s", count(len(files), "file"), q.rel(under)), why, files...)
	}
}
