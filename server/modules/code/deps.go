package code

import (
	"cmp"
	"context"
	"encoding/json/jsontext"
	"encoding/json/v2"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"strings"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/internal/abs"
	"github.com/interfaces-lab/nyte/server/modules/language"
)

// Upgrade is a dependency a newer version of is to be had.
type Upgrade struct {
	Location
	Module  string `json:"module" jsonschema:"the dependency's name, as the manifest writes it"`
	Version string `json:"version" jsonschema:"the version the manifest asks for"`
	Latest  string `json:"latest" jsonschema:"the newest version the provider found"`
}

// Vulnerability is a known weakness in a version of a dependency.
type Vulnerability struct {
	ID      string   `json:"id" jsonschema:"the advisory's name in the provider's database, such as GO-2021-0113"`
	Aliases []string `json:"aliases,omitzero" jsonschema:"its names elsewhere, such as a CVE"`
	Summary string   `json:"summary,omitzero"`
	Module  string   `json:"module"`
	Version string   `json:"version" jsonschema:"the version in use"`
	Fixed   string   `json:"fixed,omitzero" jsonschema:"the first version without it; absent when none is"`
	Reach   string   `json:"reach" jsonschema:"called: the code calls what is weak, by the path the provider found. imported: it imports the package that has it, and calls nothing weak. required: it only requires the module"`
	Calls   string   `json:"calls,omitzero" jsonschema:"for called, the weak function that is reached"`
	At      *Site    `json:"at,omitzero" jsonschema:"for called, where this code makes the call that leads there"`
}

// Site is a place in the code a row is about, beside what the row itself is
// at.
type Site struct{ Location }

type (
	manifestParams struct {
		api.Object
		Folder abs.Path `json:"folder"`
		Path   string   `json:"path,omitzero" jsonschema:"the manifest, or a file or a folder of its project, relative to folder; folder itself when absent"`
	}
	depsParams struct {
		manifestParams
		What []string `json:"what,omitzero" jsonschema:"what to list, among upgrades and vulnerabilities; both when absent"`
	}
	depsResult struct {
		api.Object
		Manifest        string          `json:"manifest,omitzero" jsonschema:"the manifest asked about, relative to folder"`
		Upgrades        []Upgrade       `json:"upgrades" jsonschema:"sorted by where the manifest names them"`
		Vulnerabilities []Vulnerability `json:"vulnerabilities" jsonschema:"sorted by id and module"`
		Answer          Answer          `json:"answer"`
	}
	upgradeParams struct {
		manifestParams
		planParams
		Module  string `json:"module" jsonschema:"the dependency, as code.deps names it"`
		Version string `json:"version" jsonschema:"the version to ask for, such as the latest code.deps lists"`
	}
	tidyParams struct {
		manifestParams
		planParams
	}
)

// upgradeReaders read, by the name a row gives the form, a finding a
// provider left on a manifest where a dependency can be upgraded: text is
// what the manifest has where the finding is, and fixes the fixes offered
// for it.
var upgradeReaders = map[string]func(text string, fixes []offer) Upgrade{
	// gopls marks the line that requires the module, as path and version,
	// and offers to run go get with the path, an at sign and the newest
	// version.
	"gopls upgrade": func(text string, fixes []offer) Upgrade {
		found := Upgrade{}
		if fields := strings.Fields(text); len(fields) >= 2 {
			found.Module, found.Version = fields[0], fields[1]
		}
		for _, fix := range fixes {
			var run struct {
				Get []string `json:"GoCmdArgs"`
			}
			if fix.command == nil || len(fix.command.Arguments) == 0 || json.Unmarshal(fix.command.Arguments[0], &run) != nil || len(run.Get) == 0 {
				continue
			}
			if module, version, ok := strings.Cut(run.Get[0], "@"); ok && module == found.Module {
				found.Latest = version
			}
		}
		return found
	},
}

// vulnerabilityReaders read, by the name a row gives the form, what a
// provider's command answers about the weaknesses a project's dependencies
// have. A row's At has a path relative to the manifest's folder, and no
// text.
var vulnerabilityReaders = map[string]func(result jsontext.Value) ([]Vulnerability, error){
	// govulncheck says each weakness once for the module that has it, once
	// more for each package of it the code imports, and once more for each
	// function of it the code calls, with the calls that lead there from
	// the weak function back to the code's own. gopls answers with those
	// findings and the advisories they name.
	"govulncheck": func(result jsontext.Value) ([]Vulnerability, error) {
		var answer struct {
			Result struct {
				Entries map[string]struct {
					Aliases []string `json:"aliases"`
					Summary string   `json:"summary"`
				}
				Findings []struct {
					OSV   string `json:"osv"`
					Fixed string `json:"fixed_version"`
					Trace []struct {
						Module   string `json:"module"`
						Version  string `json:"version"`
						Package  string `json:"package"`
						Function string `json:"function"`
						Receiver string `json:"receiver"`
						Position *struct {
							Filename string `json:"filename"`
							Line     int    `json:"line"`
							Column   int    `json:"column"`
						} `json:"position"`
					} `json:"trace"`
				}
			}
		}
		if err := json.Unmarshal(result, &answer); err != nil {
			return nil, err
		}
		const (
			reachRequired = iota
			reachImported
			reachCalled
		)
		reach := []string{"required", "imported", "called"}
		var found []Vulnerability
		for _, finding := range answer.Result.Findings {
			if len(finding.Trace) == 0 {
				continue
			}
			weak, entry := finding.Trace[0], answer.Result.Entries[finding.OSV]
			at := slices.IndexFunc(found, func(v Vulnerability) bool { return v.ID == finding.OSV && v.Module == weak.Module })
			if at < 0 {
				at, found = len(found), append(found, Vulnerability{ID: finding.OSV, Aliases: entry.Aliases, Summary: entry.Summary, Module: weak.Module, Version: weak.Version, Fixed: finding.Fixed, Reach: reach[reachRequired]})
			}
			level := reachRequired
			switch {
			case weak.Function != "":
				level = reachCalled
			case weak.Package != "":
				level = reachImported
			}
			if level <= slices.Index(reach, found[at].Reach) {
				continue
			}
			found[at].Reach = reach[level]
			if level < reachCalled {
				continue
			}
			found[at].Calls = weak.Package + "." + strings.TrimPrefix(weak.Receiver+"."+weak.Function, ".")
			if last := finding.Trace[len(finding.Trace)-1]; last.Module != weak.Module && last.Position != nil {
				found[at].At = &Site{Location{Path: last.Position.Filename, Line: last.Position.Line, Column: last.Position.Column}}
			}
		}
		slices.SortFunc(found, func(a, b Vulnerability) int { return cmp.Or(cmp.Compare(a.ID, b.ID), cmp.Compare(a.Module, b.Module)) })
		return found, nil
	},
}

// manifest finds the manifest a call is about and its provider: the file at
// the path when it is one, and else the nearest one above the path, up to
// the folder, that has the name the provider of a file there gives its
// manifest. When no provider reads one there, it returns an *unavailableError.
// The error for a folder with manifests under it names them, and none is taken.
func (q *query) manifest(path, operation string) (string, *language.Server, error) {
	if path = cmp.Or(path, "."); !filepath.IsLocal(path) {
		return "", nil, &api.Error{Code: api.CodeBadRequest, Message: fmt.Sprintf("path is %q; give a path inside the folder", path)}
	}
	from := filepath.Join(q.folder, path)
	info, err := os.Stat(from)
	if err != nil {
		return "", nil, &api.Error{Code: api.CodeNotFound, Message: filepath.ToSlash(path) + " is not there"}
	}
	// none is the error where no manifest is found from the path: for a
	// folder, the manifests under it are what the caller can choose from.
	none := func(because Answer) (string, *language.Server, error) {
		if !info.IsDir() {
			return "", nil, &unavailableError{answer: because}
		}
		under, err := q.manifests(filepath.Join(q.folder, path))
		if err != nil {
			return "", nil, err
		}
		if under == "" {
			return "", nil, &unavailableError{answer: because}
		}
		return "", nil, &unavailableError{answer: q.unavailable("", fmt.Sprintf("no manifest is in %s or above it, and under it are %s: give the path of one", filepath.ToSlash(filepath.Clean(path)), under))}
	}
	// A folder is asked about by a file in it that a provider serves, and
	// first by one whose provider reads a manifest.
	if info.IsDir() {
		entries, err := os.ReadDir(from)
		if err != nil {
			return "", nil, err
		}
		at := slices.IndexFunc(entries, func(entry os.DirEntry) bool { return !entry.IsDir() && language.ManifestOf(entry.Name()) != "" })
		if at < 0 {
			at = slices.IndexFunc(entries, func(entry os.DirEntry) bool { return !entry.IsDir() && language.Named(entry.Name()) != "" })
		}
		if at < 0 {
			return none(q.unavailable("", "no language server serves a file in "+q.rel(from)))
		}
		from = filepath.Join(from, entries[at].Name())
	}
	server, err := q.serve(from)
	if because, ok := unavailableAnswer(err); ok {
		return none(because)
	}
	if err != nil {
		return "", nil, err
	}
	name := server.Manifest()
	if name == "" {
		return none(q.unoffered(server, operation))
	}
	for dir := filepath.Dir(from); ; dir = filepath.Dir(dir) {
		if _, err := os.Stat(filepath.Join(dir, name)); err == nil {
			file := filepath.Join(dir, name)
			if server, err = q.serve(file); err != nil {
				return "", nil, err
			}
			err = server.Show(file)
			return file, server, err
		}
		if rel, err := filepath.Rel(q.folder, dir); err != nil || rel == "." || !filepath.IsLocal(rel) {
			return none(q.unavailable(server.Name(), fmt.Sprintf("no %s is at or above %s", name, q.rel(from))))
		}
	}
}

// manifests lists the manifests under a folder, among the files git doesn't
// ignore, in path order.
func (q *query) manifests(under string) (string, error) {
	listed, truncated, err := q.code.files.Listed(q.ctx, under)
	if err != nil {
		return "", err
	}
	var found []string
	for _, rel := range listed {
		if name := filepath.Base(rel); name == language.ManifestOf(name) {
			found = append(found, q.rel(filepath.Join(under, rel)))
		}
	}
	if more := len(found) - listLimit; more > 0 {
		found = append(found[:listLimit], fmt.Sprintf("%d more", more))
	}
	if truncated && len(found) > 0 {
		found = append(found, fmt.Sprintf("and any past the first %d paths, which were not looked through", len(listed)))
	}
	return strings.Join(found, ", "), nil
}

func (c *Code) deps(ctx context.Context, _ api.Owner, p depsParams) (depsResult, error) {
	what := p.What
	if len(what) == 0 {
		what = []string{"upgrades", "vulnerabilities"}
	}
	var unique []string
	for _, each := range what {
		if each != "upgrades" && each != "vulnerabilities" {
			return depsResult{}, &api.Error{Code: api.CodeBadRequest, Message: fmt.Sprintf("what has %q; it lists upgrades, vulnerabilities, or both", each)}
		}
		if !slices.Contains(unique, each) {
			unique = append(unique, each)
		}
	}
	what = unique
	q := c.ask(ctx, string(p.Folder))
	defer q.done()
	var result depsResult
	manifest, server, err := q.manifest(p.Path, "deps")
	if because, ok := unavailableAnswer(err); ok {
		result.Answer = because
		return result, nil
	}
	switch {
	case err != nil:
		return depsResult{}, err
	case len(server.Operations("deps")) == 0:
		result.Answer = q.unoffered(server, "deps")
		return result, nil
	}
	result.Manifest = q.rel(manifest)
	var checked []string
	for _, each := range what {
		row := server.Operation("deps." + each)
		if row.Command == "" {
			q.gap(each, server.Name()+" has no command known to list them")
			continue
		}
		if each == "vulnerabilities" {
			found, why, err := q.vulnerabilities(server, row, manifest)
			if err != nil {
				return depsResult{}, err
			}
			if why != "" {
				q.gap(each, why)
				continue
			}
			result.Vulnerabilities = found
			if len(found) == 1 {
				checked = append(checked, "1 vulnerability")
			} else {
				checked = append(checked, fmt.Sprintf("%d vulnerabilities", len(found)))
			}
			continue
		}
		found, why, err := q.upgrades(server, row, manifest)
		if err != nil {
			return depsResult{}, err
		}
		if why != "" {
			q.gap(each, why)
			continue
		}
		result.Upgrades = found
		checked = append(checked, count(len(found), "upgrade"))
	}
	result.Answer = q.answer(server.Name(), strings.Join(checked, ", "))
	return result, nil
}

func (q *query) vulnerabilities(server *language.Server, row language.Operation, manifest string) ([]Vulnerability, string, error) {
	arguments, err := filled(row.Arguments, map[string]any{"manifest": language.URI(manifest)})
	if err != nil {
		return nil, "", fmt.Errorf("the arguments of %s are not JSON: %w", row.Command, err)
	}
	// Drop any edit the command sends: listing changes nothing.
	answer, _, because, err := q.ran(server, row, manifest, command{Command: row.Command, Arguments: arguments})
	if err != nil || because != "" {
		return nil, because, err
	}
	found, err := vulnerabilityReaders[row.Reads](answer)
	if err != nil {
		return nil, "", fmt.Errorf("%s answered %s with what isn't a %s result: %w", server.Name(), row.Command, row.Reads, err)
	}
	for i := range found {
		if found[i].At != nil {
			found[i].At = &Site{q.location(server, place{file: filepath.Join(filepath.Dir(manifest), found[i].At.Path), at: position{Line: found[i].At.Line - 1, Character: found[i].At.Column - 1}})}
		}
	}
	return found, "", nil
}

func (q *query) upgrades(server *language.Server, row language.Operation, manifest string) ([]Upgrade, string, error) {
	arguments, err := filled(row.Arguments, map[string]any{"manifest": language.URI(manifest)})
	if err != nil {
		return nil, "", fmt.Errorf("the arguments of %s are not JSON: %w", row.Command, err)
	}
	// Drop any edit the command sends: listing changes nothing.
	if _, _, because, err := q.ran(server, row, manifest, command{Command: row.Command, Arguments: arguments}); err != nil || because != "" {
		return nil, because, err
	}
	// Upgrades are published asynchronously on the manifest once a project file is settled.
	files, _, err := q.scope([]string{q.rel(filepath.Dir(manifest))})
	if err != nil {
		return nil, "", err
	}
	at := slices.IndexFunc(files, func(file string) bool { return server.Pulls(file) && server.Within(file) })
	if at < 0 || server.Operation("settle").Command == "" {
		return nil, server.Name() + " publishes them when it likes, and nothing says when it has", nil
	}
	if err := q.settled(server, files[at:at+1]); refused(err) {
		return nil, refusalText(err), nil
	} else if err != nil {
		return nil, "", err
	}
	lines, err := q.lines(server, manifest)
	if err != nil {
		return nil, "", err
	}
	var found []Upgrade
	for _, raw := range server.Published(manifest) {
		var finding struct {
			Range  span   `json:"range"`
			Source string `json:"source"`
		}
		if err := json.Unmarshal(raw, &finding); err != nil || finding.Source != row.Source || finding.Range.Start.Line >= len(lines) {
			continue
		}
		fixes, err := q.offered(server, manifest, finding.Range, server.Operation("fix").Kinds, []jsontext.Value{raw})
		if err != nil {
			return nil, "", err
		}
		line := lines[finding.Range.Start.Line]
		from := byteOffset(line, finding.Range.Start.Character)
		to := len(line)
		if finding.Range.End.Line == finding.Range.Start.Line {
			to = max(from, byteOffset(line, finding.Range.End.Character))
		}
		upgrade := upgradeReaders[row.Reads](line[from:to], fixes)
		upgrade.Location = q.location(server, place{file: manifest, at: finding.Range.Start})
		found = append(found, upgrade)
	}
	slices.SortFunc(found, func(a, b Upgrade) int { return cmp.Or(cmp.Compare(a.Line, b.Line), cmp.Compare(a.Column, b.Column)) })
	// An empty result can also mean the proxy was unreachable.
	if len(found) == 0 && row.Silent != "" {
		return nil, row.Silent, nil
	}
	return found, "", nil
}

func (c *Code) upgrade(ctx context.Context, _ api.Owner, p upgradeParams) (changed, error) {
	if p.Module == "" || p.Version == "" {
		return changed{}, &api.Error{Code: api.CodeBadRequest, Message: "give the module and the version to ask for; code.deps lists the newest of each"}
	}
	return c.depend(ctx, p.manifestParams, p.planParams, "upgrade", map[string]any{"spec": p.Module + "@" + p.Version})
}

func (c *Code) tidy(ctx context.Context, _ api.Owner, p tidyParams) (changed, error) {
	return c.depend(ctx, p.manifestParams, p.planParams, "tidy", map[string]any{})
}

func (c *Code) depend(ctx context.Context, p manifestParams, wanted planParams, name string, values map[string]any) (changed, error) {
	q := c.ask(ctx, string(p.Folder))
	defer q.done()
	manifest, server, err := q.manifest(p.Path, name)
	if because, ok := unavailableAnswer(err); ok {
		return changed{Answer: because}, nil
	}
	switch {
	case err != nil:
		return changed{}, err
	case server.Operation(name).Command == "":
		return changed{Answer: q.unoffered(server, name)}, nil
	}
	values["manifest"] = language.URI(manifest)
	return q.perform(doing{server: server, file: manifest, row: server.Operation(name), values: values}, wanted)
}
