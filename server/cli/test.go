package cli

import (
	"context"
	"encoding/json/v2"
	"errors"
	"fmt"
	"maps"
	"math"
	"os"
	"os/signal"
	"path"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/spf13/cobra"
)

const (
	// testsWithin is how long the tests may take when --timeout is not
	// given, and answerAfter how much longer the command waits for the
	// server, which ends the tests itself and answers with what finished.
	testsWithin = 10 * time.Minute
	answerAfter = 30 * time.Second

	testHelp = `The Nyte server runs each package's own test runner and reads its results. A
folder runs every package at or under it, and the package it is in for that
folder alone. A file runs its tests, or its package's where the runner can
run no less, which the last line says. With no path, the working directory
runs. Packages are found under --folder, else the nearest folder at or above
the working directory that holds .git, else the working directory. Paths you
give and paths printed are relative to the working directory.

Runners: go test for a folder with go.mod; vitest, bun test and node --test
for a package.json whose test script starts them. Any other test script runs
as it is written, and its results are not read: the answer is partial, with
its exit code and the end of its output. Commands get the environment a
chat's shell command gets. A folder's .nyte/code.json may declare runners of
its own and the packages that have no tests, which the last line names as
no tests in <PATH>. It is used once the folder is trusted.

A row is printed for each test that failed, <PATH>:<LINE> <NAME>: <MESSAGE>,
for each build error, <PATH>:<LINE>:<COLUMN> build: <MESSAGE>, and for each
suite that failed outside its tests. A message is cut at 12 lines, and says
how many more --full prints. Then one last line says how it went:
  complete: ...     every package ran and its results were read
  partial: ...      all but what the line names, with why
  unavailable: ...  nothing ran, with why
It counts the tests that failed, passed and were skipped, and names each
runner with what it ran. A run where nothing failed prints that line alone.
With --run, it is partial when no test the pattern matches ran, and with
--cover, when tests that ended early, as at a panic, left theirs unmeasured.
No duration is printed, so the same tests print the same bytes.

At most 100 rows are printed. The last line says when rows were left out, and
--all prints every row, then a line for each thing left out:
  not checked: <PATH> (<WHY>)
  no runner for <PATH>          a package that declares no tests
  no tests in <PATH>            one .nyte/code.json says has none
A package that declares tests no runner here takes is not checked, and the
answer partial.
--json prints the server's result as it is, with paths relative to the
folder.

Exit codes: 0 complete and nothing failed, 3 a test failed or did not build,
4 partial, 5 unavailable, 2 a command that can't run as given (mistyped, a
path that is not there, no server running), 1 any other failure.`
)

// testResult is what tests.run answers.
type testResult struct {
	Failures []struct {
		Path    string `json:"path"`
		Line    int    `json:"line"`
		Column  int    `json:"column"`
		Kind    string `json:"kind"`
		Name    string `json:"name"`
		Message string `json:"message"`
		Cut     int    `json:"cut"`
	} `json:"failures"`
	Tests []struct {
		Suite   string `json:"suite"`
		Name    string `json:"name"`
		Outcome string `json:"outcome"`
	} `json:"tests"`
	Counts testCounts `json:"counts"`
	Runs   []struct {
		Runner string `json:"runner"`
		Folder string `json:"folder"`
		Paths  string `json:"paths"`
		Wider  []struct {
			Path string `json:"path"`
			Ran  string `json:"ran"`
		} `json:"wider"`
		Exit   int        `json:"exit"`
		Counts testCounts `json:"counts"`
		Suites []struct {
			Name   string     `json:"name"`
			Counts testCounts `json:"counts"`
			Cached bool       `json:"cached"`
		} `json:"suites"`
		Output string `json:"output"`
		Cut    int    `json:"cut"`
	} `json:"runs"`
	Unserved []string `json:"unserved"`
	Untested []string `json:"untested"`
	Coverage []struct {
		Path    string `json:"path"`
		Covered int    `json:"covered"`
		Total   int    `json:"total"`
		Unit    string `json:"unit"`
	} `json:"coverage"`
	Uncovered []struct {
		Line int `json:"line"`
		End  int `json:"end"`
	} `json:"uncovered"`
	Answer codeAnswer `json:"answer"`
}

type testCounts struct {
	Passed  int `json:"passed"`
	Failed  int `json:"failed"`
	Skipped int `json:"skipped"`
}

// said writes the counts that are not zero, the failures first.
func (c testCounts) said(more ...string) string {
	var parts []string
	if c.Failed > 0 {
		parts = append(parts, strconv.Itoa(c.Failed)+" failed")
	}
	parts = append(parts, more...)
	if c.Passed > 0 {
		parts = append(parts, strconv.Itoa(c.Passed)+" passed")
	}
	if c.Skipped > 0 {
		parts = append(parts, strconv.Itoa(c.Skipped)+" skipped")
	}
	return strings.Join(parts, ", ")
}

// testAsked is what the options ask the command to print.
type testAsked struct {
	// uncovered is the file whose lines no test ran are listed, as the
	// server names it.
	uncovered string
	list      []string
	limit     int
}

func testCommand(e *env) *cobra.Command {
	var (
		folder, run, uncovered string
		cover, fresh, full     bool
		all                    bool
		list                   []string
		timeout                time.Duration
	)
	cmd := &cobra.Command{
		Use:   "test [<PATH>...]",
		Short: "Run tests and print the ones that failed",
		Long:  testHelp,
		Example: `  Run the tests of the working directory:
    nyte test

  Run one package, then one test of it:
    nyte test server/cli
    nyte test server/cli --run TestHelp

  See which lines of a file no test ran:
    nyte test --uncovered server/cli/test.go`,
		Args: cobra.ArbitraryArgs,
		RunE: func(cmd *cobra.Command, args []string) error {
			// What a code command refuses points at nyte code --help.
			here := func(err error) error {
				if failed, ok := errors.AsType[*failure](err); ok && failed.reason == "usage" {
					return usageFor(cmd, failed.headline)
				}
				return err
			}
			s, err := newCodeScope(folder)
			if err != nil {
				return here(err)
			}
			params := map[string]any{"folder": s.folder, "timeout": int(math.Ceil(timeout.Seconds()))}
			asked := testAsked{list: list, limit: rowLimit}
			if all {
				asked.limit = math.MaxInt
			}
			for _, what := range list {
				if !slices.Contains([]string{"passed", "skipped", "suites", "files"}, what) {
					return usageFor(cmd, "--list is "+printable(what)+"; it takes passed, skipped, suites or files")
				}
			}
			if timeout < time.Second {
				return usageFor(cmd, "--timeout is "+timeout.String()+"; give at least 1s")
			}
			there := func(given string) (string, error) {
				inside, err := s.inside(given)
				if err != nil {
					return "", here(err)
				}
				if _, err := os.Stat(given); err != nil {
					return "", usageFor(cmd, printable(given)+" is not there")
				}
				return inside, nil
			}
			paths := make([]string, len(args))
			for i, given := range args {
				if paths[i], err = there(given); err != nil {
					return err
				}
			}
			if uncovered != "" {
				if asked.uncovered, err = there(uncovered); err != nil {
					return err
				}
				params["uncovered"] = asked.uncovered
			}
			if len(paths) == 0 && uncovered == "" {
				cwd, err := s.inside(".")
				if err != nil {
					return here(err)
				}
				paths = []string{cwd}
			}
			for name, value := range map[string]bool{"cover": cover, "fresh": fresh, "full": full} {
				if value {
					params[name] = true
				}
			}
			if len(paths) > 0 {
				params["paths"] = paths
			}
			if run != "" {
				params["run"] = run
			}
			if outcomes := slices.DeleteFunc(slices.Clone(list), func(what string) bool { return what != "passed" && what != "skipped" }); len(outcomes) > 0 {
				params["list"] = outcomes
			}

			p, err := e.paths()
			if err != nil {
				return err
			}
			ctx, release := signal.NotifyContext(context.Background(), os.Interrupt)
			defer release()
			raw, err := call(ctx, p, "tests.run", params, timeout+answerAfter, nil)
			if ctx.Err() != nil {
				return stopped("Stopped the tests.")
			}
			if err != nil {
				return err
			}
			var result testResult
			if err := json.Unmarshal(raw, &result); err != nil {
				return fmt.Errorf("read the result of tests.run: %w", err)
			}
			if e.json {
				err = e.printJSON(raw)
			} else {
				_, err = fmt.Fprint(e.stdout, result.text(s, asked))
			}
			switch {
			case err != nil:
				return err
			case result.Answer.State == "unavailable":
				return unfinished(exitUnavailable)
			// A test that failed ends the command as an error nyte code check
			// found does, however much ran.
			case len(result.Failures) > 0:
				return unfinished(exitFound)
			case result.Answer.State != "complete":
				return unfinished(exitPartial)
			}
			return nil
		},
	}
	cmd.Flags().StringVar(&folder, "folder", "", "the folder packages are found under (default the nearest with .git)")
	cmd.Flags().StringVar(&run, "run", "", "run the tests whose name matches `<PATTERN>`, as the runner takes it")
	cmd.Flags().BoolVar(&cover, "cover", false, "measure coverage and print it for each folder")
	cmd.Flags().StringVar(&uncovered, "uncovered", "", "print the lines of `<FILE>` no test ran; runs its folder's tests when no path is given")
	cmd.Flags().BoolVar(&fresh, "fresh", false, "take no result from a runner's cache, as go test keeps one")
	cmd.Flags().BoolVar(&full, "full", false, "print all a runner wrote about each failure")
	cmd.Flags().StringSliceVar(&list, "list", nil, "also print `<WHAT>`: passed or skipped tests, suites with their counts, or files with their coverage")
	cmd.Flags().DurationVar(&timeout, "timeout", testsWithin, "end the tests after `<DURATION>` and answer partial with what finished")
	cmd.Flags().BoolVar(&all, "all", false, "print every row, and name everything not checked and each package with no runner")
	cmd.Flags().BoolVar(&e.json, "json", false, "print the server's result as JSON")
	return cmd
}

// text is a result as the command prints it: its rows, up to the limit, then
// the one line that says how it went.
func (r testResult) text(s codeScope, asked testAsked) string {
	if r.Answer.State == "unavailable" {
		why := make([]string, len(r.Answer.Unchecked))
		for i, gap := range r.Answer.Unchecked {
			why[i] = s.shown(printable(gap.What)) + ": " + printable(gap.Why)
		}
		return "unavailable: " + strings.Join(why, "; ") + "\n"
	}
	said := func(text string) string {
		return strings.ReplaceAll(printable(strings.ReplaceAll(text, "\t", "    ")), `\x0a`, "\n  ")
	}

	var rows []string
	kinds := map[string]int{}
	for _, f := range r.Failures {
		kinds[f.Kind]++
		row := s.shown(f.Path)
		if f.Line > 0 {
			row += ":" + strconv.Itoa(f.Line)
		}
		if f.Column > 0 {
			row += ":" + strconv.Itoa(f.Column)
		}
		switch f.Kind {
		case "build":
			row += " build"
		case "run":
			row += " suite failed"
		default:
			row += " " + printable(f.Name)
		}
		if f.Message != "" {
			row += ": " + said(f.Message)
		}
		if f.Cut > 0 {
			row += "\n  … " + counted(f.Cut, "more line") + " with --full"
		}
		rows = append(rows, row)
	}
	for _, run := range r.Runs {
		if run.Output == "" {
			continue
		}
		row := fmt.Sprintf("%s %s exited %d, and printed", s.shown(run.Folder), run.Runner, run.Exit)
		if run.Cut > 0 {
			row += " after " + counted(run.Cut, "line") + " that --full prints"
		}
		rows = append(rows, row+":\n  "+said(run.Output))
	}
	for _, t := range r.Tests {
		if slices.Contains(asked.list, t.Outcome) {
			rows = append(rows, strings.TrimSpace(t.Outcome+" "+s.shown(t.Suite))+" "+printable(t.Name))
		}
	}
	for _, run := range r.Runs {
		for _, suite := range run.Suites {
			if !slices.Contains(asked.list, "suites") {
				break
			}
			row := s.shown(suite.Name) + " " + suite.Counts.said()
			if suite.Cached {
				row += ", from " + run.Runner + "'s cache"
			}
			rows = append(rows, row)
		}
	}

	// Coverage is printed for each folder, or for each file when files are
	// listed, and for the one file whose missed lines were asked for.
	type share struct{ covered, total int }
	percent := func(c share) string {
		if c.total == 0 {
			return "no"
		}
		return strconv.FormatFloat(float64(c.covered)*100/float64(c.total), 'f', 1, 64) + "%"
	}
	var (
		measured = map[string]map[string]share{}
		total    = map[string]share{}
		file     string
	)
	for _, c := range r.Coverage {
		in := path.Dir(c.Path)
		switch {
		case asked.uncovered != "" && c.Path != asked.uncovered:
			continue
		case asked.uncovered != "":
			file = fmt.Sprintf("%s of the %d %s of %s ran", percent(share{c.Covered, c.Total}), c.Total, c.Unit, s.shown(c.Path))
			continue
		case slices.Contains(asked.list, "files"):
			in = c.Path
		}
		if measured[in] == nil {
			measured[in] = map[string]share{}
		}
		measured[in][c.Unit] = share{measured[in][c.Unit].covered + c.Covered, measured[in][c.Unit].total + c.Total}
		total[c.Unit] = share{total[c.Unit].covered + c.Covered, total[c.Unit].total + c.Total}
	}
	for _, in := range slices.Sorted(maps.Keys(measured)) {
		// The one folder measured is what the last line says.
		for _, unit := range slices.Sorted(maps.Keys(measured[in])) {
			if len(measured) == 1 && len(total) == 1 && !slices.Contains(asked.list, "files") {
				break
			}
			rows = append(rows, fmt.Sprintf("%s %s of %d %s", s.shown(in), percent(measured[in][unit]), measured[in][unit].total, unit))
		}
	}
	for _, missed := range r.Uncovered {
		row := s.shown(asked.uncovered) + ":" + strconv.Itoa(missed.Line)
		if missed.End > missed.Line {
			row += "-" + strconv.Itoa(missed.End)
		}
		rows = append(rows, row)
	}

	var out strings.Builder
	for _, row := range rows[:min(len(rows), asked.limit)] {
		out.WriteString(row + "\n")
	}

	var more []string
	if kinds["build"] > 0 {
		more = append(more, counted(kinds["build"], "build error"))
	}
	if kinds["run"] > 0 {
		more = append(more, counted(kinds["run"], "suite")+" failed outside a test")
	}
	if asked.limit == math.MaxInt {
		for _, path := range r.Unserved {
			out.WriteString("no runner for " + s.shown(path) + "\n")
		}
		for _, path := range r.Untested {
			out.WriteString("no tests in " + s.shown(path) + "\n")
		}
	}
	out.WriteString(r.Answer.left(asked.limit, s.shown))
	counts := r.Counts.said(more...)
	if counts == "" {
		counts = "no tests ran"
	}
	out.WriteString(r.Answer.State + ": " + counts)
	for i, run := range r.Runs {
		lead := ", "
		if i == 0 {
			lead = "; "
		}
		out.WriteString(lead + strings.TrimSpace(run.Runner+" "+printable(run.Paths)) + " in " + s.shown(run.Folder))
		var notes []string
		if own := run.Counts.said(); len(r.Runs) > 1 && own != "" {
			notes = append(notes, own)
		}
		for _, w := range run.Wider {
			notes = append(notes, w.Ran+" for "+s.shown(w.Path))
		}
		cached := 0
		for _, suite := range run.Suites {
			if suite.Cached {
				cached++
			}
		}
		switch {
		case cached == 0:
		case cached == len(run.Suites):
			notes = append(notes, "from its cache")
		default:
			notes = append(notes, fmt.Sprintf("%d of %s from its cache", cached, counted(len(run.Suites), "suite")))
		}
		if len(notes) > 0 {
			out.WriteString(" (" + strings.Join(notes, "; ") + ")")
		}
	}
	for _, unit := range slices.Sorted(maps.Keys(total)) {
		fmt.Fprintf(&out, "; %s of %d %s ran", percent(total[unit]), total[unit].total, unit)
	}
	if file != "" {
		out.WriteString("; " + file)
	}
	if len(r.Unserved) > 0 {
		out.WriteString("; no runner for " + s.shown(r.Unserved[0]))
		if len(r.Unserved) > 1 {
			out.WriteString(" and " + strconv.Itoa(len(r.Unserved)-1) + " more")
		}
	}
	if len(r.Untested) > 0 {
		out.WriteString("; no tests in " + s.shown(r.Untested[0]))
		if len(r.Untested) > 1 {
			out.WriteString(" and " + strconv.Itoa(len(r.Untested)-1) + " more")
		}
	}
	if len(rows) > asked.limit {
		fmt.Fprintf(&out, "; printed the first %d of %d rows, --all prints every row", asked.limit, len(rows))
	}
	for i, gap := range r.Answer.Unchecked {
		lead := "; "
		if i == 0 {
			lead = "; not checked: "
		}
		out.WriteString(lead + s.shown(printable(gap.What)) + " (" + printable(gap.Why) + ")")
	}
	out.WriteByte('\n')
	return out.String()
}
