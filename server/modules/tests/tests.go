// Package tests runs the tests of a folder for agents, the CLI and the editor
// alike, and reads what their runners report: which tests failed, where and
// with what, how many did not, and which lines no test ran. It profiles them
// too: it runs the tests or the benchmarks of one package under the runner's
// profiler, keeps the profile, and says from it which functions the time or
// the memory went to. It has no code for any one runner. A runner is a row of
// data, a Runner, and what it writes is read by the reader for its format.
// Every answer ends by saying how much of what was asked ran and was read.
package tests

import (
	"cmp"
	"context"
	"errors"
	"fmt"
	"io"
	"maps"
	"os"
	"path"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"github.com/google/jsonschema-go/jsonschema"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/internal/abs"
	"github.com/interfaces-lab/nyte/server/internal/agentenv"
	"github.com/interfaces-lab/nyte/server/internal/supervisor"
	"github.com/interfaces-lab/nyte/server/internal/tree"
	"github.com/interfaces-lab/nyte/server/modules/code"
	"github.com/interfaces-lab/nyte/server/workspace"
)

const (
	// runWithin is how long a call's commands may take together when it
	// names no timeout: as long as go test gives one package.
	runWithin = 10 * time.Minute
	// messageLines and lineBytes bound what a failure says unless all of it
	// is asked for, and wholeBytes what it says then.
	messageLines = 12
	lineBytes    = 400
	wholeBytes   = 64 << 10
	// outputLines is how much of the end of a command's output an answer
	// has, for a run whose results it could not read.
	outputLines = 20
	// declaredIn is the file a folder declares its runners in.
	declaredIn = ".nyte/code.json"
)

var errTimedOut = errors.New("the tests timed out")

type Tests struct {
	files *workspace.Workspace
	trees *tree.Ledger
	env   agentenv.Env
	after func(time.Duration) <-chan time.Time
	// declares answers with what a folder declares for its tests.
	declares func(ctx context.Context, folder string) (Declared, error)

	// profiles is the folder the profiles captured are saved in, kept what
	// it may hold, and saving guards it.
	profiles string
	kept     kept
	saving   sync.Mutex
}

// New makes the runner of tests. A command it starts is in trees, so that it
// ends with the call and with the server, and gets env, as a chat's shell
// command does. after is how it waits; time.After when nil. profiles is the
// folder it keeps the profiles it captures in. declares answers with what a
// folder declares for its tests, as its owner lets it.
func New(files *workspace.Workspace, trees *tree.Ledger, env agentenv.Env, after func(time.Duration) <-chan time.Time, profiles string, declares func(ctx context.Context, folder string) (Declared, error)) *Tests {
	if after == nil {
		after = time.After
	}
	return &Tests{files: files, trees: trees, env: env, after: after, declares: declares, profiles: profiles, kept: kept{count: 20, bytes: 64 << 20, age: 7 * 24 * time.Hour}}
}

type Outcome string

const (
	Passed  Outcome = "passed"
	Failed  Outcome = "failed"
	Skipped Outcome = "skipped"
)

func (Outcome) JSONSchema() *jsonschema.Schema {
	return &jsonschema.Schema{Type: "string", Enum: []any{Passed, Failed, Skipped}}
}

type Kind string

const (
	// Test is a test that failed, Build a package whose tests did not
	// compile, and Ran a suite that failed outside any test.
	Test  Kind = "test"
	Build Kind = "build"
	Ran   Kind = "run"
)

func (Kind) JSONSchema() *jsonschema.Schema {
	return &jsonschema.Schema{Type: "string", Enum: []any{Test, Build, Ran}}
}

type Failure struct {
	Path    string `json:"path" jsonschema:"relative to folder, with slashes; the file of the place, else the test's file or its suite's folder"`
	Line    int    `json:"line,omitzero" jsonschema:"counted from 1; absent when the runner gives no place"`
	Column  int    `json:"column,omitzero" jsonschema:"counted from 1; absent when the runner gives none"`
	Kind    Kind   `json:"kind" jsonschema:"test: a test failed. build: the tests of a package did not compile. run: a suite failed outside any test, as a file that did not load does"`
	Name    string `json:"name,omitzero" jsonschema:"the test, as its runner names it; absent for build and run"`
	Suite   string `json:"suite,omitzero" jsonschema:"what the runner groups the test in, as a path relative to folder: a Go package's folder, a test file"`
	Message string `json:"message" jsonschema:"what the runner wrote about the failure, as its reader takes it"`
	Error   string `json:"error,omitzero" jsonschema:"the line that says what failed, where message begins with something else, as what the test printed before it failed"`
	Cut     int    `json:"cut,omitzero" jsonschema:"how many lines the runner wrote beyond message; full gives them"`
}

type Counts struct {
	Passed  int `json:"passed"`
	Failed  int `json:"failed"`
	Skipped int `json:"skipped"`
}

type Listed struct {
	Suite   string  `json:"suite,omitzero"`
	Name    string  `json:"name"`
	Outcome Outcome `json:"outcome"`
}

type Suite struct {
	Name   string `json:"name" jsonschema:"a path relative to folder: a Go package's folder, a test file"`
	Counts Counts `json:"counts"`
	Cached bool   `json:"cached,omitzero" jsonschema:"the runner took the suite's results from its cache"`
}

type Wider struct {
	Path string `json:"path" jsonschema:"a path asked for"`
	Ran  string `json:"ran" jsonschema:"what ran for it, in a few words"`
}

type Run struct {
	Runner  string  `json:"runner" jsonschema:"the name of the row that ran"`
	Folder  string  `json:"folder" jsonschema:"the package it ran in, relative to folder"`
	Command string  `json:"command" jsonschema:"the shell text that ran there; {tmp} stands for a folder made for the run and removed after it"`
	Paths   string  `json:"paths,omitzero" jsonschema:"what of the package the command names; absent when the runner chooses"`
	Wider   []Wider `json:"wider,omitzero" jsonschema:"the paths asked for that the runner ran more than"`
	Reader  string  `json:"reader,omitzero" jsonschema:"the format its results were read as; absent when the row has no reader"`
	Exit    int     `json:"exit" jsonschema:"the command's exit code, or 128 and the signal that ended it"`
	Stopped bool    `json:"stopped,omitzero" jsonschema:"the command was ended when the time ran out"`
	Counts  Counts  `json:"counts"`
	Suites  []Suite `json:"suites,omitzero" jsonschema:"the suites that have a test, sorted by name"`
	Output  string  `json:"output,omitzero" jsonschema:"the end of what the command printed, when its results could not be read or do not say why it failed"`
	Cut     int     `json:"cut,omitzero" jsonschema:"how many lines it printed before output"`
	Elapsed int     `json:"elapsed_ms" jsonschema:"how long the command took; the one thing that differs between two runs of the same tests"`
}

type Covered struct {
	Path    string  `json:"path" jsonschema:"a file, relative to folder"`
	Covered int     `json:"covered"`
	Total   int     `json:"total"`
	Unit    string  `json:"unit" jsonschema:"what is counted: statements or lines"`
	Missed  []Range `json:"missed,omitzero" jsonschema:"with missed: its lines no test ran, as ranges in order"`
}

type Range struct {
	Line int `json:"line" jsonschema:"the first line, counted from 1"`
	End  int `json:"end" jsonschema:"the last line"`
}

type (
	runParams struct {
		api.Object
		Folder    abs.Path  `json:"folder"`
		Paths     []string  `json:"paths,omitzero" jsonschema:"files and folders relative to folder; the whole folder when absent"`
		Run       string    `json:"run,omitzero" jsonschema:"run the tests whose name matches, written as the runner takes it"`
		Cover     bool      `json:"cover,omitzero" jsonschema:"measure which statements or lines the tests ran"`
		Uncovered string    `json:"uncovered,omitzero" jsonschema:"a file relative to folder: list the lines of it no test ran"`
		Missed    bool      `json:"missed,omitzero" jsonschema:"measure coverage, and list the lines no test ran of every file it measured, in the file's row"`
		Fresh     bool      `json:"fresh,omitzero" jsonschema:"take no result from a runner's cache"`
		Full      bool      `json:"full,omitzero" jsonschema:"give all a runner wrote about each failure"`
		List      []Outcome `json:"list,omitzero" jsonschema:"list the tests that ended so in tests"`
		Timeout   int       `json:"timeout,omitzero" jsonschema:"seconds the commands may take together; 600 when absent"`
	}
	runResult struct {
		api.Object
		Failures  []Failure         `json:"failures"`
		Tests     []Listed          `json:"tests,omitzero"`
		Counts    Counts            `json:"counts"`
		Runs      []Run             `json:"runs"`
		Unserved  []string          `json:"unserved,omitzero"`
		Untested  []string          `json:"untested,omitzero" jsonschema:"the packages under the paths that the folder's .nyte/code.json says have no tests, where nothing ran"`
		Coverage  []Covered         `json:"coverage,omitzero"`
		Uncovered []Range           `json:"uncovered,omitzero"`
		Versions  map[string]string `json:"versions,omitzero" jsonschema:"from tests.follow: for each file asked for, with a failure or in coverage, by its path relative to folder, what documents.open calls disk for the text that was run. A file written since the run began is left out"`
		Answer    code.Answer       `json:"answer"`
	}
)

func (t *Tests) Methods() []api.Method {
	return append(t.profileMethods(),
		api.Define("tests.run", "Run the tests of files and folders, and read what their runners report. Nothing runs unless this is called, and nothing runs that paths does not name. folder is an absolute path, and paths are files and folders relative to it: the whole folder when there are none, and one that is not there is not_found."+
			" A runner is a row of data: the file that marks a package, such as go.mod or package.json, what that file must say, the command to run, how a path is written for it, and the format its results are read in. The rows are go, for a folder with go.mod, which runs go test -json; vitest, bun and node, for a folder whose package.json has a test script that is vitest --run, bun test or node --test with its files, each run with a reporter added that writes JUnit XML or TAP to a file; and script, for any other test script, which runs it as it is written and has no reader."+
			" A folder asked for runs every package at or under it, among the files git doesn't ignore, each by the first row that serves it, and, when it is inside a package, that package for the folder alone. A file runs the nearest package at or above it. What is written for the runner is in the run's paths: for go a folder is ./folder/... and a file is the package in its folder, since go test runs no less, which wider says. A runner with no way to write a folder or a file runs its whole package, and wider says so. run selects tests by name, passed as the runner takes it: go -run, vitest and bun -t, node --test-name-pattern. fresh takes no result from a cache: go test gets -count=1, and the other runners keep none."+
			" Each command is run by /bin/sh in its package's folder, one after another in the order of their folders, with the environment a chat's shell command gets and the row's folder of programs, such as node_modules/.bin, before the PATH. It is a process tree of the server: when the call is canceled, or the commands together take longer than timeout, everything it started is ended."+
			" failures has a row for each test that failed, sorted by path, line and name: its name, the suite it is in, its message, and its place, which is where the runner says the failure was reported, else where the test is, else its file or its suite's folder without a line. A package whose tests did not compile has rows of kind build, one for each error the compiler wrote, and a suite that failed outside any test, as a file that did not load does, has one of kind run. message is what the runner wrote about the failure, without its empty lines, up to 12 lines of up to 400 bytes, and cut counts the lines beyond it; with full it is all of it, up to 64 KiB. Of the trace of a Go panic, message keeps the panic and the calls in the folder unless full is given, and cut counts the rest. counts counts the tests that passed, failed and were skipped in every run, and each run and each of its suites has its own. A test that only groups other tests is not counted, unless it failed and none of them did. tests lists the tests that ended as list names, sorted by suite and name."+
			" runs has one row for each command, sorted by folder: the runner, the package, the command, its exit code, its counts, its suites, and how many of those the runner answered from its cache, which go test does for a package nothing changed in. unserved names the packages under the paths that no row serves and that declare no tests, such as a package.json with no test script, and they leave the answer complete. A package whose marker has tests where a row looks for them that no row matches, or can't be read, is named in unchecked, and makes the answer partial. A row with no reader, and a run whose report can't be read or names no failure though the command failed, have the end of what the command printed in output, and make the answer partial. So does a path no runner serves, a runner that is not installed, a script that is left out because the packages under it ran, and a run the timeout ended, whose row has what was read until then."+
			" With cover each runner is asked to measure coverage, and coverage has a row for each file it measured, sorted by path: how many of its statements, or of its lines where the runner counts those, the tests ran. go test writes a profile of statements; bun and node write lcov, which counts lines. A package whose runner has no coverage, or lacks what it needs for it, as vitest does without @vitest/coverage-v8 or @vitest/coverage-istanbul installed, is not run, and unchecked says why. uncovered names a file: its lines that no test ran are listed in uncovered, as ranges in order, and coverage is measured as with cover. When no paths are given with it, the tests of the file's folder run."+
			" A folder's own file, .nyte/code.json, may declare rows of this kind under runners, which are tried before the built-in rows for the same marker, and name under untested the packages that have no tests: nothing runs in one, and untested lists it. What it declares is used only where the owner trusts the folder, as workspace.trust says. Elsewhere the built-in rows run as they do without the file, and unchecked names each package a declaration is for, with why it was not used: the folder is not trusted, or the file can't be read."+
			" answer ends the result. It is complete when every package the paths name ran to its end and its results were read; partial when unchecked lists what did not run or was not read; and unavailable, with no rows, when nothing ran, for the reason given. unchecked names each by a path relative to folder, a path asked for or the folder of a package, with why, and has them for an unavailable answer too. A test that failed does not make an answer partial: failures has it. provider is the runner, when one row ran everything, and checked counts the tests read. The same call on the same files gives the same result, apart from elapsed_ms and from a runner's cache, which answers the second call.",
			t.run),
		api.Define("tests.list", "List the tests a file declares, without running anything: each with its name, the lines of its declaration, and what tests.run takes as run to run it and no other. Nothing is started, neither a runner nor a language server. The row is the one tests.run runs the file with, and its finds says how its tests are found: which files hold tests by their name, what the declaration of one looks like, and how comments and strings are written, which are passed over. The file's text is read as its editors share it, unsaved changes included, while a run reads what is saved. A file the row holds no tests in by its name has none: the answer is complete and has no checked, which counts the tests listed for one that may."+
			" For go a test is a function of a file named *_test.go that is named as go test wants, Test, Fuzz or Example, with its parameter: benchmarks are left out, as go test leaves them out. For vitest, bun and node it is a call of test or it, with modifiers such as .only or .skipIf(slow), whose first argument is a string, in the calls of describe around it, whose names go before its own."+
			" Not listed is what only a run can name. A test, or a group with tests in it, whose name is computed, from a variable or a template with a value in it, and one named from a table, as test.each has, is in unchecked with its lines and why, and the answer is partial: running the file runs them. A test made by a test, as t.Run and node's t.test make one, is part of the test that makes it, and runs with it. A Go file that is built for another system lists its tests, and a run of one says that none ran. A test declared by a function with another name, as a suite library or a helper of the file's own does it, is not seen, and nothing says so. "+
			" run writes the name so that a regular expression matches nothing else: ^TestA$ does not run TestAB. also names the tests of the file that run all the same because the runner can't tell them apart: two with one name, and for node, which matches a name without its groups too, the test adds of a group with a test adds outside it. The file goes with it as the one path. vitest takes a path as a part of one, so a file whose path has that of the asked one in it, as a.test.tsx has a.test.ts, runs too. For a runner that runs more than a file, as go test runs a package, run beside tests selects the file's tests and no others."+
			" answer is unavailable when no row runs the file, with why, and when the row does not say how its tests are found, as script does not. A row the folder declares finds tests as the built-in row of its name does, unless it has finds of its own.",
			t.list, api.Repeatable),
		api.Stream("tests.follow", "Run tests as tests.run does, with the same params and the same result, and say how the run goes. The first event of each command says that it started. A runner that writes its results as its tests run, as go test does, then sends the tests that began and ended since the last event, by the names the result has for them. One that writes a report when it is done, as vitest, bun and node do here, sends nothing more: that it runs is all that is known, and each says so. What a test said and the counts are in the result alone, once every command ended. versions in it names the text of each file it has something about, as documents.open does in disk, so that an editor can tell a file that changed since. Cancel the call to stop: everything it started is ended, and nothing is answered.",
			t.follow),
	)
}

// asking is one call: what was asked and what is answered so far.
type asking struct {
	tests  *Tests
	folder string
	p      runParams
	gaps   []code.Unchecked
	result runResult
	// measured says the file whose missed lines were asked for was measured.
	measured bool
	// selected says a test that has a name to select it by ran.
	selected bool
	// told is where a run that is followed says how it goes.
	told *telling
	// rows are the rows tried, those the folder declares first, and
	// untested the packages it says have no tests.
	rows     []Runner
	untested []string
}

// gap leaves something unchecked. paths are the ones what stands for, where
// it does not name each of them.
func (a *asking) gap(what, why string, paths ...string) {
	a.gaps = append(a.gaps, code.Unchecked{What: what, Why: why, Files: paths})
}

// shown is a path as an answer gives it: relative to the folder, with
// slashes, or absolute when it is outside.
func (a *asking) shown(file string) string { return relative(a.folder, file) }

// inFolder names what a reader of a unit's results read as the answer does: a
// path relative to the folder asked about.
func (a *asking) inFolder(u *unit, file string) string {
	switch {
	case file == "":
		return ""
	case filepath.IsAbs(file):
		return a.shown(file)
	}
	return a.shown(filepath.Join(u.dir, filepath.FromSlash(file)))
}

func count(n int, thing string) string {
	if n == 1 {
		return "1 " + thing
	}
	return fmt.Sprintf("%d %ss", n, thing)
}

// environment is what a unit's command gets beyond the server's own: what a
// chat's shell command gets, with its row's programs before the PATH of
// that. installed says the program the row needs is among them.
func (a *asking) environment(u *unit) (env []string, installed bool) {
	env = a.tests.env.Vars(nil)
	base := os.Getenv("PATH")
	for _, v := range env {
		if inherited, ok := strings.CutPrefix(v, "PATH="); ok {
			base = inherited
		}
	}
	programs := u.path(a.folder, base)
	installed = u.row.Needs == "" || slices.ContainsFunc(filepath.SplitList(programs), func(dir string) bool {
		info, err := os.Stat(filepath.Join(dir, u.row.Needs))
		return err == nil && !info.IsDir() && info.Mode()&0o111 != 0
	})
	return append(slices.Clip(env), "PATH="+programs), installed
}

func (t *Tests) run(ctx context.Context, _ api.Owner, p runParams) (runResult, error) {
	return t.answer(ctx, p, nil)
}

// answer runs what is asked. told, when it is not nil, is told how it goes.
func (t *Tests) answer(ctx context.Context, p runParams, told *telling) (runResult, error) {
	a := &asking{tests: t, folder: string(p.Folder), p: p, told: told}
	a.p.Cover = p.Cover || p.Missed
	if p.Uncovered != "" {
		if !filepath.IsLocal(p.Uncovered) {
			return runResult{}, &api.Error{Code: api.CodeBadRequest, Message: fmt.Sprintf("uncovered is %q; give a file inside the folder", p.Uncovered)}
		}
		a.p.Cover, a.p.Uncovered = true, path.Clean(filepath.ToSlash(p.Uncovered))
		if len(p.Paths) == 0 {
			a.p.Paths = []string{path.Dir(a.p.Uncovered)}
		}
	}
	if len(a.p.Paths) == 0 {
		a.p.Paths = []string{"."}
	}
	units, err := a.plan(ctx)
	if err != nil {
		return runResult{}, err
	}

	ctx, end, within := t.within(ctx, p.Timeout)
	defer end()

	var late []string
	for _, u := range units {
		where := a.shown(u.dir)
		env, installed := a.environment(u)
		switch {
		case errors.Is(context.Cause(ctx), errTimedOut):
			late = append(late, where)
		case ctx.Err() != nil:
			return runResult{}, ctx.Err()
		case p.Run != "" && u.row.Run == "":
			a.gap(where, u.row.spoken()+" can't run tests by name")
		case a.p.Cover && u.row.Cover == nil:
			a.gap(where, u.row.spoken()+" can't measure coverage")
		case a.p.Cover && !u.measures(a.folder):
			need := strings.TrimPrefix(u.row.Cover.Needs[0], "node_modules/")
			a.gap(where, fmt.Sprintf("%s measures coverage with %s, which is not installed: run %s %s. Its tests run without coverage", u.row.Name, need, u.adds(a.folder), need))
		case !installed:
			a.gap(where, u.row.Needs+" is not installed: it is not on the PATH of the Nyte server")
		default:
			if err := a.execute(ctx, u, env, within); err != nil {
				return runResult{}, err
			}
		}
	}
	if len(late) > 0 {
		why := fmt.Sprintf("timed out after %d s before it ran", int(within.Seconds()))
		if len(late) > 1 {
			why += ", and before the " + count(len(late)-1, "package") + " after it"
			a.gap(late[0], why, late...)
		} else {
			a.gap(late[0], why)
		}
	}
	if a.p.Uncovered != "" && !a.measured && len(a.result.Runs) > 0 {
		a.gap(a.p.Uncovered, "no run measured its coverage")
	}

	r := &a.result
	// A name no test has is most often one mistyped, and no test of it
	// passed. Some runners say so, and others skip every test or run none.
	if p.Run != "" && len(r.Runs) > 0 && len(r.Failures) == 0 && !a.selected {
		for _, asked := range a.p.Paths {
			a.gap(path.Clean(filepath.ToSlash(asked)), "no test that "+p.Run+" matches ran")
		}
	}
	slices.SortFunc(r.Failures, func(x, y Failure) int {
		return cmp.Or(cmp.Compare(x.Path, y.Path), cmp.Compare(x.Line, y.Line), cmp.Compare(x.Column, y.Column), cmp.Compare(x.Suite, y.Suite), cmp.Compare(x.Name, y.Name), cmp.Compare(x.Message, y.Message))
	})
	slices.SortFunc(r.Tests, func(x, y Listed) int {
		return cmp.Or(cmp.Compare(x.Suite, y.Suite), cmp.Compare(x.Name, y.Name), cmp.Compare(x.Outcome, y.Outcome))
	})
	slices.SortFunc(r.Coverage, func(x, y Covered) int { return cmp.Compare(x.Path, y.Path) })
	slices.Sort(r.Unserved)
	r.Unserved = slices.Compact(r.Unserved)
	slices.Sort(r.Untested)
	r.Untested = slices.Compact(r.Untested)
	if len(r.Runs) == 0 && len(a.gaps) == 0 {
		for _, where := range r.Untested {
			a.gap(where, declaredIn+" says it has no tests")
		}
	}
	if r.Failures == nil {
		r.Failures = []Failure{}
	}

	slices.SortFunc(a.gaps, code.Unchecked.Compare)
	a.gaps = slices.CompactFunc(a.gaps, code.Unchecked.Same)
	if len(r.Runs) == 0 {
		why := make([]string, len(a.gaps))
		for i, gap := range a.gaps {
			why[i] = gap.What + ": " + gap.Why
		}
		return runResult{Failures: []Failure{}, Runs: []Run{}, Unserved: r.Unserved, Untested: r.Untested, Answer: code.Answer{State: code.Unavailable, Unchecked: a.gaps, Reason: strings.Join(why, "; ")}}, nil
	}
	r.Answer = code.Answer{State: code.Complete, Checked: count(r.Counts.Passed+r.Counts.Failed+r.Counts.Skipped, "test"), Unchecked: a.gaps}
	if len(a.gaps) > 0 {
		r.Answer.State = code.Partial
	}
	if !slices.ContainsFunc(r.Runs, func(run Run) bool { return run.Runner != r.Runs[0].Runner }) {
		r.Answer.Provider = r.Runs[0].Runner
	}
	return *r, nil
}

// plan finds the runs the paths ask for, with the rows the folder declares
// tried first. Where what it declares is not used, the built-in rows run as
// they do without it, and each package a declaration is for is named.
func (a *asking) plan(ctx context.Context) ([]*unit, error) {
	declared, err := a.tests.declares(ctx, a.folder)
	if err != nil {
		return nil, err
	}
	a.rows, a.untested = slices.Concat(declared.Runners, Runners), declared.Untested
	units, err := a.planned(ctx)
	switch {
	case err != nil:
		return nil, err
	case declared.Unused == "":
		return slices.DeleteFunc(units, func(u *unit) bool {
			own := false
			for i := range declared.Runners {
				own = own || u.row == &a.rows[i]
			}
			if !own {
				return false
			}
			u.trusts = declared.Trusts
			denied := u.dir != a.folder && !u.trusts(u.dir)
			if denied {
				a.gap(a.shown(u.dir), fmt.Sprintf("%s declares runner %s, not run: the folder is not trusted", declaredIn, u.row.Name))
			}
			return denied
		}), nil
	case len(declared.Runners) == 0 && len(declared.Untested) == 0:
		// A file that can't be read declares nothing that is known.
		a.gap(declaredIn, "not used: "+declared.Unused)
		return units, nil
	}
	unused := map[string]string{}
	for _, u := range units {
		for i := range declared.Runners {
			if u.row == &a.rows[i] {
				unused[a.shown(u.dir)] = "runner " + u.row.Name
			}
		}
	}
	for _, where := range a.result.Untested {
		unused[where] = "that it has no tests"
	}
	a.rows, a.untested, a.gaps, a.result.Unserved, a.result.Untested = Runners, nil, nil, nil, nil
	units, err = a.planned(ctx)
	for where, what := range unused {
		a.gap(where, fmt.Sprintf("%s declares %s, not used: %s", declaredIn, what, declared.Unused))
	}
	return units, err
}

// planned finds the runs the paths ask for, in the order they run: by
// folder, then as the rows are tried.
func (a *asking) planned(ctx context.Context) ([]*unit, error) {
	var units []*unit
	// row is the first row for a marker that serves the package in dir, for
	// all of it or for a file in it.
	row := func(dir, marker string, what *asked) (*Runner, map[string]string) {
		for i := range a.rows {
			row := &a.rows[i]
			if row.Marker != marker || what != nil && what.file && !row.takes(what.path) {
				continue
			}
			if read, ok := row.Serves(dir); ok {
				return row, read
			}
		}
		return nil, nil
	}
	// serve adds the run of that row, and says whether there is one.
	serve := func(dir, marker string, what *asked) bool {
		if where := a.shown(dir); slices.Contains(a.untested, where) {
			a.result.Untested = append(a.result.Untested, where)
			return true
		}
		row, read := row(dir, marker, what)
		if row == nil {
			return false
		}
		at := slices.IndexFunc(units, func(u *unit) bool { return u.row == row && u.dir == dir })
		if at < 0 {
			at, units = len(units), append(units, &unit{row: row, dir: dir, read: read})
		}
		if what == nil {
			units[at].whole = true
		} else {
			units[at].asked = append(units[at].asked, *what)
		}
		return true
	}
	// marks are the files that mark a package for some row.
	var marks []string
	for i := range a.rows {
		if !slices.Contains(marks, a.rows[i].Marker) {
			marks = append(marks, a.rows[i].Marker)
		}
	}
	// around runs the package a path is inside. For each marker, that is the
	// nearest folder above the path that has one, and a folder that has the
	// marker itself is in none above it. Of those a row serves, the nearest
	// runs: a folder of a Go module inside a JavaScript package is the
	// module's.
	around := func(what asked, here map[string]bool) bool {
		in, fits := map[string]string{}, map[string]int{}
		for _, marker := range marks {
			for dir := filepath.Dir(what.path); !here[marker] && what.path != a.folder; dir = filepath.Dir(dir) {
				if _, err := os.Lstat(filepath.Join(dir, marker)); err == nil {
					if found, _ := row(dir, marker, &what); found != nil {
						in[marker], fits[marker] = dir, found.fits(what)
					}
					break
				}
				if dir == a.folder || dir == filepath.Dir(dir) {
					break
				}
			}
		}
		nearest, best := "", 0
		for marker, dir := range in {
			if len(dir) > len(nearest) {
				nearest, best = dir, 0
			}
			if dir == nearest {
				best = max(best, fits[marker])
			}
		}
		// Of two runners of one package, a file is run by the one it is for.
		for marker, dir := range in {
			if dir == nearest && fits[marker] == best {
				serve(dir, marker, &what)
			}
		}
		return len(in) > 0
	}

	unserved := "no test runner serves it: that takes a " + strings.ReplaceAll(strings.Join(marks, " or a "), "package.json", "package.json with a test script") + ", in its folder or one above it"
	for _, given := range a.p.Paths {
		if !filepath.IsLocal(given) {
			return nil, &api.Error{Code: api.CodeBadRequest, Message: fmt.Sprintf("a path is %q; give paths inside the folder", given)}
		}
		at := filepath.Join(a.folder, given)
		info, err := os.Stat(at)
		if err != nil {
			return nil, &api.Error{Code: api.CodeNotFound, Message: filepath.ToSlash(given) + " is not there"}
		}
		if !info.IsDir() {
			if !around(asked{path: at, file: true}, nil) {
				a.gap(a.shown(at), unserved)
			}
			continue
		}

		listed, truncated, err := a.tests.files.Listed(ctx, at)
		if err != nil {
			return nil, err
		}
		if truncated {
			a.gap(a.shown(at), fmt.Sprintf("it holds more than one listing reads, and no package was looked for past its first %d paths", len(listed)))
		}
		// A folder that holds a marker is the package for it, and one that
		// no row serves for any marker it holds is named.
		here, marked, served := map[string]bool{}, map[string]bool{}, map[string]bool{}
		for _, rel := range listed {
			marker := path.Base(rel)
			if !slices.Contains(marks, marker) {
				continue
			}
			if dir := filepath.Join(at, filepath.FromSlash(path.Dir(rel))); dir != at {
				marked[dir] = true
				served[dir] = serve(dir, marker, nil) || served[dir]
			}
		}
		// The folder asked for is looked at itself, since git may ignore it.
		for _, marker := range marks {
			if _, err := os.Lstat(filepath.Join(at, marker)); err == nil {
				here[marker], marked[at] = true, true
				served[at] = serve(at, marker, nil) || served[at]
			}
		}
		ran := !served[at] && around(asked{path: at}, here)
		for dir := range marked {
			if served[dir] {
				ran = true
				continue
			}
			// A package that declares tests no row can run is not one
			// without tests.
			passed := ""
			for i := range a.rows {
				if _, err := os.Lstat(filepath.Join(dir, a.rows[i].Marker)); err == nil {
					passed = cmp.Or(passed, a.rows[i].passes(dir))
				}
			}
			if passed != "" {
				a.gap(a.shown(dir), passed)
				ran = true
				continue
			}
			a.result.Unserved = append(a.result.Unserved, a.shown(dir))
		}
		if !ran {
			a.gap(a.shown(at), unserved)
		}
	}

	// A script that no row reads is run as it is written, and one in a folder
	// above other packages is most often what runs theirs.
	var ran []*unit
	for _, u := range units {
		under := 0
		for _, other := range units {
			if strings.HasPrefix(other.dir, u.dir+string(filepath.Separator)) {
				under++
			}
		}
		if u.row.Reader != "" || under == 0 {
			ran = append(ran, u)
			continue
		}
		a.gap(a.shown(u.dir), fmt.Sprintf("its test script is not one a runner's row reads, and the %s under it ran instead", count(under, "package")))
	}
	order := func(u *unit) int {
		return slices.IndexFunc(a.rows, func(r Runner) bool { return r.Name == u.row.Name })
	}
	slices.SortStableFunc(ran, func(x, y *unit) int { return cmp.Or(cmp.Compare(x.dir, y.dir), cmp.Compare(order(x), order(y))) })
	return ran, nil
}

// done is a command that ended: its row for an answer, what its reader read
// of its results and why it could not, and all it printed.
type done struct {
	run    Run
	reads  bool
	got    report
	unread error
	output string
	// began is when it started, and tmp the folder made for it.
	began time.Time
	tmp   string
}

// wrote says whether the command wrote a file: one outside its own folder
// that was there before is another run's. A file system may keep the time of
// a file to the second.
func (d done) wrote(file string) bool {
	info, err := os.Stat(file)
	return err == nil && (strings.HasPrefix(file, d.tmp) || !info.ModTime().Before(d.began.Truncate(time.Second)))
}

func (d done) open(file string) (*os.File, error) {
	if !d.wrote(file) {
		return nil, os.ErrNotExist
	}
	return os.Open(file) //nolint:gosec // G304: a file the row names for its command to write.
}

// out is the path of what a row names for its command to write, which is
// relative to the folder the command runs in.
func (u *unit) out(named, tmp string) string {
	named = strings.ReplaceAll(named, "{tmp}", tmp)
	if filepath.IsAbs(named) {
		return named
	}
	return filepath.Join(u.dir, named)
}

// command runs a unit's command, with tmp for the files it writes, and reads
// its results.
func (a *asking) command(ctx context.Context, u *unit, w written, env []string, tmp string) (done, error) {
	d := done{tmp: tmp, run: Run{Runner: u.row.Name, Folder: a.shown(u.dir), Command: w.command, Paths: w.paths, Wider: w.wider, Reader: u.row.Reader}}
	src := source{dir: u.dir, files: os.DirFS(u.dir), whole: a.p.Full}
	read := readers[u.row.Reader]
	d.reads = read != nil
	if a.told != nil {
		src.tell = a.told.began(d.run, u.row, func(suite string) string { return a.inFolder(u, suite) })
	}

	// A runner that prints its results is read while it runs, so that a run
	// the timeout ends has what was printed until then.
	var (
		printed io.Writer
		ended   = make(chan struct{})
	)
	from, to := io.Pipe()
	if d.reads && u.row.Report == "" {
		printed = to
		go func() {
			defer close(ended)
			d.got, d.unread = read(from, src)
			_, _ = io.Copy(io.Discard, from)
		}()
	} else {
		close(ended)
	}
	d.began = time.Now()
	exit, err := supervisor.Run(ctx, supervisor.Command{
		Path: "/bin/sh", Args: []string{"-c", strings.ReplaceAll(w.command, "{tmp}", quote(tmp))},
		Dir: u.dir, Env: env, Output: printed, Ledger: a.tests.trees,
	})
	_ = to.Close()
	<-ended
	if err != nil {
		return done{}, err
	}
	if exit.Killed && !errors.Is(context.Cause(ctx), errTimedOut) {
		return done{}, ctx.Err()
	}
	if d.reads && u.row.Report != "" {
		d.unread = errors.New("it wrote none")
		if report, err := d.open(u.out(u.row.Report, tmp)); err == nil {
			d.got, d.unread = read(report, src)
			_ = report.Close()
		}
	}
	d.run.Exit, d.run.Stopped, d.run.Elapsed = exit.Code, exit.Killed, int(time.Since(d.began).Milliseconds())
	// The folder made for the run has another name each time.
	d.output = strings.ReplaceAll(exit.Output, tmp, "{tmp}")
	for _, t := range d.got.tests {
		if t.file && w.named {
			// The name picked no test in the file.
			continue
		}
		switch t.outcome {
		case Passed:
			d.run.Counts.Passed++
		case Failed:
			d.run.Counts.Failed++
		case Skipped:
			d.run.Counts.Skipped++
		}
	}
	return d, nil
}

// execute runs one unit and adds what its reader read to the result.
func (a *asking) execute(ctx context.Context, u *unit, env []string, within time.Duration) error {
	tmp, err := os.MkdirTemp("", "nyte-test-")
	if err != nil {
		return err
	}
	defer func() { _ = os.RemoveAll(tmp) }()

	d, err := a.command(ctx, u, u.write(wants{run: a.p.Run, fresh: a.p.Fresh, cover: a.p.Cover}, a.shown), env, tmp)
	if err != nil {
		return err
	}
	run, got, unread := d.run, d.got, d.unread
	src := source{dir: u.dir, files: os.DirFS(u.dir), whole: a.p.Full}

	// What is not checked is named by the run's folder, and why begins with
	// the runner.
	explained := false
	switch {
	case run.Stopped:
		why := fmt.Sprintf("%s timed out after %d s", run.Runner, int(within.Seconds()))
		if len(got.running) > 0 {
			slices.Sort(got.running)
			why += " while " + got.running[0]
			if len(got.running) > 1 {
				why += " and " + count(len(got.running)-1, "test") + " more"
			}
			why += " ran"
		}
		a.gap(run.Folder, why)
		explained = d.reads && unread == nil
	case !d.reads:
		a.gap(run.Folder, fmt.Sprintf("no reader for what %s prints; it exited %d", run.Runner, run.Exit))
	case unread != nil:
		a.gap(run.Folder, fmt.Sprintf("the report of %s can't be read: %s; it exited %d", run.Runner, brief(unread.Error()), run.Exit))
	case run.Exit != 0 && len(got.tests) == 0 && len(got.failures) == 0:
		a.gap(run.Folder, fmt.Sprintf("%s exited %d, and its report has no test: none is where it was asked to run, or it failed before any ran", run.Runner, run.Exit))
	case run.Exit != 0 && len(got.failures) == 0:
		a.gap(run.Folder, fmt.Sprintf("%s exited %d, and its report names no failure", run.Runner, run.Exit))
	default:
		explained = true
	}
	if !explained {
		printed := lines(d.output)
		if kept := max(0, len(printed)-outputLines); !a.p.Full {
			run.Cut, printed = kept, printed[kept:]
		}
		run.Output = strings.Join(printed, "\n")
	}

	inFolder := func(file string) string { return a.inFolder(u, file) }
	suites := map[string]*Suite{}
	for _, t := range got.tests {
		if t.file && a.p.Run != "" {
			// The name picked no test in the file.
			continue
		}
		a.selected = a.selected || t.outcome != Skipped
		name := inFolder(t.suite)
		if suites[name] == nil {
			suites[name] = &Suite{Name: name, Cached: slices.Contains(got.cached, t.suite)}
		}
		for _, counts := range []*Counts{&suites[name].Counts, &a.result.Counts} {
			switch t.outcome {
			case Passed:
				counts.Passed++
			case Failed:
				counts.Failed++
			case Skipped:
				counts.Skipped++
			}
		}
		if slices.Contains(a.p.List, t.outcome) {
			a.result.Tests = append(a.result.Tests, Listed{Suite: name, Name: t.name, Outcome: t.outcome})
		}
	}
	for _, name := range slices.Sorted(maps.Keys(suites)) {
		if name != "" {
			run.Suites = append(run.Suites, *suites[name])
		}
	}
	for _, f := range got.failures {
		message, cut := bounded(f.message, a.p.Full)
		said, _ := bounded([]string{f.says}, false)
		if strings.HasPrefix(message, said) {
			said = ""
		}
		a.result.Failures = append(a.result.Failures, Failure{
			Path: cmp.Or(inFolder(f.file), run.Folder), Line: f.line, Column: f.column,
			Kind: f.kind, Name: f.name, Suite: inFolder(f.suite), Message: message, Error: said, Cut: cut + f.left,
		})
	}

	if a.p.Cover && !run.Stopped {
		for _, suite := range got.unmeasured {
			a.gap(cmp.Or(inFolder(suite), run.Folder), run.Runner+" wrote no coverage of its tests, which did not run to their end")
		}
		profile, err := d.open(u.out(u.row.Cover.Profile, tmp))
		if err != nil {
			a.gap(run.Folder, run.Runner+" wrote no coverage profile")
		} else {
			files, err := covers[u.row.Cover.Reader](profile, src)
			_ = profile.Close()
			if err != nil {
				a.gap(run.Folder, "the coverage profile of "+run.Runner+" can't be read: "+brief(err.Error()))
			}
			for _, m := range files {
				file := inFolder(m.file)
				row := Covered{Path: file, Covered: m.covered, Total: m.total, Unit: m.unit}
				var missed []Range
				for _, r := range m.missed {
					missed = append(missed, Range{Line: r[0], End: r[1]})
				}
				if a.p.Missed {
					row.Missed = missed
				}
				if file == a.p.Uncovered {
					a.measured, a.result.Uncovered = true, append(a.result.Uncovered, missed...)
				}
				a.result.Coverage = append(a.result.Coverage, row)
			}
		}
	}
	a.result.Runs = append(a.result.Runs, run)
	return nil
}

// bounded is a failure's message as an answer has it, and how many of its
// lines were left out.
func bounded(said []string, whole bool) (message string, cut int) {
	if whole {
		message = strings.Join(said, "\n")
		if len(message) > wholeBytes {
			clip := supervisor.Clip{Head: wholeBytes / 4, Tail: wholeBytes * 3 / 4}
			_, _ = clip.Write([]byte(message))
			message = clip.String()
		}
		return message, 0
	}
	said = slices.DeleteFunc(slices.Clone(said), func(line string) bool { return strings.TrimSpace(line) == "" })
	if len(said) > messageLines {
		said, cut = said[:messageLines], len(said)-messageLines
	}
	short := make([]string, len(said))
	for i, line := range said {
		short[i] = line
		if end := lineBytes; len(line) > end {
			for end > 0 && !utf8.RuneStart(line[end]) {
				end--
			}
			short[i] = fmt.Sprintf("%s… %d more bytes", line[:end], len(line)-end)
		}
	}
	return strings.Join(short, "\n"), cut
}

// brief is the first line of what went wrong, cut short.
func brief(said string) string {
	said, _, _ = strings.Cut(strings.TrimSpace(said), "\n")
	if end := 160; len(said) > end {
		for end > 0 && !utf8.RuneStart(said[end]) {
			end--
		}
		said = said[:end] + "…"
	}
	return said
}
