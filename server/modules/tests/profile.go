package tests

import (
	"cmp"
	"context"
	"errors"
	"fmt"
	"os"
	"path"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"time"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/internal/abs"
	"github.com/interfaces-lab/nyte/server/modules/code"
)

const (
	// topRows is how many functions an answer lists unless all are asked
	// for, and listLimit how many packages a refusal lists.
	topRows   = 10
	listLimit = 50
	// fewSamples is how many samples a profile must have for an answer to
	// say where time or memory went. Half as many put a function that took
	// half of it anywhere between a third and two thirds.
	fewSamples = 50
)

// Measure is what the rows of an answer are amounts of.
type Measure struct {
	Type     string   `json:"type" jsonschema:"what was measured, as the profile names it, such as cpu, alloc_space or delay"`
	Unit     string   `json:"unit" jsonschema:"nanoseconds, bytes or count"`
	Total    int64    `json:"total" jsonschema:"all of it in the profile, which shares are shares of"`
	Sampled  bool     `json:"sampled,omitzero" jsonschema:"the profile was measured by sampling, so it is an estimate; absent for a profile that counts every event, as one of blocking does"`
	Samples  int64    `json:"samples,omitzero" jsonschema:"how many samples it was measured from"`
	Duration int64    `json:"duration_ns,omitzero" jsonschema:"how long the profile was captured for, where it says"`
	Types    []string `json:"types" jsonschema:"everything the profile measures, any of which sample selects"`
}

type Function struct {
	Name    string `json:"name" jsonschema:"the function, as the profile names it"`
	Path    string `json:"path,omitzero" jsonschema:"its file, relative to folder, with slashes; absolute when the file is outside it, and as the profile names it when that is not a path"`
	Line    int    `json:"line,omitzero" jsonschema:"the line it begins on, counted from 1, or the first line of it the profile names when it does not say"`
	Flat    int64  `json:"flat" jsonschema:"what was measured in the function's own code"`
	Cum     int64  `json:"cum" jsonschema:"that and what was measured in everything it called"`
	Inlined bool   `json:"inlined,omitzero" jsonschema:"every call of it in the profile was put in its caller by the compiler"`
}

type Edge struct {
	Name  string `json:"name"`
	Path  string `json:"path,omitzero"`
	Line  int    `json:"line,omitzero"`
	Value int64  `json:"value" jsonschema:"what was measured under the function through this caller, or in this callee and what it called"`
}

type Peek struct {
	Function
	Callers []Edge `json:"callers" jsonschema:"the functions that called it, the one most was measured through first"`
	Callees []Edge `json:"callees" jsonschema:"the functions it called, the one most was measured in first"`
}

type SourceLine struct {
	Line int    `json:"line"`
	Flat int64  `json:"flat"`
	Cum  int64  `json:"cum"`
	Text string `json:"text" jsonschema:"the line as the file has it now, without the space around it, cut at 400 bytes; empty when the file can't be read"`
}

type Source struct {
	Function
	Lines []SourceLine `json:"lines" jsonschema:"the lines of the function that something was measured on, in order"`
}

type (
	captureParams struct {
		api.Object
		Folder  abs.Path `json:"folder"`
		Path    string   `json:"path,omitzero" jsonschema:"a file or a folder relative to folder; the folder itself when absent"`
		Run     string   `json:"run,omitzero" jsonschema:"run the tests whose name matches, written as the runner takes it"`
		Bench   string   `json:"bench,omitzero" jsonschema:"run the benchmarks whose name matches, and no tests unless run names some"`
		Seconds int      `json:"benchtime,omitzero" jsonschema:"seconds each benchmark runs for; as long as the runner chooses when absent, which is 1 for go test"`
		Kind    string   `json:"kind,omitzero" jsonschema:"cpu, heap, block or mutex; the first kind the runner captures when absent, which is cpu"`
		Sample  string   `json:"sample,omitzero" jsonschema:"which of what the profile measures the rows are of; its default when absent"`
		Cum     bool     `json:"cum,omitzero" jsonschema:"sort by cum, not by flat"`
		All     bool     `json:"all,omitzero" jsonschema:"list every function, not the first 10, and list them for a profile of too few samples"`
		Timeout int      `json:"timeout,omitzero" jsonschema:"seconds the command may take; 600 when absent"`
	}
	topParams struct {
		api.Object
		Folder abs.Path `json:"folder"`
		ID     string   `json:"id"`
		Sample string   `json:"sample,omitzero"`
		Cum    bool     `json:"cum,omitzero"`
		All    bool     `json:"all,omitzero"`
	}
	functionParams struct {
		api.Object
		Folder   abs.Path `json:"folder"`
		ID       string   `json:"id"`
		Function string   `json:"function" jsonschema:"a function's name as rows give it, or a regular expression that names match in part"`
		Sample   string   `json:"sample,omitzero"`
	}
	savedParams struct {
		api.Object
		Folder abs.Path `json:"folder"`
	}
	removeParams struct {
		api.Object
		IDs []string `json:"ids,omitzero"`
		All bool     `json:"all,omitzero"`
	}
	topResult struct {
		api.Object
		Functions []Function  `json:"functions"`
		Of        int         `json:"of" jsonschema:"how many functions the profile has something measured in"`
		Measure   Measure     `json:"measure"`
		Profile   *Capture    `json:"profile,omitzero"`
		Evicted   []string    `json:"evicted,omitzero" jsonschema:"the profiles this capture put past what the server keeps, which were removed"`
		Output    string      `json:"output,omitzero" jsonschema:"the end of what the command printed, when it wrote no profile"`
		Answer    code.Answer `json:"answer"`
	}
	peekResult struct {
		api.Object
		Functions []Peek      `json:"functions"`
		Measure   Measure     `json:"measure"`
		Profile   Capture     `json:"profile"`
		Answer    code.Answer `json:"answer"`
	}
	linesResult struct {
		api.Object
		Functions []Source    `json:"functions"`
		Measure   Measure     `json:"measure"`
		Profile   Capture     `json:"profile"`
		Answer    code.Answer `json:"answer"`
	}
	savedResult struct {
		api.Object
		Profiles []Capture   `json:"profiles"`
		Bytes    int64       `json:"bytes"`
		Evicted  []string    `json:"evicted,omitzero"`
		Answer   code.Answer `json:"answer"`
	}
	removeResult struct {
		api.Object
		Removed []string `json:"removed"`
	}
)

func (t *Tests) profileMethods() []api.Method {
	const (
		saved = " The answer is read from the saved profile, and nothing runs. id names the capture, as profile.capture and profile.saved give it, and one that is not saved is not_found. profile says which capture the answer is of: its id, the command that made it, what ran, the commit its folder was at and whether a file git tracks had changes then. So the same call on the same saved profile gives the same answer."
		rows  = " A function is named as the profile names it. Its path is relative to folder, or absolute for a file outside it, as the files of a runtime are, and its line is where it begins. measure says what the amounts are of, in which unit, the total that shares are of, and how many samples the profile was measured from. sample selects another of what the profile measures, among measure.types, such as alloc_objects in a heap profile of go test, whose default is alloc_space. What a profiler attributes is left as it is: a function the compiler inlined is a row of its own, marked inlined, the frames of a runtime are rows, and time outside the profiled language, as in cgo, is where the profiler puts it."
		thin  = " A profile measured from fewer than 50 samples can't say where time or memory went: the answer is partial, unchecked says how many samples there are, and the rows are left out unless all is given."
	)
	return []api.Method{
		api.Define("profile.capture", "Run tests or benchmarks of one package under its runner's profiler, save the profile, and list the functions most was measured in, as profile.top does. path is a file or a folder relative to folder, and the runner is the row of tests.run that serves it. A row says how it captures a profile: the option for each kind, where the profile lands, and the format it is read in. go captures cpu, heap, block and mutex with go test's -cpuprofile, -memprofile, -blockprofile and -mutexprofile, read as pprof's profile.proto. node and bun capture cpu with --cpu-prof, read as a .cpuprofile. vitest runs each file as vite rewrites it, so its row captures none, and nor does a test script no row reads: the answer is then unavailable. So it is for a kind the runner does not capture."+
			" go test profiles one package at a time, so its row says which files make a folder one: the profile is of the folder asked for when it holds a test file, else of the one folder under it that does. Several is a bad_request that lists them, as is a path that several runners serve. run selects tests and bench benchmarks, by name as the runner takes them; with bench alone no test runs, which is the way to measure one piece of code for long enough. benchtime is how many seconds each benchmark runs for, where the runner can be told, as go test can, which runs one for a second otherwise. The command runs as tests.run runs one, with timeout, and is ended with everything it started when the call is canceled."+
			" profile.ran says what ran: how many tests passed, failed and were skipped, each benchmark with how many times its body ran and what one run cost, and the exit code. A run with a test that failed still writes a profile: the rows are answered, and ran.failed counts what tests.run would list. A command that wrote no profile makes the answer unavailable, with why, and output has the end of what it printed."+
			" The profile is kept under the server's home as its runner wrote it, in profile.file, so the tree of calls stays readable from it. A server keeps 20 profiles, 64 MiB of them, for 7 days: a capture that puts them past a bound removes the oldest first, and evicted names them. A profile larger than the bound is answered and not kept, which unchecked says."+rows+thin+
			" functions has the 10 functions most was measured in, by flat, without those nothing flat was measured in, or by cum when cum is given, and all of them when all is; of counts them. Two captures of the same code differ where sampling does, and in nothing else.",
			t.capture),
		api.Define("profile.top", "List the functions of a saved profile that most was measured in: flat, in the function's own code, and cum, with everything it called. functions has the first 10 by flat, without those nothing flat was measured in, or by cum when cum is given, and every one when all is; of counts those the profile has something measured in."+saved+rows+thin, t.top, api.Repeatable),
		api.Define("profile.peek", "Say who called a function of a saved profile and what it called, as pprof's peek does. function is a function's name as rows give it; when no function has that name it is a regular expression that names match in part, and when it is not one, text that names have in them. functions has each function that matches, the one with most cum first, with its callers and its callees: for each, what was measured under the function through that caller, or in that callee and what it called. No match is not_found."+saved+rows, t.peek, api.Repeatable),
		api.Define("profile.lines", "List the lines of a function of a saved profile with what was measured on each, as pprof's list does. function is matched as profile.peek matches it. functions has each function that matches, with the lines something was measured on: flat on the line itself, cum with what it called. text is the line as the file has it now: a file that changed since the capture has other lines than the profile measured, and unchecked then names it."+saved+rows, t.lines, api.Repeatable),
		api.Define("profile.saved", "List the profiles the server keeps, the oldest first, each as profile.capture answered it, with bytes the size of them all. A profile older than 7 days is removed first, and evicted names it.", t.saved),
		api.Define("profile.remove", "Remove saved profiles: those ids names, or every one with all. removed names the ones that were there.", t.remove),
	}
}

// measured says what the rows of an answer are of: the measure asked for by
// name, or the one the profile shows.
func (s sampled) measured(sample string) (of int, m Measure, err error) {
	of = s.shown
	for i, t := range s.types {
		m.Types = append(m.Types, t.name)
		if t.name == sample {
			of = i
		}
	}
	if sample != "" && s.types[of].name != sample {
		return 0, Measure{}, &api.Error{Code: api.CodeBadRequest, Message: fmt.Sprintf("the profile measures %s, and not %q", strings.Join(m.Types, ", "), sample)}
	}
	m.Type, m.Unit, m.Total, m.Duration = s.types[of].name, s.types[of].unit, s.total(of), s.duration
	m.Sampled, m.Samples = !s.every, s.samples
	return of, m, nil
}

// viewing is one answer from a profile: the folder paths are relative to,
// the capture, and what is not covered.
type viewing struct {
	folder  string
	capture Capture
	profile sampled
	gaps    []code.Unchecked
}

// view reads a saved profile for an answer about folder.
func (t *Tests) view(folder, id string) (*viewing, error) {
	c, s, err := t.load(id)
	if err != nil {
		return nil, err
	}
	return &viewing{folder: folder, capture: c, profile: s}, nil
}

// shown is a file as an answer names it: relative to the folder, absolute
// outside it, and as the profile has it when that is not a path.
func (v *viewing) shown(file string) string {
	return relative(v.folder, file)
}

func (v *viewing) function(f *costed) Function {
	return Function{Name: f.function, Path: v.shown(f.file), Line: cmp.Or(f.start, f.line), Flat: f.flat, Cum: f.cum, Inlined: f.inlined}
}

// answer ends an answer from the profile. One measured from too few samples
// is partial, whatever was asked of it.
func (v *viewing) answer(checked string) (code.Answer, Capture) {
	c := v.capture
	c.Folder = v.shown(c.Folder)
	if v.thin() {
		v.gaps = append(v.gaps, code.Unchecked{What: c.Folder, Why: fmt.Sprintf("the profile was measured from %s, and under %d can't say where it went: profile a benchmark, or one for longer with benchtime", count(int(v.profile.samples), "sample"), fewSamples)})
	}
	slices.SortFunc(v.gaps, code.Unchecked.Compare)
	a := code.Answer{State: code.Complete, Provider: c.Runner, Checked: checked, Unchecked: slices.CompactFunc(v.gaps, code.Unchecked.Same)}
	if len(a.Unchecked) > 0 {
		a.State = code.Partial
	}
	return a, c
}

// thin says the profile has too few samples to list rows from.
func (v *viewing) thin() bool { return !v.profile.every && v.profile.samples < fewSamples }

func (t *Tests) top(_ context.Context, _ api.Owner, p topParams) (topResult, error) {
	v, err := t.view(string(p.Folder), p.ID)
	if err != nil {
		return topResult{}, err
	}
	return v.top(p.Sample, p.Cum, p.All)
}

func (v *viewing) top(sample string, byCum, all bool) (topResult, error) {
	of, m, err := v.profile.measured(sample)
	if err != nil {
		return topResult{}, err
	}
	found := v.profile.functions(of)
	r := topResult{Functions: []Function{}, Of: len(found), Measure: m}
	for _, f := range found {
		r.Functions = append(r.Functions, v.function(f))
	}
	slices.SortFunc(r.Functions, func(a, b Function) int {
		first, then := cmp.Compare(b.Flat, a.Flat), cmp.Compare(b.Cum, a.Cum)
		if byCum {
			first, then = then, first
		}
		return cmp.Or(first, then, cmp.Compare(a.Name, b.Name), cmp.Compare(a.Path, b.Path), cmp.Compare(a.Line, b.Line))
	})
	// A function with nothing flat is not where anything went: sorted by
	// flat, the rows end before it.
	switch {
	case all:
	case v.thin():
		r.Functions = []Function{}
	default:
		r.Functions = r.Functions[:min(topRows, len(r.Functions))]
		if !byCum {
			r.Functions = slices.DeleteFunc(r.Functions, func(f Function) bool { return f.Flat == 0 })
		}
	}
	answer, capture := v.answer(count(r.Of, "function"))
	r.Answer, r.Profile = answer, &capture
	return r, nil
}

// matching finds the functions a name or a pattern names, the one with most
// cum first.
func (v *viewing) matching(of int, function string) ([]*costed, error) {
	found := v.profile.functions(of)
	var matched []*costed
	for _, f := range found {
		if f.function == function {
			matched = append(matched, f)
		}
	}
	if pattern, err := regexp.Compile(function); len(matched) == 0 {
		for _, f := range found {
			if err == nil && pattern.MatchString(f.function) || err != nil && strings.Contains(f.function, function) {
				matched = append(matched, f)
			}
		}
	}
	if len(matched) == 0 {
		return nil, &api.Error{Code: api.CodeNotFound, Message: fmt.Sprintf("no function of the profile is named %q or matches it; profile.top lists them", function)}
	}
	slices.SortFunc(matched, func(a, b *costed) int {
		return cmp.Or(cmp.Compare(b.cum, a.cum), cmp.Compare(a.function, b.function), cmp.Compare(a.file, b.file), cmp.Compare(a.start, b.start))
	})
	return matched, nil
}

func (t *Tests) peek(_ context.Context, _ api.Owner, p functionParams) (peekResult, error) {
	v, err := t.view(string(p.Folder), p.ID)
	if err != nil {
		return peekResult{}, err
	}
	of, m, err := v.profile.measured(p.Sample)
	if err != nil {
		return peekResult{}, err
	}
	matched, err := v.matching(of, p.Function)
	if err != nil {
		return peekResult{}, err
	}
	r := peekResult{Measure: m}
	for _, f := range matched {
		callers, callees := v.profile.around(of, f.named)
		edges := func(of map[named]*costed) []Edge {
			listed := []Edge{}
			for _, e := range of {
				listed = append(listed, Edge{Name: e.function, Path: v.shown(e.file), Line: cmp.Or(e.start, e.line), Value: e.cum})
			}
			slices.SortFunc(listed, func(a, b Edge) int {
				return cmp.Or(cmp.Compare(b.Value, a.Value), cmp.Compare(a.Name, b.Name), cmp.Compare(a.Path, b.Path), cmp.Compare(a.Line, b.Line))
			})
			return listed
		}
		r.Functions = append(r.Functions, Peek{Function: v.function(f), Callers: edges(callers), Callees: edges(callees)})
	}
	r.Answer, r.Profile = v.answer(count(len(matched), "function"))
	return r, nil
}

func (t *Tests) lines(_ context.Context, _ api.Owner, p functionParams) (linesResult, error) {
	v, err := t.view(string(p.Folder), p.ID)
	if err != nil {
		return linesResult{}, err
	}
	of, m, err := v.profile.measured(p.Sample)
	if err != nil {
		return linesResult{}, err
	}
	matched, err := v.matching(of, p.Function)
	if err != nil {
		return linesResult{}, err
	}
	r := linesResult{Measure: m}
	texts := map[string][]string{}
	for _, f := range matched {
		// The profile measured the file as it was when it was captured.
		if _, read := texts[f.file]; !read {
			texts[f.file] = nil
			if text, err := os.ReadFile(f.file); err == nil {
				texts[f.file] = strings.Split(string(text), "\n")
				if info, err := os.Stat(f.file); err == nil && info.ModTime().After(v.capture.At) {
					v.gaps = append(v.gaps, code.Unchecked{What: v.shown(f.file), Why: "it changed after the profile was captured, so its lines may not be the ones measured"})
				}
			}
		}
		source := Source{Function: v.function(f), Lines: []SourceLine{}}
		for _, at := range v.profile.lines(of, f.named) {
			line := SourceLine{Line: at.line, Flat: at.flat, Cum: at.cum}
			if at.line >= 1 && at.line <= len(texts[f.file]) {
				line.Text, _ = bounded([]string{strings.TrimSpace(texts[f.file][at.line-1])}, false)
			}
			source.Lines = append(source.Lines, line)
		}
		slices.SortFunc(source.Lines, func(a, b SourceLine) int { return cmp.Compare(a.Line, b.Line) })
		r.Functions = append(r.Functions, source)
	}
	r.Answer, r.Profile = v.answer(count(len(matched), "function"))
	return r, nil
}

func (t *Tests) saved(_ context.Context, _ api.Owner, p savedParams) (savedResult, error) {
	t.saving.Lock()
	defer t.saving.Unlock()

	evicted, err := t.evict("")
	if err != nil {
		return savedResult{}, err
	}
	kept, err := t.captures()
	if err != nil {
		return savedResult{}, err
	}
	r := savedResult{Profiles: []Capture{}, Evicted: evicted, Answer: code.Answer{State: code.Complete, Checked: count(len(kept), "profile")}}
	for _, c := range kept {
		r.Bytes += c.Bytes
		c.Folder = (&viewing{folder: string(p.Folder)}).shown(c.Folder)
		r.Profiles = append(r.Profiles, c)
	}
	return r, nil
}

func (t *Tests) remove(_ context.Context, _ api.Owner, p removeParams) (removeResult, error) {
	t.saving.Lock()
	defer t.saving.Unlock()

	kept, err := t.captures()
	if err != nil {
		return removeResult{}, err
	}
	r := removeResult{Removed: []string{}}
	for _, c := range kept {
		if !p.All && !slices.Contains(p.IDs, c.ID) {
			continue
		}
		if err := os.RemoveAll(filepath.Join(t.profiles, c.ID)); err != nil {
			return r, err
		}
		r.Removed = append(r.Removed, c.ID)
	}
	return r, nil
}

func (t *Tests) capture(ctx context.Context, _ api.Owner, p captureParams) (topResult, error) {
	if p.Seconds > 0 && p.Bench == "" {
		return topResult{}, &api.Error{Code: api.CodeBadRequest, Message: "benchtime is how long each benchmark runs for, and bench names none"}
	}
	a := &asking{tests: t, folder: string(p.Folder), p: runParams{Paths: []string{cmp.Or(p.Path, ".")}}}
	units, err := a.plan(ctx)
	if err != nil {
		return topResult{}, err
	}
	unavailable := func(output string) (topResult, error) {
		slices.SortFunc(a.gaps, code.Unchecked.Compare)
		why := make([]string, len(a.gaps))
		for i, gap := range a.gaps {
			why[i] = gap.What + ": " + gap.Why
		}
		return topResult{Functions: []Function{}, Output: output, Answer: code.Answer{State: code.Unavailable, Unchecked: a.gaps, Reason: strings.Join(why, "; ")}}, nil
	}
	// several refuses a path that more than one package is at or under.
	several := func(what string, found []string) error {
		listed := found[:min(len(found), listLimit)]
		return &api.Error{Code: api.CodeBadRequest, Message: fmt.Sprintf("a profile is captured of one package, and %s has %d %s; name one\n%s", a.p.Paths[0], len(found), what, strings.Join(listed, "\n"))}
	}
	switch {
	case len(units) == 0:
		for _, where := range a.result.Untested {
			a.gap(where, declaredIn+" says it has no tests")
		}
		return unavailable("")
	case len(units) > 1:
		found := make([]string, len(units))
		for i, u := range units {
			found[i] = a.shown(u.dir) + " " + u.row.Name
		}
		return topResult{}, several("packages at or under it", found)
	}

	u := units[0]
	where := a.shown(u.dir)
	env, installed := a.environment(u)
	asks := wants{run: p.Run, bench: p.Bench, seconds: p.Seconds}
	kind := p.Kind
	var kinds []string
	if u.row.Profile != nil {
		kind = cmp.Or(kind, u.row.Profile.Kinds[0].Kind)
		for _, k := range u.row.Profile.Kinds {
			kinds = append(kinds, k.Kind)
			if k.Kind == kind {
				asks.profile = k.Option
			}
		}
	}
	switch {
	case u.row.Profile == nil && u.row.Unprofiled != "":
		a.gap(where, u.row.Name+" captures no profile: "+u.row.Unprofiled)
	case u.row.Profile == nil:
		a.gap(where, u.row.Name+" captures no profile")
	case asks.profile == "":
		a.gap(where, fmt.Sprintf("%s captures no %s profile; it captures %s", u.row.Name, kind, strings.Join(kinds, ", ")))
	case p.Bench != "" && u.row.Profile.Bench == "":
		a.gap(where, u.row.Name+" has no benchmarks to select by name")
	case p.Seconds > 0 && u.row.Profile.Long == "":
		a.gap(where, u.row.Name+" has no way to run a benchmark for longer")
	case p.Run != "" && u.row.Run == "":
		a.gap(where, u.row.spoken()+" can't run tests by name")
	case !installed:
		a.gap(where, u.row.Needs+" is not installed: it is not on the PATH of the Nyte server")
	}
	if len(a.gaps) > 0 {
		return unavailable("")
	}

	// A row that profiles one folder at a time is given the folder asked
	// for when it holds tests, else the one folder under it that does.
	if tests := u.row.Profile.Tests; len(tests) > 0 {
		at := filepath.Join(a.folder, a.p.Paths[0])
		if !u.whole && u.asked[0].file {
			at = filepath.Dir(at)
		}
		holds := func(name string) bool {
			return slices.ContainsFunc(tests, func(glob string) bool {
				matched, _ := path.Match(glob, path.Base(name))
				return matched
			})
		}
		here, _ := os.ReadDir(at)
		asks.one = at
		if !slices.ContainsFunc(here, func(entry os.DirEntry) bool { return !entry.IsDir() && holds(entry.Name()) }) {
			listed, _, err := t.files.Listed(ctx, at)
			if err != nil {
				return topResult{}, err
			}
			var folders []string
			for _, rel := range listed {
				if folder := a.shown(filepath.Join(at, filepath.FromSlash(path.Dir(rel)))); holds(rel) && !slices.Contains(folders, folder) {
					folders = append(folders, folder)
				}
			}
			switch len(folders) {
			case 0:
				a.gap(a.shown(at), fmt.Sprintf("no file named %s is in it or under it, so %s has no tests to profile there", strings.Join(tests, " or "), u.row.Name))
				return unavailable("")
			case 1:
				asks.one = filepath.Join(a.folder, filepath.FromSlash(folders[0]))
			default:
				return topResult{}, several("folders with tests under it", folders)
			}
		}
	}

	tmp, err := os.MkdirTemp("", "nyte-profile-")
	if err != nil {
		return topResult{}, err
	}
	defer func() { _ = os.RemoveAll(tmp) }()
	ctx, end, within := t.within(ctx, p.Timeout)
	defer end()

	c := Capture{Kind: kind, Runner: u.row.Name, Folder: u.dir, Run: p.Run, Bench: p.Bench, Benchtime: p.Seconds, Reader: u.row.Profile.Reader, At: time.Now().UTC()}
	// The tree is the commit the folder is at, as git describes it while the
	// command starts, without taking the lock a command of the owner's may
	// want.
	tree := make(chan string, 1)
	go func() {
		described, _ := t.files.Describe(ctx, a.folder)
		tree <- described
	}()
	w := u.write(asks, a.shown)
	d, err := a.command(ctx, u, w, env, tmp)
	c.Tree = <-tree
	if err != nil {
		return topResult{}, err
	}
	c.Command, c.Paths = w.command, w.paths
	c.Ran = Ended{Counts: d.run.Counts, Failed: len(d.got.failures), Exit: d.run.Exit, Elapsed: d.run.Elapsed}
	for _, b := range d.got.benchmarks {
		c.Ran.Benchmarks = append(c.Ran.Benchmarks, Benchmark{Name: b.name, Runs: b.runs, Each: b.each})
	}

	// The profile is the file the row names, or every file of the folder it
	// names, in order.
	out := u.out(u.row.Profile.Out, tmp)
	files := []string{out}
	if entries, err := os.ReadDir(out); err == nil {
		files = nil
		for _, entry := range entries {
			files = append(files, filepath.Join(out, entry.Name()))
		}
	}
	files = slices.DeleteFunc(files, func(file string) bool { return !d.wrote(file) })
	var profile sampled
	for _, file := range files {
		from, err := os.Open(file) //nolint:gosec // G304: a file the command wrote where the row said, in the folder made for it.
		if err != nil {
			return topResult{}, err
		}
		read, err := profilers[c.Reader](from)
		_ = from.Close()
		if err == nil {
			err = profile.add(read)
		}
		if err != nil {
			a.gap(where, fmt.Sprintf("the profile %s wrote can't be read: %s", u.row.Name, brief(err.Error())))
			return unavailable("")
		}
	}
	if len(files) == 0 {
		why := fmt.Sprintf("%s wrote no profile; it exited %d", u.row.Name, d.run.Exit)
		switch {
		case d.run.Stopped:
			why = fmt.Sprintf("%s timed out after %d s and wrote no profile", u.row.Name, int(within.Seconds()))
		case len(d.got.failures) > 0:
			why = fmt.Sprintf("%s wrote no profile: its run has %s, which tests.run lists", u.row.Name, count(len(d.got.failures), "failure"))
		}
		a.gap(where, why)
		printed := lines(d.output)
		return unavailable(strings.Join(printed[max(0, len(printed)-outputLines):], "\n"))
	}

	v := &viewing{folder: a.folder, capture: c, profile: profile}
	var size int64
	for _, file := range files {
		if info, err := os.Stat(file); err == nil {
			size += info.Size()
		}
	}
	var evicted []string
	if size > t.kept.bytes {
		v.gaps = append(v.gaps, code.Unchecked{What: where, Why: fmt.Sprintf("the profile is %d bytes, more than the %d a server keeps, so it is answered once and not saved", size, t.kept.bytes)})
	} else if evicted, err = t.save(&v.capture, files); err != nil {
		return topResult{}, err
	}
	switch {
	case d.run.Stopped:
		v.gaps = append(v.gaps, code.Unchecked{What: where, Why: fmt.Sprintf("%s timed out after %d s", u.row.Name, int(within.Seconds()))})
	case d.unread != nil:
		v.gaps = append(v.gaps, code.Unchecked{What: where, Why: fmt.Sprintf("the report of %s can't be read: %s; it exited %d", u.row.Name, brief(d.unread.Error()), d.run.Exit)})
	case d.run.Exit != 0 && len(d.got.failures) == 0:
		v.gaps = append(v.gaps, code.Unchecked{What: where, Why: fmt.Sprintf("%s exited %d, and its report names no failure", u.row.Name, d.run.Exit)})
	case !d.reads || len(d.got.failures) > 0:
	case p.Bench != "" && len(d.got.benchmarks) == 0:
		v.gaps = append(v.gaps, code.Unchecked{What: where, Why: fmt.Sprintf("the report of %s has no benchmark that %s matches", u.row.Name, p.Bench)})
	case p.Bench == "" && p.Run != "" && d.run.Counts.Passed == 0:
		v.gaps = append(v.gaps, code.Unchecked{What: where, Why: "no test that " + p.Run + " matches ran"})
	}
	r, err := v.top(p.Sample, p.Cum, p.All)
	if refused, ok := errors.AsType[*api.Error](err); ok && v.capture.ID != "" {
		// The run is over and its profile kept, so the refusal says where.
		said := refused.Message + "; it is saved as " + v.capture.ID
		if len(evicted) > 0 {
			said += ", in place of " + strings.Join(evicted, ", ")
		}
		return topResult{}, &api.Error{Code: refused.Code, Message: said + ", for profile.top to read by another"}
	}
	r.Evicted = evicted
	return r, err
}

// within bounds how long a call's commands may take: seconds, or ten minutes
// when it names none. The context it answers is canceled with errTimedOut
// when that has passed.
func (t *Tests) within(ctx context.Context, seconds int) (context.Context, func(), time.Duration) {
	within := runWithin
	if seconds > 0 {
		within = time.Duration(seconds) * time.Second
	}
	ctx, end := context.WithCancelCause(ctx)
	go func() {
		select {
		case <-t.after(within):
			end(errTimedOut)
		case <-ctx.Done():
		}
	}()
	return ctx, func() { end(nil) }, within
}
