//go:build codebench

package main

import (
	"cmp"
	"context"
	"encoding/json/v2"
	"errors"
	"fmt"
	"maps"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"time"
)

// gradeLimit is the official runner's time for one eval script.
const gradeLimit = 40 * time.Minute

// A graded is what one run of a task's tests found.
type graded struct {
	// Applied says the test patch went on. Nothing passes without it.
	Applied bool `json:"applied"`
	// OK is the official rule: every go test of the script exits 0.
	OK bool `json:"ok"`
	// Passed and Failed are the packages that ran tests, by their import path.
	Passed []string `json:"passed,omitzero"`
	Failed []string `json:"failed,omitzero"`
	// Tests are the tests that failed, and Detail the end of what the failed
	// builds or go itself said.
	Tests  []string `json:"tests,omitzero"`
	Detail string   `json:"detail,omitzero"`
	// passing are the top-level tests that passed.
	passing map[string]bool
}

func (g graded) same(other graded) bool {
	return g.Applied == other.Applied && g.OK == other.OK && slices.Equal(g.Passed, other.Passed) && slices.Equal(g.Failed, other.Failed) && slices.Equal(g.Tests, other.Tests)
}

// goEvents reads what go test -json printed over the runs of one grading.
type goEvents struct {
	packages map[string]bool
	failed   map[string]bool
	passing  map[string]bool
	said     strings.Builder
}

func newEvents() goEvents {
	return goEvents{packages: map[string]bool{}, failed: map[string]bool{}, passing: map[string]bool{}}
}

func (e *goEvents) read(printed []byte) {
	for line := range strings.Lines(string(printed)) {
		var event struct {
			Action  string
			Package string
			Test    string
			Output  string
		}
		if !strings.HasPrefix(line, "{") || json.Unmarshal([]byte(line), &event) != nil {
			e.said.WriteString(line)
			continue
		}
		switch {
		case event.Action == "build-output", event.Action == "output" && event.Test == "" && strings.HasPrefix(event.Output, "panic:"):
			e.said.WriteString(event.Output)
		case event.Action == "fail" && event.Test != "":
			e.failed[event.Package+"."+event.Test] = true
		case event.Action == "pass" && event.Test != "" && !strings.Contains(event.Test, "/"):
			e.passing[event.Package+"."+event.Test] = true
		case event.Test != "" || event.Package == "":
		case event.Action == "fail":
			e.packages[event.Package] = false
		case event.Action == "pass":
			// A package in two runs passes when it passed in both.
			if before, ran := e.packages[event.Package]; !ran || before {
				e.packages[event.Package] = true
			}
		}
	}
}

// grade does to a copy what the task's official eval script does to its
// container, and leaves the copy as it was. The files of the test patch are
// put back to the base commit under both their names, whatever the agent did
// to them, or removed when the base has none. The test patch goes on, what the
// dataset's test_patch deletes is removed, and the script's go tests run with
// no network. A test the agent wrote in another file stays, as it does there.
//
// With namedOnly the files are put back only under their new names, which is
// what the script of a task that is oneSided does, and a patch that then
// doesn't apply is left out and the tests run without it, as there.
func (b bench) grade(ctx context.Context, in instance, base string, namedOnly bool) (graded, error) {
	ctx, cancel := context.WithTimeout(ctx, gradeLimit)
	defer cancel()
	var g graded
	err := b.withHidden(ctx, in, base, namedOnly, func(applied error) error {
		g.Applied = applied == nil
		if !g.Applied {
			g.Detail = "the test patch does not apply: " + applied.Error()
			if !namedOnly {
				return nil
			}
		}
		for _, change := range in.amended {
			if err := change.in(b.copyDir()); err != nil {
				return err
			}
		}
		events, passed, err := b.runTests(ctx, in)
		if err != nil {
			return err
		}
		g.OK, g.passing = passed, events.passing
		if ctx.Err() != nil {
			g.OK, g.Detail = false, "the tests ran out of the 40 minutes"
		}
		for _, pkg := range slices.Sorted(maps.Keys(events.packages)) {
			if events.packages[pkg] {
				g.Passed = append(g.Passed, pkg)
			} else {
				g.Failed = append(g.Failed, pkg)
			}
		}
		g.Tests = slices.Sorted(maps.Keys(events.failed))
		g.Detail = cmp.Or(g.Detail, ending(events.said.String()))
		return nil
	})
	return g, err
}

// withHidden puts the hidden tests in the copy as grade says, does what it is
// given with them there, and leaves the copy as it was. do is told why the
// test patch didn't apply, when it did not.
func (b bench) withHidden(ctx context.Context, in instance, base string, namedOnly bool, do func(applied error) error) (failed error) {
	dir := b.copyDir()
	left, err := treeOf(ctx, dir)
	if err != nil {
		return err
	}
	defer func() {
		// Cleaning up outlives the time the tests had.
		ctx := context.WithoutCancel(ctx)
		_, err := treeOf(ctx, dir)
		if err == nil {
			_, err = sweGit(ctx, dir, "read-tree", "--reset", "-u", left)
		}
		failed = errors.Join(failed, err)
	}()

	put := map[string]bool{}
	for _, f := range filesOf(in.graded) {
		put[f.To] = true
		if !namedOnly {
			put[f.From] = true
		}
	}
	var gone []string
	for _, f := range filesOf(in.TestPatch) {
		if f.Gone {
			put[f.From] = true
			gone = append(gone, f.From)
		}
	}
	for _, file := range slices.Sorted(maps.Keys(put)) {
		if _, err := sweGit(ctx, dir, "cat-file", "-e", base+":"+file); err == nil {
			if _, err := sweGit(ctx, dir, "checkout", "--quiet", base, "--", file); err != nil {
				return err
			}
		} else if err := os.RemoveAll(filepath.Join(dir, file)); err != nil {
			return err
		}
	}
	applied := applyPatch(ctx, dir, []byte(in.graded))
	_ = os.Remove(filepath.Join(dir, ".git", "codebench.patch"))
	for _, file := range gone {
		if err := os.RemoveAll(filepath.Join(dir, file)); err != nil {
			return err
		}
	}
	return do(applied)
}

// runTests runs the task's go tests on the copy as it is, with no network, and
// says whether every one of the commands exited 0.
func (b bench) runTests(ctx context.Context, in instance) (goEvents, bool, error) {
	events, passed := newEvents(), true
	if err := os.MkdirAll(b.tmpDir(), 0o700); err != nil {
		return events, false, err
	}
	env := slices.Concat(b.goEnv(b.cacheDir()), []string{"TMPDIR=" + b.tmpDir()}, in.env)
	if in.binary != "" {
		if err := b.buildBinary(ctx, in, env); err != nil {
			return events, false, err
		}
	}
	for _, args := range in.goTests() {
		printed, err := offline(ctx, filepath.Join(b.copyDir(), in.module), env, "go", append([]string{"test", "-json", "-count=1"}, args...)...)
		events.read(printed)
		if _, exited := errors.AsType[*exec.ExitError](err); err != nil && !exited {
			return events, false, err
		}
		passed = passed && err == nil
	}
	return events, passed, nil
}

// buildBinary builds the program the tests start. When it doesn't build it isn't
// there, and the tests that need it fail.
func (b bench) buildBinary(ctx context.Context, in instance, env []string) error {
	dir := filepath.Join(b.copyDir(), in.module)
	if err := os.RemoveAll(filepath.Join(dir, in.binary)); err != nil {
		return err
	}
	_, _ = offline(ctx, dir, env, "go", "build", "-tags="+in.tags, "-o", in.binary, ".")
	return ctx.Err()
}

// treeOf writes the copy's files, without those git ignores, as a git tree.
func treeOf(ctx context.Context, dir string) (string, error) {
	if _, err := sweGit(ctx, dir, "add", "--all"); err != nil {
		return "", err
	}
	tree, err := sweGit(ctx, dir, "write-tree")
	return strings.TrimSpace(tree), err
}

var (
	goHeading = regexp.MustCompile(`(?m)^# \[?([^\s\]]+)`)
	// goPlace is a finding of go vet's, which has no heading of its own.
	goPlace = regexp.MustCompile(`(?m)^(?:vet: )?(\S+\.go):\d+:`)
)

// failing lists the packages of the copy that go build or go vet fails, in the
// task's module. Vet checks the tests with the code they test, so a test an
// agent left calling a name that is gone is among them. A package with an
// import that isn't there fails both. It is found first and left out of the
// commands, because go checks nothing when it can't load one of its packages.
func (b bench) failing(ctx context.Context, in instance) (build, vet []string, err error) {
	ctx, cancel := context.WithTimeout(ctx, 20*time.Minute)
	defer cancel()
	dir, env := filepath.Join(b.copyDir(), in.module), b.goEnv(b.cacheDir())
	// go list names a folder by its real path.
	within, err := filepath.EvalSymlinks(dir)
	if err != nil {
		return nil, nil, err
	}
	var over []string
	for pattern := range strings.FieldsSeq(cmp.Or(in.checks, "./...")) {
		if _, err := os.Stat(filepath.Join(dir, strings.TrimSuffix(pattern, "..."))); err == nil {
			over = append(over, pattern)
		}
	}
	tags := "-tags=" + in.tags
	for _, does := range []struct {
		into       *[]string
		list, runs []string
	}{
		{&build, []string{"list", "-e", tags}, []string{"build", tags, "-o", os.DevNull}},
		{&vet, []string{"list", "-e", "-test", tags}, []string{"vet", tags}},
	} {
		listed, err := offline(ctx, dir, env, "go", slices.Concat(does.list, []string{"-f", "{{.ImportPath}}\t{{.Incomplete}}\t{{.Dir}}\t{{len .GoFiles}}{{len .CgoFiles}}"}, over)...)
		if err != nil {
			*does.into = []string{"go list: " + strings.ReplaceAll(ending(string(listed)), b.copyDir()+"/", "")}
			continue
		}
		loads, at := map[string]bool{}, map[string]string{}
		for line := range strings.Lines(string(listed)) {
			told := strings.Split(strings.TrimSpace(line), "\t")
			// go build refuses a package that has nothing but tests.
			if len(told) != 4 || told[3] == "00" && does.runs[0] == "build" {
				continue
			}
			name, incomplete := told[0], told[1]
			// A package's tests are listed as p.test, p [p.test] and p_test [p.test].
			if _, of, isTest := strings.Cut(name, " ["); isTest {
				name = strings.TrimSuffix(of, "]")
			}
			name = strings.TrimSuffix(name, ".test")
			at[told[2]] = name
			before, seen := loads[name]
			loads[name] = incomplete == "false" && (before || !seen)
		}
		failed := map[string]bool{}
		var sound []string
		for _, name := range slices.Sorted(maps.Keys(loads)) {
			if loads[name] {
				sound = append(sound, name)
			} else {
				failed[name] = true
			}
		}
		if len(sound) > 0 {
			printed, err := offline(ctx, dir, env, "go", append(does.runs, sound...)...)
			if _, exited := errors.AsType[*exec.ExitError](err); err != nil && !exited || ctx.Err() != nil {
				return nil, nil, errors.Join(err, ctx.Err())
			}
			headings := goHeading.FindAllStringSubmatch(string(printed), -1)
			for _, heading := range headings {
				failed[strings.TrimSuffix(heading[1], "_test")] = true
			}
			places := goPlace.FindAllStringSubmatch(string(printed), -1)
			for _, place := range places {
				if name, known := at[filepath.Join(within, filepath.Dir(place[1]))]; known {
					failed[name] = true
				}
			}
			if err != nil && len(headings)+len(places) == 0 {
				failed["go "+does.runs[0]+": "+strings.ReplaceAll(ending(string(printed)), b.copyDir()+"/", "")] = true
			}
		}
		*does.into = slices.Sorted(maps.Keys(failed))
	}
	return build, vet, nil
}

// beyond is what is in now and not in before.
func beyond(now, before []string) []string {
	return slices.DeleteFunc(slices.Clone(now), func(s string) bool { return slices.Contains(before, s) })
}

// A reach is how many of the files the official patch changes a trial changed
// too. It has no test files: the dataset keeps those in the test patch.
type reach struct {
	// Want is the files the official patch changes, a rename as one, and Touched those the
	// agent changed, under either name of a rename.
	Want    int `json:"want"`
	Touched int `json:"touched"`
	// Known and KnownTouched are the same of the files the base has. A new
	// file's name is the agent's to choose, so only these are all missable.
	Known        int      `json:"known"`
	KnownTouched int      `json:"known_touched"`
	Missed       []string `json:"missed,omitzero"`
	// Beyond is the files, tests aside, the agent changed and the official
	// patch did not, and Outside names them, less what a tool writes: lock
	// files and generated code. It is a measure and judges nothing.
	Beyond  int      `json:"beyond"`
	Outside []string `json:"outside,omitzero"`
}

func reachOf(official, made string) reach {
	var r reach
	did := map[string]bool{}
	for _, f := range filesOf(made) {
		did[f.From], did[f.To] = true, true
	}
	theirs := map[string]bool{}
	for _, f := range filesOf(official) {
		theirs[f.From], theirs[f.To] = true, true
		touched := did[f.From] || did[f.To]
		r.Want++
		if !f.New {
			r.Known++
		}
		if !touched {
			r.Missed = append(r.Missed, f.From)
			continue
		}
		r.Touched++
		if !f.New {
			r.KnownTouched++
		}
	}
	for _, f := range filesOf(made) {
		if !theirs[f.From] && !theirs[f.To] && !strings.HasSuffix(f.To, "_test.go") {
			r.Beyond++
			if !generatedPath.MatchString(f.To) {
				r.Outside = append(r.Outside, f.To)
			}
		}
	}
	return r
}

// A proof is what the selfcheck found of a task without a model, which trials
// are judged against.
type proof struct {
	ID string `json:"id"`
	OK bool   `json:"ok"`
	// Problem says why a task isn't fit to run.
	Problem string `json:"problem,omitzero"`
	// Official and Untouched are the gradings of the official patch and of the
	// base, each the same twice.
	Official  graded `json:"official"`
	Untouched graded `json:"untouched"`
	// BaseBuild and BaseVet are the packages that fail on the base, which no
	// agent is charged with, and PatchBuild and PatchVet those the official
	// patch adds.
	BaseBuild  []string `json:"base_build,omitzero"`
	BaseVet    []string `json:"base_vet,omitzero"`
	PatchBuild []string `json:"patch_build,omitzero"`
	PatchVet   []string `json:"patch_vet,omitzero"`
	// Untidy is the modules whose go mod tidy fails with the proxy off, on the
	// base or with the official patch: what an agent there can't do either.
	Untidy []string `json:"untidy,omitzero"`
	// Must are the tests a trial of a merged pull request has to turn from
	// failing to passing, Keep those it has to leave passing, and Unstable
	// those of either that three runs didn't agree on, which grade nothing.
	Must     []string `json:"must,omitzero"`
	Keep     []string `json:"keep,omitzero"`
	Unstable []string `json:"unstable,omitzero"`
	// Lacks is what the hidden tests need and the base has not, as the compiler
	// says when it builds them on the base.
	Lacks []lack `json:"lacks,omitzero"`
	// Seen is how many of the lines the official change writes the tests that
	// must turn run, of SeenOf that can be run at all. What they don't run, a
	// trial can get wrong and pass.
	Seen   int `json:"seen,omitzero"`
	SeenOf int `json:"seen_of,omitzero"`
	// Lint is what the repository's linter newly finds in the official change.
	Lint      *linted `json:"lint,omitzero"`
	CopyMB    float64 `json:"copy_mb"`
	Files     int     `json:"files"`
	CacheMB   float64 `json:"cache_mb"`
	Seconds   float64 `json:"seconds"`
	GradeSecs float64 `json:"grade_seconds"`
	When      string  `json:"when"`
	Go        string  `json:"go"`
}

// share is the part of the packages the official patch passes that g passes.
func (p proof) share(g graded) (passed, of int) {
	for _, pkg := range p.Official.Passed {
		if slices.Contains(g.Passed, pkg) {
			passed++
		}
	}
	return passed, len(p.Official.Passed)
}

func (b bench) proofs() string { return filepath.Join(b.privateDir(), "selfcheck.json") }

func (b bench) readProofs() (map[string]proof, error) {
	proven := map[string]proof{}
	data, err := os.ReadFile(b.proofs())
	if errors.Is(err, os.ErrNotExist) {
		return proven, nil
	}
	if err != nil {
		return nil, err
	}
	err = json.Unmarshal(data, &proven)
	return proven, err
}

func (b bench) writeProofs(proven map[string]proof) error {
	data, err := json.Marshal(proven)
	if err != nil {
		return err
	}
	if err := os.MkdirAll(b.privateDir(), 0o700); err != nil {
		return err
	}
	return os.WriteFile(b.proofs(), data, 0o600)
}

// prove grades the official patch and the untouched base, twice each.
func (b bench) prove(ctx context.Context, in instance) (proof, error) {
	p := proof{ID: in.id, When: time.Now().UTC().Format(time.RFC3339)}
	began := time.Now()
	if err := errors.Join(b.clear(), removeAll(b.cacheDir())); err != nil {
		return p, err
	}
	defer func() { _ = errors.Join(b.clear(), removeAll(b.cacheDir())) }()
	version, err := output(ctx, b.scratch, "go", "env", "GOVERSION")
	if err != nil {
		return p, err
	}
	p.Go = strings.TrimSpace(version)
	base, err := b.sweCopy(ctx, in)
	if err != nil {
		return p, err
	}
	bytes, files := size(b.copyDir())
	p.CopyMB, p.Files = float64(bytes)/1e6, files

	if p.BaseBuild, p.BaseVet, err = b.failing(ctx, in); err != nil {
		return p, err
	}
	var again graded
	if p.Untouched, err = b.grade(ctx, in, base, false); err != nil {
		return p, err
	}
	if again, err = b.grade(ctx, in, base, false); err != nil {
		return p, err
	}
	switch {
	case !p.Untouched.Applied:
		p.Problem = "the test patch does not apply to the base"
	case p.Untouched.OK:
		p.Problem = "the untouched tree passes"
	case !p.Untouched.same(again):
		p.Problem = "the untouched tree is graded two ways"
	}

	p.Untidy = b.untidy(ctx, in, "base")
	if err := applyPatch(ctx, b.copyDir(), []byte(in.Patch)); err != nil {
		return p, err
	}
	p.Untidy = append(p.Untidy, b.untidy(ctx, in, "patch")...)
	build, vet, err := b.failing(ctx, in)
	if err != nil {
		return p, err
	}
	p.PatchBuild, p.PatchVet = beyond(build, p.BaseBuild), beyond(vet, p.BaseVet)
	graden := time.Now()
	if p.Official, err = b.grade(ctx, in, base, false); err != nil {
		return p, err
	}
	p.GradeSecs = time.Since(graden).Seconds()
	if again, err = b.grade(ctx, in, base, false); err != nil {
		return p, err
	}
	switch {
	case !p.Official.OK:
		p.Problem = fmt.Sprintf("the official patch fails: applied %t, packages %v, tests %.10v, %s", p.Official.Applied, p.Official.Failed, p.Official.Tests, p.Official.Detail)
	case !p.Official.same(again):
		p.Problem = "the official patch is graded two ways"
	}
	if in.oneSided && p.Problem == "" {
		strict, err := b.grade(ctx, in, base, true)
		if err != nil {
			return p, err
		}
		if !strict.OK {
			p.Problem = "the official patch fails the script's own way"
		}
	}
	bytes, _ = size(b.cacheDir())
	p.CacheMB, p.OK, p.Seconds = float64(bytes)/1e6, p.Problem == "", time.Since(began).Seconds()
	return p, ctx.Err()
}

// untidy runs go mod tidy offline in the modules the task's module works with,
// looks at nothing but whether it could, and puts back what it changed.
func (b bench) untidy(ctx context.Context, in instance, when string) []string {
	var failed []string
	for _, module := range tidied(b.copyDir(), in) {
		var kept [2][]byte
		for i, name := range []string{"go.mod", "go.sum"} {
			kept[i], _ = os.ReadFile(filepath.Join(module, name)) //nolint:gosec // The walk found the folder in the bench's copy.
		}
		if said, err := offline(ctx, module, b.goEnv(b.cacheDir()), "go", "mod", "tidy"); err != nil {
			own, _ := filepath.Rel(b.copyDir(), module)
			failed = append(failed, fmt.Sprintf("%s %s: %s", when, own, ending(string(said))))
		}
		for i, name := range []string{"go.mod", "go.sum"} {
			if kept[i] != nil {
				_ = os.WriteFile(filepath.Join(module, name), kept[i], 0o600) //nolint:gosec // As above.
			}
		}
	}
	return failed
}

// proveAll runs the selfcheck and keeps what it found, task by task.
func (b bench) proveAll(ctx context.Context, picked []instance) error {
	proven, err := b.readProofs()
	if err != nil {
		return err
	}
	var failed error
	for _, in := range picked {
		if err := b.room(); err != nil {
			return errors.Join(failed, err)
		}
		prove := b.prove
		if in.merged != nil {
			prove = b.proveMerged
		}
		p, err := prove(ctx, in)
		if err != nil {
			return errors.Join(failed, fmt.Errorf("%s: %w", in.id, err))
		}
		proven[in.id] = p
		if err := b.writeProofs(proven); err != nil {
			return err
		}
		if in.merged != nil {
			fmt.Println(p.lines())
			if !p.OK {
				failed = errors.Join(failed, fmt.Errorf("%s: %s", in.id, p.Problem))
			}
			continue
		}
		had, of := p.share(p.Untouched)
		said := "ok"
		if !p.OK {
			said = p.Problem
			failed = errors.Join(failed, fmt.Errorf("%s: %s", in.id, p.Problem))
		}
		fmt.Printf("%-46s %5d files %4.0f MB  cache %5.0f MB  packages %d of %d, untouched %d  base fails build %d vet %d, patch adds %d %d  untidy %d  graded in %3.0f s, all in %3.0f s  %s\n",
			in.id, p.Files, p.CopyMB, p.CacheMB, len(p.Official.Passed), of, had, len(p.BaseBuild), len(p.BaseVet), len(p.PatchBuild), len(p.PatchVet), len(p.Untidy), p.GradeSecs, p.Seconds, said)
	}
	return failed
}
