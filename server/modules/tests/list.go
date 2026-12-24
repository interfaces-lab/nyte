package tests

import (
	"context"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/internal/abs"
	"github.com/interfaces-lab/nyte/server/modules/code"
)

// linesNamed is how many of the lines with a test that can't be listed an
// answer names for one reason.
const linesNamed = 5

type Declares struct {
	Name string   `json:"name" jsonschema:"the test, as the runner names it in the results of a run: after the names of the groups it is in, with > between them"`
	Line int      `json:"line" jsonschema:"where it is declared, counted from 1"`
	End  int      `json:"end" jsonschema:"the last line of its declaration, its body included"`
	Run  string   `json:"run" jsonschema:"what to give tests.run or tests.follow as run, with the file as the one path, to run this test and no other"`
	Also []string `json:"also,omitzero" jsonschema:"the other tests of the file that run runs too, by name, since the runner can't tell them from this one"`
}

type (
	listParams struct {
		api.Object
		Folder abs.Path `json:"folder"`
		Path   string   `json:"path" jsonschema:"a file, relative to folder"`
	}
	listResult struct {
		api.Object
		Runner string      `json:"runner,omitzero" jsonschema:"the name of the row that runs the file; absent when none does"`
		Folder string      `json:"folder,omitzero" jsonschema:"the package it runs in, relative to folder"`
		Tests  []Declares  `json:"tests"`
		Run    string      `json:"run,omitzero" jsonschema:"what to give as run to run the file's tests and no others, for a runner that runs more than a file; absent when the file as the one path does it"`
		Inside string      `json:"inside,omitzero" jsonschema:"what is between a test's name and that of a test inside it, in the results of a run"`
		Answer code.Answer `json:"answer"`
	}
)

func (t *Tests) list(ctx context.Context, _ api.Owner, p listParams) (listResult, error) {
	unavailable := func(runner, why string) (listResult, error) {
		return listResult{Runner: runner, Tests: []Declares{}, Answer: code.Answer{State: code.Unavailable, Provider: runner, Reason: why}}, nil
	}
	a := &asking{tests: t, folder: string(p.Folder), p: runParams{Paths: []string{p.Path}}}
	if info, err := os.Stat(filepath.Join(a.folder, p.Path)); err == nil && info.IsDir() {
		return listResult{}, &api.Error{Code: api.CodeBadRequest, Message: p.Path + " is a folder; give a file"}
	}
	units, err := a.plan(ctx)
	if err != nil {
		return listResult{}, err
	}
	if len(units) == 0 {
		for _, where := range a.result.Untested {
			return unavailable("", where+": "+declaredIn+" says it has no tests")
		}
		return unavailable("", a.gaps[0].Why)
	}
	// Packages of two markers may hold the file: the one whose tests are
	// written as the file is named has it.
	at := max(0, slices.IndexFunc(units, func(u *unit) bool { return u.row.finds() != nil && u.row.finds().holds(p.Path) }))
	u := units[at]
	finds := u.row.finds()
	if finds == nil {
		return unavailable(u.row.Name, "the row of "+u.row.Name+" does not say how the tests of a file are found")
	}

	r := listResult{Runner: u.row.Name, Folder: a.shown(u.dir), Tests: []Declares{}, Inside: " > ", Answer: code.Answer{State: code.Complete, Provider: u.row.Name}}
	if u.row.Reader == "go-test-json" {
		r.Inside = "/"
	}
	if finds.holds(p.Path) {
		shared, err := t.files.Text(a.folder, p.Path, "")
		if err != nil {
			return listResult{}, err
		}
		var all [][]string
		unknown := map[string][]int{}
		for _, f := range finds.find(shared.Text) {
			if f.unknown != "" {
				unknown[f.unknown] = append(unknown[f.unknown], f.line)
				continue
			}
			all = append(all, f.names)
			r.Tests = append(r.Tests, Declares{Name: strings.Join(f.names, " > "), Line: f.line, End: f.end, Run: finds.only(f.names)})
		}
		called := map[string][]string{}
		for i, names := range all {
			for _, name := range finds.called(names) {
				called[name] = append(called[name], r.Tests[i].Name)
			}
		}
		for i, names := range all {
			also := called[strings.Join(names, " ")]
			at := slices.Index(also, r.Tests[i].Name)
			r.Tests[i].Also = slices.Concat(also[:at], also[at+1:])
		}
		if u.row.FileRuns != "" && len(all) > 0 {
			r.Run = finds.only(all...)
		}
		r.Answer.Checked = count(len(r.Tests), "test")
		for why, on := range unknown {
			a.gap(where(a.shown(filepath.Join(a.folder, p.Path)), on), why)
		}
	}
	slices.SortFunc(a.gaps, code.Unchecked.Compare)
	r.Answer.Unchecked = a.gaps
	if len(a.gaps) > 0 {
		r.Answer.State = code.Partial
	}
	return r, nil
}

// where names lines of a file.
func where(file string, on []int) string {
	if len(on) == 1 {
		return fmt.Sprintf("%s:%d", file, on[0])
	}
	named := make([]string, min(len(on), linesNamed))
	for i := range named {
		named[i] = strconv.Itoa(on[i])
	}
	said := file + " lines " + strings.Join(named, ", ")
	if more := len(on) - len(named); more > 0 {
		said += fmt.Sprintf(" and %d more", more)
	}
	return said
}
