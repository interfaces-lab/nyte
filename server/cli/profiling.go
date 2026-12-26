package cli

import (
	"context"
	"encoding/json/v2"
	"errors"
	"fmt"
	"math"
	"os"
	"os/signal"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"github.com/spf13/cobra"

	"github.com/interfaces-lab/nyte/server/api"
)

const profileHelp = `The Nyte server runs tests or benchmarks of one package under their runner's
profiler, keeps the profile, and answers from it: test captures one and
prints its top; top, peek and lines answer from a saved one by its ID, and
run nothing. A benchmark is the target to choose: it runs one piece of code
for long enough to measure.

Runners: go test captures cpu, heap, block and mutex profiles; node --test
and bun test capture cpu. A vitest package answers unavailable, since vitest
runs code as vite rewrites it. Folders and paths are as in nyte test.

A row is a function: <PATH>:<LINE> where it begins, its name, flat, what was
measured in its own code, and cum, that and everything it called, each with
its share of the total. What the profiler attributes is printed as it is:
inlined functions and the frames of a runtime are rows.

The last line names the capture: its kind, its ID, the command it is of and
the commit the folder was at. It says how much was measured from how many
samples, and for a capture what ran. A profile of fewer than 50 samples
prints no rows and is partial, since it can't say where time went. No
sample is the same twice, so two captures of the same code differ.

The server keeps 20 profiles, 64 MiB of them, for 7 days. A capture past
that removes the oldest, and its last line names them.

Exit codes: 0 complete, 3 the run that was profiled had a test that failed,
4 partial, 5 unavailable, 2 a command that can't run as given (mistyped,
several packages at a path, no server running), 1 any other failure, such
as a profile or a function that is not there.`

// profileCapture says which capture a profile is.
type profileCapture struct {
	ID        string `json:"id"`
	Kind      string `json:"kind"`
	Runner    string `json:"runner"`
	Folder    string `json:"folder"`
	Paths     string `json:"paths"`
	Run       string `json:"run"`
	Bench     string `json:"bench"`
	Benchtime int    `json:"benchtime"`
	Tree      string `json:"tree"`
	File      string `json:"file"`
	Bytes     int64  `json:"bytes"`
	Ran       struct {
		Counts     testCounts `json:"counts"`
		Benchmarks []struct {
			Name string `json:"name"`
			Runs int64  `json:"runs"`
			Each string `json:"each"`
		} `json:"benchmarks"`
		Failed int `json:"failed"`
	} `json:"ran"`
}

type profileEdge struct {
	Name  string `json:"name"`
	Path  string `json:"path"`
	Line  int    `json:"line"`
	Value int64  `json:"value"`
}

// profileResult is what any profile method answers.
type profileResult struct {
	Functions []struct {
		Name    string        `json:"name"`
		Path    string        `json:"path"`
		Line    int           `json:"line"`
		Flat    int64         `json:"flat"`
		Cum     int64         `json:"cum"`
		Inlined bool          `json:"inlined"`
		Callers []profileEdge `json:"callers"`
		Callees []profileEdge `json:"callees"`
		Lines   []struct {
			Line int    `json:"line"`
			Flat int64  `json:"flat"`
			Cum  int64  `json:"cum"`
			Text string `json:"text"`
		} `json:"lines"`
	} `json:"functions"`
	Of      int `json:"of"`
	Measure struct {
		Type     string `json:"type"`
		Unit     string `json:"unit"`
		Total    int64  `json:"total"`
		Sampled  bool   `json:"sampled"`
		Samples  int64  `json:"samples"`
		Duration int64  `json:"duration_ns"`
	} `json:"measure"`
	Profile  *profileCapture  `json:"profile"`
	Profiles []profileCapture `json:"profiles"`
	Bytes    int64            `json:"bytes"`
	Evicted  []string         `json:"evicted"`
	Output   string           `json:"output"`
	Removed  []string         `json:"removed"`
	Answer   codeAnswer       `json:"answer"`
}

// profileAsked is what a profile command asks the server and how it prints
// the answer.
type profileAsked struct {
	method string
	params map[string]any
	// within is how long the server may take to answer.
	within time.Duration
	// byCum says the rows are sorted by cum, and limit how many are printed.
	byCum bool
	limit int
	// of is the path or the profile the command is about, as it was given.
	of string
}

func profileCommand(e *env) *cobra.Command {
	var (
		run, bench, kind   string
		timeout, benchtime time.Duration
	)
	test := e.profileAction("test [<PATH>]", "Profile a package's tests or benchmarks and print the top",
		"<PATH> is a folder or a file of the one package to profile; the working\ndirectory when absent. A folder with no test of its own stands for the one\nfolder under it that has some, and several are listed. --bench runs the\nbenchmarks whose name matches and no test, unless --run names some, and\n--benchtime runs each for longer when a second gives too few samples. The\nlast line says what ran, how much was sampled and the profile's ID, which\ntop, peek and lines take.",
		"  Profile one benchmark, then see its allocations:\n    nyte profile test server/api --bench Decode\n    nyte profile test server/api --bench Decode --kind heap",
		func(cmd *cobra.Command, args []string) error {
			if len(args) > 1 {
				return usageFor(cmd, cmd.CommandPath()+" takes one path: a profile is captured of one package")
			}
			if timeout < time.Second {
				return usageFor(cmd, "--timeout is "+timeout.String()+"; give at least 1s")
			}
			if benchtime != 0 && (benchtime < time.Second || bench == "") {
				return usageFor(cmd, "--benchtime is how long each benchmark of --bench runs for, at least 1s")
			}
			return nil
		},
		func(cmd *cobra.Command, s codeScope, args []string) (profileAsked, error) {
			given := "."
			if len(args) == 1 {
				given = args[0]
			}
			inside, err := s.inside(given)
			if failed, ok := errors.AsType[*failure](err); ok {
				return profileAsked{}, usageFor(cmd, failed.headline)
			}
			if _, statErr := os.Stat(given); err == nil && statErr != nil {
				return profileAsked{}, usageFor(cmd, printable(given)+" is not there")
			}
			params := map[string]any{"path": inside, "timeout": int(math.Ceil(timeout.Seconds()))}
			if benchtime > 0 {
				params["benchtime"] = int(math.Ceil(benchtime.Seconds()))
			}
			for name, value := range map[string]string{"run": run, "bench": bench, "kind": kind} {
				if value != "" {
					params[name] = value
				}
			}
			return profileAsked{method: "profile.capture", params: params, within: timeout + answerAfter, of: given}, err
		})
	test.Flags().StringVar(&run, "run", "", "run the tests whose name matches `<PATTERN>`, as the runner takes it")
	test.Flags().StringVar(&bench, "bench", "", "run the benchmarks whose name matches `<PATTERN>`, and no tests")
	test.Flags().DurationVar(&benchtime, "benchtime", 0, "run each benchmark for `<DURATION>`, for more samples (default the runner's, 1s for go test)")
	test.Flags().StringVar(&kind, "kind", "", "capture a `<KIND>` of profile: cpu, heap, block or mutex (default cpu)")
	test.Flags().DurationVar(&timeout, "timeout", testsWithin, "end the run after `<DURATION>`")

	saved := func(method string) func(*cobra.Command, codeScope, []string) (profileAsked, error) {
		return func(_ *cobra.Command, _ codeScope, args []string) (profileAsked, error) {
			params := map[string]any{"id": args[0]}
			if len(args) > 1 {
				params["function"] = args[1]
			}
			return profileAsked{method: method, params: params, within: answerWithin, of: args[len(args)-1]}, nil
		}
	}
	takes := func(what ...string) cobra.PositionalArgs {
		return func(cmd *cobra.Command, args []string) error {
			if len(args) != len(what) {
				return usageFor(cmd, cmd.CommandPath()+" takes "+strings.Join(what, " and "))
			}
			return nil
		}
	}
	profile := group("profile", "Capture profiles of tests and say where time or memory went",
		test,
		e.profileAction("top <ID>", "List the functions of a saved profile that cost most",
			"Each row is a function: where it begins, its name, flat and cum with their\nshares. The first 10 by flat are printed, or by cum with --cum, which finds\nthe function of yours that the time is under.",
			"  See what a profile's time is under:\n    nyte profile top 3f9a2c1e --cum",
			takes("the ID of a saved profile"), saved("profile.top")),
		e.profileAction("peek <ID> <FUNCTION>", "Print who called a function and what it called",
			"<FUNCTION> is a name as rows print it, or a regular expression that names\nmatch in part. Each function that matches is a row, then a row for each\ncaller and each callee with what was measured through it and its share of\nthe function's cum.",
			"  See who calls an allocator and what it calls:\n    nyte profile peek 3f9a2c1e mallocgc",
			takes("the ID of a saved profile", "a function"), saved("profile.peek")),
		e.profileAction("lines <ID> <FUNCTION>", "Print the lines of a function that cost something",
			"<FUNCTION> is a name as rows print it, or a regular expression that names\nmatch in part. Each function that matches is a row, then a row for each of\nits lines something was measured on: the line, flat and cum, and its text\nas the file has it now.",
			"  See which line of a function is slow:\n    nyte profile lines 3f9a2c1e 'Decode$'",
			takes("the ID of a saved profile", "a function"), saved("profile.lines")),
		e.profileAction("saved", "List the profiles the server keeps",
			"Each row is a profile: its ID, its kind, the command it is of, the commit\nits folder was at, and its size.",
			"  See which profiles there are:\n    nyte profile saved",
			noArgs,
			func(*cobra.Command, codeScope, []string) (profileAsked, error) {
				return profileAsked{method: "profile.saved", params: map[string]any{}, within: answerWithin}, nil
			}),
		e.profileRemove(),
	)
	profile.Long = profileHelp
	return profile
}

func (e *env) profileRemove() *cobra.Command {
	var all bool
	cmd := &cobra.Command{
		Use:     "remove [<ID>...]",
		Short:   "Remove saved profiles",
		Long:    "Removes the profiles named, or every one with --all.",
		Example: "  Remove every saved profile:\n    nyte profile remove --all",
		Args: func(cmd *cobra.Command, args []string) error {
			if (len(args) == 0) != all {
				return usageFor(cmd, cmd.CommandPath()+" takes the IDs of saved profiles, or --all and none")
			}
			return nil
		},
		RunE: func(_ *cobra.Command, args []string) error {
			p, err := e.paths()
			if err != nil {
				return err
			}
			raw, err := call(context.Background(), p, "profile.remove", map[string]any{"ids": args, "all": all}, answerWithin, nil)
			if err != nil {
				return err
			}
			var result profileResult
			if err := json.Unmarshal(raw, &result); err != nil {
				return fmt.Errorf("read the result of profile.remove: %w", err)
			}
			if e.json {
				return e.printJSON(raw)
			}
			if len(result.Removed) == 0 {
				e.note("No profile was removed: none of those is saved.")
				return nil
			}
			e.done("Removed " + counted(len(result.Removed), "profile") + ": " + strings.Join(result.Removed, " "))
			return nil
		},
	}
	cmd.Flags().BoolVar(&all, "all", false, "remove every saved profile")
	cmd.Flags().BoolVar(&e.json, "json", false, "print the server's result as JSON")
	return cmd
}

// profileAction is a command that asks the server one thing about a profile
// and prints its rows, then the line that says which capture they are of.
func (e *env) profileAction(use, short, long, example string, takes cobra.PositionalArgs, ask func(*cobra.Command, codeScope, []string) (profileAsked, error)) *cobra.Command {
	var (
		folder, sample string
		cum, all       bool
	)
	name, _, _ := strings.Cut(use, " ")
	cmd := &cobra.Command{
		Use:     use,
		Short:   short,
		Long:    long,
		Example: example,
		Args:    takes,
		RunE: func(cmd *cobra.Command, args []string) error {
			s, err := newCodeScope(folder)
			if failed, ok := errors.AsType[*failure](err); ok {
				return usageFor(cmd, failed.headline)
			}
			if err != nil {
				return err
			}
			q, err := ask(cmd, s, args)
			if err != nil {
				return err
			}
			// The server cuts the functions of a top at 10, and the command
			// the rows of the other answers at 100.
			q.params["folder"], q.byCum, q.limit = s.folder, cum, rowLimit
			if all {
				q.limit = math.MaxInt
			}
			if all && (q.method == "profile.capture" || q.method == "profile.top") {
				q.params["all"] = true
			}
			if cum {
				q.params["cum"] = true
			}
			if sample != "" {
				q.params["sample"] = sample
			}

			p, err := e.paths()
			if err != nil {
				return err
			}
			ctx, release := signal.NotifyContext(context.Background(), os.Interrupt)
			defer release()
			raw, err := call(ctx, p, q.method, q.params, q.within, nil)
			switch {
			case ctx.Err() != nil && q.method == "profile.capture":
				return stopped("Stopped the run. No profile was saved.")
			case ctx.Err() != nil:
				return stopped("Stopped waiting.")
			}
			if err != nil {
				return q.refused(cmd, s, err)
			}
			var result profileResult
			if err := json.Unmarshal(raw, &result); err != nil {
				return fmt.Errorf("read the result of %s: %w", q.method, err)
			}
			if e.json {
				err = e.printJSON(raw)
			} else {
				_, err = fmt.Fprint(e.stdout, result.text(s, q))
			}
			switch {
			case err != nil:
				return err
			case result.Answer.State == "unavailable":
				return unfinished(exitUnavailable)
			// A capture of a run with a test that failed ends as nyte test
			// does, however much the profile says.
			case q.method == "profile.capture" && result.Profile.Ran.Failed > 0:
				return unfinished(exitFound)
			case result.Answer.State != "complete":
				return unfinished(exitPartial)
			}
			return nil
		},
	}
	cmd.Flags().StringVar(&folder, "folder", "", "the folder paths are from (default the nearest with .git)")
	cmd.Flags().BoolVar(&e.json, "json", false, "print the server's result as JSON")
	if name == "saved" {
		return cmd
	}
	cmd.Flags().StringVar(&sample, "sample", "", "print another of what the profile measures, by its `<NAME>`, such as alloc_objects")
	cmd.Flags().BoolVar(&all, "all", false, "print every row, however many, and those of a profile with few samples")
	if name == "test" || name == "top" {
		cmd.Flags().BoolVar(&cum, "cum", false, "sort by cum, not by flat")
	}
	return cmd
}

// refused writes what the server refused as a failure of the command: a path
// with several packages lists them, and a profile or a function that is not
// there says how to find one.
func (q profileAsked) refused(cmd *cobra.Command, s codeScope, err error) error {
	failed, ok := errors.AsType[*failure](err)
	if !ok || failed.refused == nil || strings.HasPrefix(failed.refused.Message, "unknown method") {
		return err
	}
	said, list, _ := strings.Cut(failed.refused.Message, "\n")
	switch {
	case failed.refused.Code == api.CodeBadRequest && list != "":
		var (
			listed  []row
			matches []string
		)
		for line := range strings.SplitSeq(list, "\n") {
			path, runner, _ := strings.Cut(line, " ")
			line = strings.TrimSpace(s.shown(path) + " " + runner)
			listed, matches = append(listed, row{value: printable(line)}), append(matches, line)
		}
		listed[0].label = "It has"
		return &failure{
			reason:   failed.reason,
			headline: "Can't profile " + printable(q.of) + ": a profile is captured of one package, and it has " + strconv.Itoa(len(matches)),
			rows:     listed,
			next:     []step{{label: "Name one of them", argv: []string{"nyte", "profile", "test", "<PATH>"}}},
			data:     map[string]any{"matches": matches},
		}
	case failed.refused.Code == api.CodeNotFound && q.method != "profile.capture" && q.params["function"] != nil && strings.HasPrefix(said, "no function"):
		return &failure{
			reason:   failed.reason,
			headline: "Can't find a function that " + printable(q.of) + " names in the profile",
			next:     []step{{label: "See the functions it has", argv: []string{"nyte", "profile", "top", fmt.Sprint(q.params["id"]), "--all"}}},
		}
	case failed.refused.Code == api.CodeNotFound && q.method != "profile.capture":
		return &failure{
			reason:   failed.reason,
			headline: "Can't find the profile " + printable(fmt.Sprint(q.params["id"])) + ": it was never captured, or was evicted or removed",
			next:     []step{{label: "See the profiles there are", argv: []string{"nyte", "profile", "saved"}}},
		}
	}
	return &failure{
		reason:   failed.reason,
		headline: failed.headline,
		rows:     []row{{"Server reported", printable(said)}},
		next:     []step{{label: "See what it takes", argv: append(strings.Fields(cmd.CommandPath()), "--help")}},
	}
}

// amount writes what a profile measured in the unit it is in, to three
// digits.
func amount(value int64, unit string) string {
	scaled := func(steps []string, by float64) string {
		v, at := float64(value), 0
		for at < len(steps)-1 && math.Abs(v) >= by {
			v, at = v/by, at+1
		}
		if at == 0 || math.Abs(v) >= 1000 {
			return strconv.FormatFloat(v, 'f', 0, 64) + steps[at]
		}
		return strconv.FormatFloat(v, 'g', 3, 64) + steps[at]
	}
	switch unit {
	case "nanoseconds", "bytes":
		if value == 0 {
			return "0"
		}
	}
	switch unit {
	case "nanoseconds":
		return scaled([]string{"ns", "us", "ms", "s"}, 1000)
	case "bytes":
		return scaled([]string{"B", "KiB", "MiB", "GiB"}, 1024)
	}
	return strconv.FormatInt(value, 10)
}

// text is an answer as a command prints it: its rows, then the one line that
// says which capture they are of and how much it measured.
func (r profileResult) text(s codeScope, q profileAsked) string {
	gaps := func(lead string) string {
		var out strings.Builder
		for i, gap := range r.Answer.Unchecked {
			if i > 0 {
				lead = "; "
			}
			out.WriteString(lead + s.shown(printable(gap.What)) + " (" + printable(gap.Why) + ")")
		}
		return out.String()
	}
	if r.Answer.State == "unavailable" {
		printed := ""
		if r.Output != "" {
			printed = "the run printed:\n  " + strings.ReplaceAll(printable(strings.ReplaceAll(r.Output, "\t", "    ")), `\x0a`, "\n  ") + "\n"
		}
		why := make([]string, len(r.Answer.Unchecked))
		for i, gap := range r.Answer.Unchecked {
			why[i] = s.shown(printable(gap.What)) + ": " + printable(gap.Why)
		}
		return printed + "unavailable: " + strings.Join(why, "; ") + "\n"
	}

	// A path the profile names is printed from the working directory when it
	// is a file of the folder, and as it is otherwise: a runtime's own files
	// have names that are not paths.
	place := func(path string, line int) string {
		if _, err := os.Lstat(filepath.Join(s.folder, filepath.FromSlash(path))); path == "" || err != nil && !filepath.IsAbs(path) {
			return printable(path)
		}
		if line == 0 {
			return s.shown(path)
		}
		return s.shown(path) + ":" + strconv.Itoa(line)
	}
	named := func(path string, line int, name string) string {
		return strings.TrimSpace(place(path, line) + " " + printable(name))
	}
	share := func(value, of int64) string {
		if of == 0 {
			return "0%"
		}
		return strings.TrimSuffix(strconv.FormatFloat(float64(value)*100/float64(of), 'f', 1, 64), ".0") + "%"
	}
	unit, total := r.Measure.Unit, r.Measure.Total

	var rows []string
	for _, f := range r.Functions {
		name := f.Name
		if f.Inlined {
			name += " (inline)"
		}
		rows = append(rows, fmt.Sprintf("%s flat %s %s, cum %s %s", named(f.Path, f.Line, name), amount(f.Flat, unit), share(f.Flat, total), amount(f.Cum, unit), share(f.Cum, total)))
		for _, caller := range f.Callers {
			rows = append(rows, fmt.Sprintf("  called by %s %s %s", named(caller.Path, caller.Line, caller.Name), amount(caller.Value, unit), share(caller.Value, f.Cum)))
		}
		for _, callee := range f.Callees {
			rows = append(rows, fmt.Sprintf("  calls %s %s %s", named(callee.Path, callee.Line, callee.Name), amount(callee.Value, unit), share(callee.Value, f.Cum)))
		}
		for _, line := range f.Lines {
			rows = append(rows, fmt.Sprintf("  %d flat %s, cum %s: %s", line.Line, amount(line.Flat, unit), amount(line.Cum, unit), printable(strings.ReplaceAll(line.Text, "\t", " "))))
		}
	}
	// what names a capture: its kind, its ID, what it ran and on which tree.
	what := func(c profileCapture) string {
		of := c.Kind + " profile " + c.ID + " of " + strings.TrimSpace(c.Runner+" "+printable(c.Paths))
		if c.Run != "" {
			of += " --run " + printable(c.Run)
		}
		if c.Bench != "" {
			of += " --bench " + printable(c.Bench)
		}
		if c.Benchtime > 0 {
			of += " --benchtime " + strconv.Itoa(c.Benchtime) + "s"
		}
		of += " in " + s.shown(c.Folder)
		if c.Tree != "" {
			of += " at " + c.Tree
		}
		return of
	}
	for _, c := range r.Profiles {
		row := what(c) + ", " + amount(c.Bytes, "bytes")
		if c.Ran.Failed > 0 {
			row += ", its run failed"
		}
		rows = append(rows, row)
	}

	var out strings.Builder
	for _, row := range rows[:min(len(rows), q.limit)] {
		out.WriteString(row + "\n")
	}
	out.WriteString(r.Answer.State + ": ")
	switch c := r.Profile; {
	case c == nil && len(r.Profiles) == 0:
		out.WriteString("no profiles are saved")
	case c == nil:
		out.WriteString(counted(len(r.Profiles), "profile") + ", " + amount(r.Bytes, "bytes"))
	default:
		out.WriteString(what(*c) + ": " + amount(total, unit) + " of " + r.Measure.Type)
		if r.Measure.Sampled {
			out.WriteString(" in " + counted(int(r.Measure.Samples), "sample"))
		}
		if r.Measure.Duration > 0 {
			out.WriteString(" over " + amount(r.Measure.Duration, "nanoseconds"))
		}
		if q.method == "profile.capture" {
			var ran []string
			for _, b := range c.Ran.Benchmarks {
				ran = append(ran, fmt.Sprintf("%s %d times at %s", printable(b.Name), b.Runs, printable(b.Each)))
			}
			if tests := c.Ran.Counts.said(); tests != "" {
				ran = append(ran, "tests: "+tests)
			}
			if len(ran) == 0 {
				ran = []string{"no test or benchmark"}
			}
			out.WriteString("; ran " + strings.Join(ran, ", "))
		}
		if c.Ran.Failed > 0 {
			out.WriteString("; its run failed, and nyte test lists " + counted(c.Ran.Failed, "failure"))
		}
		switch sorted := map[bool]string{false: "flat", true: "cum"}[q.byCum]; {
		case q.method != "profile.capture" && q.method != "profile.top":
			out.WriteString("; " + counted(len(r.Functions), "function") + " that " + printable(q.of) + " names")
		case r.Of == 0:
		case len(r.Functions) == 0:
			out.WriteString("; none of its " + counted(r.Of, "function") + " printed, --all prints them")
		case len(r.Functions) < r.Of:
			fmt.Fprintf(&out, "; the first %d of %s by %s, --all prints every one", len(r.Functions), counted(r.Of, "function"), sorted)
		default:
			out.WriteString("; " + counted(r.Of, "function") + " by " + sorted)
		}
		if q.method == "profile.capture" && c.File != "" {
			out.WriteString("; saved as " + c.File)
		}
	}
	if len(r.Evicted) > 0 {
		out.WriteString("; evicted " + strings.Join(r.Evicted, " ") + ", past what the server keeps")
	}
	if len(rows) > q.limit {
		fmt.Fprintf(&out, "; printed the first %d of %d rows, --all prints every row", q.limit, len(rows))
	}
	out.WriteString(gaps("; not checked: ") + "\n")
	return out.String()
}
