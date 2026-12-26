package tests_test

import (
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/internal/gittest"
	"github.com/interfaces-lab/nyte/server/internal/nytetest"
	"github.com/interfaces-lab/nyte/server/internal/pproftest"
	"github.com/interfaces-lab/nyte/server/modules/code"
	"github.com/interfaces-lab/nyte/server/modules/tests"
)

type topped struct {
	Functions []tests.Function `json:"functions"`
	Of        int              `json:"of"`
	Measure   tests.Measure    `json:"measure"`
	Profile   *tests.Capture   `json:"profile"`
	Evicted   []string         `json:"evicted"`
	Answer    code.Answer      `json:"answer"`
}

type removed struct {
	Removed []string `json:"removed"`
}

// spinning is a Go module whose time is in one function and whose memory is
// allocated in another, with a benchmark of each and a test that is over at
// once. Beside it are two folders that each hold tests.
var spinning = map[string]string{
	"go.mod":           "module example.com/spin\n\ngo 1.24\n",
	"spin.go":          "package spin\n\n//go:noinline\nfunc Spin(n int) int {\n\ttotal := 0\n\tfor i := range n {\n\t\ttotal += i % 7\n\t}\n\treturn total\n}\n\n//go:noinline\nfunc Words(n int) [][]byte {\n\twords := make([][]byte, 0, n)\n\tfor range n {\n\t\twords = append(words, make([]byte, 4096))\n\t}\n\treturn words\n}\n",
	"spin_test.go":     "package spin\n\nimport \"testing\"\n\nfunc TestSpin(t *testing.T) {\n\tif Spin(8) != 21 {\n\t\tt.Fatal(Spin(8))\n\t}\n}\n\nfunc BenchmarkSpin(b *testing.B) {\n\tfor range b.N {\n\t\tSpin(1_000_000)\n\t}\n}\n\nfunc BenchmarkWords(b *testing.B) {\n\tfor range b.N {\n\t\tWords(1000)\n\t}\n}\n",
	"deep/a/a_test.go": "package a\n\nimport \"testing\"\n\nfunc TestA(t *testing.T) {}\n",
	"deep/b/b_test.go": "package b\n\nimport \"testing\"\n\nfunc TestB(t *testing.T) {}\n",
	"docs/readme.md":   "nothing to run\n",
}

func named(functions []tests.Function, name string) *tests.Function {
	for i := range functions {
		if functions[i].Name == name {
			return &functions[i]
		}
	}
	return nil
}

// What a capture samples depends on how much of a processor the benchmark
// got: on a loaded machine a second of it is under 50 samples, and the answer
// is then partial without rows, as it says. So this holds a capture to what
// holds either way, and the next test reads a profile that is always the
// same.
func TestACaptureRunsTheBenchmarkAloneSavesItsProfileAndAnswersFromWhatWasSaved(t *testing.T) {
	t.Parallel()
	dir := tree(t, spinning)
	app := nytetest.New(t)
	owner := app.Owner()

	got := owner.Call("profile.capture", params{"folder": dir, "bench": "Spin"}).Decode[topped]("")
	if m := got.Measure; m.Type != "cpu" || m.Unit != "nanoseconds" || !m.Sampled || m.Duration == 0 || !slices.Equal(m.Types, []string{"samples", "cpu"}) {
		t.Errorf("the measure is %+v, want cpu time in nanoseconds from the samples of a second of benchmark", m)
	}
	if got.Answer.Provider != "go" {
		t.Errorf("the capture answered %+v, want go named as what ran", got.Answer)
	}
	if few := fmt.Sprintf(". (the profile was measured from %d sample", got.Measure.Samples); got.Measure.Samples < 50 {
		// The documented answer of a profile too thin to list rows from.
		if why := unchecked(got.Answer); got.Answer.State != code.Partial || len(got.Functions) != 0 || len(why) != 1 || !strings.HasPrefix(why[0], few) || !strings.Contains(why[0], "under 50 can't say where it went") {
			t.Errorf("a capture of %d samples answered %+v with %d rows; want partial, no rows, and how few samples there are", got.Measure.Samples, got.Answer, len(got.Functions))
		}
	} else if hot := got.Functions; got.Answer.State != code.Complete || len(hot) == 0 || hot[0].Name != "example.com/spin.Spin" || hot[0].Path != "spin.go" || hot[0].Line != 4 || hot[0].Flat*2 < got.Measure.Total {
		t.Errorf("a capture of %d samples answered %+v with the rows %+v of %d; want it complete, with Spin where it begins, spin.go:4, first and most of the time flat in it", got.Measure.Samples, got.Answer, hot, got.Measure.Total)
	}
	c := got.Profile
	if !regexp.MustCompile(`^[0-9a-f]{8}$`).MatchString(c.ID) || c.Kind != "cpu" || c.Folder != "." || c.Paths != "." || c.Bench != "Spin" ||
		c.Command != "go test -json -o {tmp}/test -cpuprofile={tmp}/profile.pprof -bench Spin -run '^$' ." {
		t.Errorf("the capture is %+v, want a cpu profile of go test . with the benchmark alone", c)
	}
	if ran := c.Ran; len(ran.Benchmarks) != 1 || ran.Benchmarks[0].Name != "BenchmarkSpin" || ran.Benchmarks[0].Runs < 1 || ran.Counts != (tests.Counts{}) || ran.Failed != 0 || ran.Exit != 0 {
		t.Errorf("what ran is %+v, want the benchmark with how often it ran, and no test", ran)
	}
	if want := filepath.Join(app.Home(), "profiles", c.ID, "profile.pprof"); c.File != want {
		t.Errorf("the profile is kept in %s, want %s", c.File, want)
	}
	if _, err := os.Stat(c.File); err != nil {
		t.Errorf("the profile is not where the answer says: %v", err)
	}
	if left, _ := filepath.Glob(filepath.Join(dir, "*.test")); len(left) != 0 {
		t.Errorf("go test left %v in the package's folder", left)
	}

	// The saved profile answers what the capture answered, and the same
	// bytes each time.
	first := owner.Call("profile.top", params{"folder": dir, "id": c.ID})
	again := owner.Call("profile.top", params{"folder": dir, "id": c.ID})
	if a, b := string(first.JSON().Raw("")), string(again.JSON().Raw("")); a != b {
		t.Errorf("the same profile answered\n%s\nand then\n%s", a, b)
	}
	top := first.Decode[topped]("")
	if !slices.Equal(top.Functions, got.Functions) || top.Of != got.Of || top.Measure.Total != got.Measure.Total || top.Answer.State != got.Answer.State || top.Profile.ID != c.ID || top.Profile.Command != c.Command {
		t.Errorf("the saved profile's top is %+v of %d, %+v; want the rows the capture answered, and the same capture named", top.Functions, top.Of, top.Answer)
	}

	if gone := owner.Call("profile.remove", params{"ids": []string{c.ID, "00000000"}}).Decode[removed](""); !slices.Equal(gone.Removed, []string{c.ID}) {
		t.Errorf("removing the profile and one that is not there removed %v", gone.Removed)
	}
	owner.Call("profile.top", params{"folder": dir, "id": c.ID}).AssertCode(api.CodeNotFound)
}

func TestACaptureOfANameNothingHasSaysThatNothingRan(t *testing.T) {
	t.Parallel()
	dir := tree(t, spinning)
	owner := nytetest.New(t).Owner()
	for _, tc := range []struct {
		with params
		why  string
	}{
		{params{"bench": "Nothing"}, ". (the report of go has no benchmark that Nothing matches)"},
		{params{"run": "Nothing"}, ". (no test that Nothing matches ran)"},
	} {
		tc.with["folder"] = dir
		got := owner.Call("profile.capture", tc.with).Decode[topped]("")
		if got.Answer.State != code.Partial || !slices.Contains(unchecked(got.Answer), tc.why) {
			t.Errorf("a capture with %v answered %+v, want it partial with %q", tc.with, got.Answer, tc.why)
		}
	}
}

// The numbers are those go tool pprof prints for the same profile with
// -top, -peek and -list.
func TestASavedProfileListsItsHotFunctionFirstWithWhatCallsItAndItsLines(t *testing.T) {
	t.Parallel()
	dir := tree(t, pproftest.Sources)
	app := nytetest.New(t)
	owner := app.Owner()
	pproftest.Save(t, filepath.Join(app.Home(), "profiles"), dir)
	id := pproftest.ID

	const ms = int64(1_000_000)
	got := owner.Call("profile.top", params{"folder": dir, "id": id}).Decode[topped]("")
	if got.Answer.State != code.Complete || got.Answer.Provider != "go" || got.Of != 10 {
		t.Fatalf("the profile answered %+v with %d of %d rows, want it complete with the functions that have something flat, of 10", got.Answer, len(got.Functions), got.Of)
	}
	rows := []tests.Function{
		{Name: "example.com/spin.Spin", Path: "spin.go", Line: 4, Flat: 1030 * ms, Cum: 1080 * ms},
		{Name: "runtime.asyncPreempt", Path: "runtime/preempt_arm64.s", Line: 6, Flat: 50 * ms, Cum: 50 * ms},
		{Name: "runtime.kevent", Path: "runtime/sys_darwin.go", Line: 420, Flat: 10 * ms, Cum: 10 * ms},
	}
	if !slices.Equal(got.Functions, rows) {
		t.Errorf("the rows are %+v, want %+v: Spin where it begins, relative to the folder, then what else has something flat", got.Functions, rows)
	}
	if m := got.Measure; m.Type != "cpu" || m.Unit != "nanoseconds" || m.Total != 1090*ms || !m.Sampled || m.Samples != 109 || m.Duration == 0 || !slices.Equal(m.Types, []string{"samples", "cpu"}) {
		t.Errorf("the measure is %+v, want 1.09 s of cpu from 109 samples", m)
	}
	if c := got.Profile; c.ID != id || c.Kind != "cpu" || c.Folder != "." || c.Bench != "Spin" || c.File != filepath.Join(app.Home(), "profiles", id, "profile.pprof") {
		t.Errorf("the capture is %+v, want the saved one, of the folder itself", c)
	}
	hot := got.Functions[0]

	byCum := owner.Call("profile.top", params{"folder": dir, "id": id, "cum": true, "all": true}).Decode[topped]("")
	bench := named(byCum.Functions, "example.com/spin.BenchmarkSpin")
	if len(byCum.Functions) != byCum.Of || byCum.Functions[0].Cum != 1080*ms || bench == nil || *bench != (tests.Function{Name: "example.com/spin.BenchmarkSpin", Path: "spin_test.go", Line: 11, Cum: 1080 * ms}) {
		t.Errorf("all the rows by cum are %d of %d, starting %+v, with the benchmark as %+v; want every function, and the benchmark that calls Spin with Spin's time under it", len(byCum.Functions), byCum.Of, byCum.Functions[0], bench)
	}
	counted := owner.Call("profile.top", params{"folder": dir, "id": id, "sample": "samples"}).Decode[topped]("")
	if counted.Measure.Unit != "count" || counted.Measure.Total != 109 || counted.Functions[0].Flat != 103 {
		t.Errorf("the samples measure is %+v with %+v first, want a count that adds up to the 109 samples, 103 of them flat in Spin", counted.Measure, counted.Functions[0])
	}
	owner.Call("profile.top", params{"folder": dir, "id": id, "sample": "alloc_space"}).AssertCode(api.CodeBadRequest)
	owner.Call("profile.top", params{"folder": dir, "id": "00000000"}).AssertCode(api.CodeNotFound)
	owner.Call("profile.top", params{"folder": dir, "id": "../" + id}).AssertCode(api.CodeNotFound)

	type peeked struct {
		Functions []tests.Peek `json:"functions"`
	}
	around := owner.Call("profile.peek", params{"folder": dir, "id": id, "function": "example.com/spin.Spin"}).Decode[peeked]("")
	if len(around.Functions) != 1 || !slices.Equal(around.Functions[0].Callers, []tests.Edge{{Name: "example.com/spin.BenchmarkSpin", Path: "spin_test.go", Line: 11, Value: hot.Cum}}) || !slices.Equal(around.Functions[0].Callees, []tests.Edge{{Name: "runtime.asyncPreempt", Path: "runtime/preempt_arm64.s", Line: 6, Value: 50 * ms}}) {
		t.Errorf("around Spin are %+v, want the benchmark alone as its caller, with all of Spin's cum through it, and what it was preempted in as its callee", around.Functions)
	}
	owner.Call("profile.peek", params{"folder": dir, "id": id, "function": "NothingHasThis"}).AssertCode(api.CodeNotFound)

	type listed struct {
		Functions []tests.Source `json:"functions"`
		Answer    code.Answer    `json:"answer"`
	}
	// A pattern names the functions it matches in part.
	lines := owner.Call("profile.lines", params{"folder": dir, "id": id, "function": `spin\.Sp.n$`}).Decode[listed]("")
	if len(lines.Functions) != 1 || lines.Answer.State != code.Complete {
		t.Fatalf("the lines of Spin are %+v, %+v; want one function, complete", lines.Functions, lines.Answer)
	}
	if want := []tests.SourceLine{{Line: 6, Flat: 90 * ms, Cum: 110 * ms, Text: "for i := range n {"}, {Line: 7, Flat: 940 * ms, Cum: 970 * ms, Text: "total += i % 7"}}; !slices.Equal(lines.Functions[0].Lines, want) {
		t.Errorf("Spin's lines are %+v, want %+v: its flat on the lines of its loop, each with its text", lines.Functions[0].Lines, want)
	}

	// The file is read as it is now, which the answer says when it changed.
	if err := os.WriteFile(filepath.Join(dir, "spin.go"), []byte("// moved down a line\n"+pproftest.Sources["spin.go"]), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.Chtimes(filepath.Join(dir, "spin.go"), time.Time{}, time.Now().Add(time.Hour)); err != nil {
		t.Fatal(err)
	}
	moved := owner.Call("profile.lines", params{"folder": dir, "id": id, "function": "example.com/spin.Spin"}).Decode[listed]("")
	differ(t, "what was not checked once the file changed", unchecked(moved.Answer), []string{"spin.go (it changed after the profile was captured, so its lines may not be the ones measured)"})

	first, rest, _ := strings.Cut(pproftest.Sources["spin.go"], "\n")
	if err := os.WriteFile(filepath.Join(dir, "spin.go"), []byte(first+" // "+strings.Repeat("x", 70<<10)+"\n"+rest), 0o644); err != nil {
		t.Fatal(err)
	}
	below := owner.Call("profile.lines", params{"folder": dir, "id": id, "function": "example.com/spin.Spin"}).Decode[listed]("")
	if got := below.Functions[0].Lines[0].Text; got != "for i := range n {" {
		t.Errorf("a line below one of 70 KB has the text %q, want its own", got)
	}
}

func TestAHeapProfileSaysWhereMemoryWasAllocated(t *testing.T) {
	t.Parallel()
	dir := tree(t, spinning)
	got := nytetest.New(t).Owner().Call("profile.capture", params{"folder": dir, "path": "spin_test.go", "bench": "Words", "benchtime": 2, "kind": "heap", "cum": true}).Decode[topped]("")

	words := named(got.Functions, "example.com/spin.Words")
	if got.Answer.State != code.Complete || words == nil || words.Path != "spin.go" || words.Line != 13 || words.Cum*2 < got.Measure.Total {
		t.Errorf("the heap profile answered %+v with %+v, want Words with most of the bytes under it", got.Answer, got.Functions)
	}
	if m := got.Measure; m.Type != "alloc_space" || m.Unit != "bytes" || !m.Sampled || !slices.Contains(m.Types, "alloc_objects") {
		t.Errorf("the measure is %+v, want the bytes allocated, which go test names as what to show, sampled", m)
	}
	if got.Profile.Kind != "heap" || got.Profile.Benchtime != 2 || !strings.Contains(got.Profile.Command, "-memprofile={tmp}/profile.pprof -bench Words -benchtime=2s -run '^$' .") {
		t.Errorf("the capture is %+v, want go test with -memprofile for the package the file is in, each benchmark run for two seconds", got.Profile)
	}
}

func TestAProfileOfTooFewSamplesAnswersPartialWithoutRowsAndSaysTheRunFailed(t *testing.T) {
	t.Parallel()
	files := map[string]string{"go.mod": spinning["go.mod"], "spin.go": spinning["spin.go"]}
	files["spin_test.go"] = strings.Replace(spinning["spin_test.go"], "Spin(8) != 21", "Spin(8) != 22", 1)
	dir := tree(t, files)
	owner := nytetest.New(t).Owner()

	got := owner.Call("profile.capture", params{"folder": dir, "run": "TestSpin"}).Decode[topped]("")
	if got.Answer.State != code.Partial || len(got.Functions) != 0 || got.Measure.Samples >= 50 || got.Profile == nil {
		t.Fatalf("a profile of a test that is over at once answered %+v with %d rows from %d samples; want partial, with no rows", got.Answer, len(got.Functions), got.Measure.Samples)
	}
	if why := unchecked(got.Answer); len(why) != 1 || !strings.HasPrefix(why[0], fmt.Sprintf(". (the profile was measured from %d sample", got.Measure.Samples)) || !strings.Contains(why[0], "under 50 can't say where it went") {
		t.Errorf("what was not checked is %q, want how few samples there are", why)
	}
	if ran := got.Profile.Ran; ran.Failed != 1 || ran.Counts != (tests.Counts{Failed: 1}) || ran.Exit != 1 {
		t.Errorf("what ran is %+v, want the one test, failed, and the profile kept all the same", ran)
	}
	// The rows are there for whoever asks for them all.
	all := owner.Call("profile.top", params{"folder": dir, "id": got.Profile.ID, "all": true}).Decode[topped]("")
	if all.Answer.State != code.Partial || len(all.Functions) != all.Of {
		t.Errorf("with all, the thin profile answered %+v with %d of %d rows; want every row, still partial", all.Answer, len(all.Functions), all.Of)
	}
}

// scripted is a package in pkg whose tests a declared runner runs: a script
// that writes a report, a profile of 90 samples and the coverage of a.js.
func scripted(t *testing.T, script, report, cover, profile string) (dir string, owner *nytetest.Client) {
	t.Helper()
	costs, err := filepath.Abs("testdata/node.cpuprofile")
	if err != nil {
		t.Fatal(err)
	}
	dir = tree(t, map[string]string{
		"pkg/own.marker": "", "pkg/a.js": "1\n",
		"pkg/run.sh": "cp '" + costs + "' \"$3\"; printf 'SF:a.js\\nDA:1,1\\nend_of_record\\n' > \"$2\"\n" + script,
		".nyte/code.json": fmt.Sprintf(`{"version": 1, "runners": [{"name": "own", "marker": "own.marker", "command": "sh run.sh %[1]s %[2]s %[3]s", "reader": "junit", "report": "%[1]s",
			"cover": {"option": "x", "reader": "lcov", "profile": "%[2]s"}, "profile": {"kinds": [{"kind": "cpu", "option": "x"}], "out": "%[3]s", "reader": "cpuprofile"}}]}`, report, cover, profile),
	})
	owner = nytetest.New(t).Owner()
	owner.Call("workspace.trust", params{"folder": dir, "trusted": true}).AssertOK()
	return dir, owner
}

func TestACaptureOfARunWhoseReportCantBeReadIsPartial(t *testing.T) {
	t.Parallel()
	dir, owner := scripted(t, "echo '<testsuite' > \"$1\"\n", "{tmp}/report.xml", "{tmp}/lcov.info", "{tmp}/a.cpuprofile")
	got := owner.Call("profile.capture", params{"folder": dir, "path": "pkg"}).Decode[topped]("")
	if len(got.Functions) == 0 {
		t.Errorf("the answer %+v has no rows, want those of the profile all the same", got.Answer)
	}
	differ(t, "what was not checked", unchecked(got.Answer), []string{"pkg (the report of own can't be read: XML syntax error on line 2: unexpected EOF; it exited 0)"})
}

func TestTheFilesARowNamesAreFoundWhereItsCommandRan(t *testing.T) {
	t.Parallel()
	dir, owner := scripted(t, "[ -e quiet ] || echo '<testsuite><testcase name=\"adds\"/></testsuite>' > \"$1\"\n", "report.xml", "lcov.info", "a.cpuprofile")

	run := owner.Call("tests.run", params{"folder": dir, "paths": []string{"pkg"}, "cover": true}).Decode[ran]("")
	if run.Answer.State != code.Complete || run.Counts != (tests.Counts{Passed: 1}) || len(run.Coverage) != 1 || run.Coverage[0].Path != "pkg/a.js" {
		t.Errorf("the run answered %+v with %+v and the coverage %+v, want the one test passed, and a.js covered", run.Answer, run.Counts, run.Coverage)
	}
	if got := owner.Call("profile.capture", params{"folder": dir, "path": "pkg"}).Decode[topped]("").Answer; got.State != code.Complete {
		t.Errorf("the capture answered %+v, want it complete", got)
	}

	refused := owner.Call("profile.capture", params{"folder": dir, "path": "pkg", "sample": "alloc_space"}).AssertCode(api.CodeBadRequest).Err()
	saved := owner.Call("profile.saved", params{"folder": dir}).Decode[[]tests.Capture]("profiles")
	if refused == nil || !slices.ContainsFunc(saved, func(c tests.Capture) bool { return strings.Contains(refused.Message, "it is saved as "+c.ID) }) {
		t.Errorf("a capture with a sample its profile lacks is refused with %v, want it to name the profile it saved", refused)
	}

	// A report that was there before the command ran is another run's.
	if err := os.Chtimes(filepath.Join(dir, "pkg", "report.xml"), time.Time{}, time.Now().Add(-time.Minute)); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "pkg", "quiet"), nil, 0o644); err != nil {
		t.Fatal(err)
	}
	stale := owner.Call("tests.run", params{"folder": dir, "paths": []string{"pkg"}}).Decode[ran]("")
	differ(t, "what was not checked of a run that wrote no report", unchecked(stale.Answer), []string{"pkg (the report of own can't be read: it wrote none; it exited 0)"})
}

func TestACaptureOfAPackageThatIsDeclaredWithoutTestsSaysSo(t *testing.T) {
	t.Parallel()
	dir := tree(t, map[string]string{"go.mod": spinning["go.mod"], ".nyte/code.json": `{"version": 1, "untested": ["."]}`})
	owner := nytetest.New(t).Owner()
	owner.Call("workspace.trust", params{"folder": dir, "trusted": true}).AssertOK()
	got := owner.Call("profile.capture", params{"folder": dir}).Decode[topped]("").Answer
	if got.State != code.Unavailable || got.Reason != ".: .nyte/code.json says it has no tests" {
		t.Errorf("the capture answered %+v, want it unavailable, with what the folder declares", got)
	}
}

func TestAProfileIsOfOnePackageAndOfARunnerThatCapturesOne(t *testing.T) {
	t.Parallel()
	files := map[string]string{
		"web/package.json":    `{"scripts": {"test": "vitest --run"}}`,
		"script/package.json": `{"scripts": {"test": "jest"}}`,
		"node/package.json":   `{"scripts": {"test": "node --test"}}`,
		"empty/go.mod":        "module example.com/empty\n\ngo 1.24\n",
		"empty/e.go":          "package empty\n",
	}
	for name, text := range spinning {
		files["go/"+name] = text
	}
	dir := tree(t, files)
	owner := nytetest.New(t).Owner()

	for _, tc := range []struct {
		with params
		want string
	}{
		{params{"path": "go/deep"}, "a profile is captured of one package, and go/deep has 2 folders with tests under it; name one\ngo/deep/a\ngo/deep/b"},
		{params{"path": "."}, "a profile is captured of one package, and . has 5 packages at or under it; name one\nempty go\ngo go\nnode node\nscript script\nweb vitest"},
	} {
		tc.with["folder"] = dir
		refused := owner.Call("profile.capture", tc.with)
		refused.AssertCode(api.CodeBadRequest)
		if said := refused.Err(); said != nil && said.Message != tc.want {
			t.Errorf("a capture with %v was refused with\n%s\nwant\n%s", tc.with, said.Message, tc.want)
		}
	}
	for _, tc := range []struct {
		with params
		want string
	}{
		{params{"path": "web"}, "web: vitest captures no profile: it runs each file as vite rewrites it, so a profile's lines would not be the file's"},
		{params{"path": "script"}, "script: script captures no profile"},
		{params{"path": "node", "kind": "heap"}, "node: node captures no heap profile; it captures cpu"},
		{params{"path": "node", "bench": "x"}, "node: node has no benchmarks to select by name"},
		{params{"path": "go", "kind": "wall"}, "go: go captures no wall profile; it captures cpu, heap, block, mutex"},
		{params{"path": "empty"}, "empty: no file named *_test.go is in it or under it, so go has no tests to profile there"},
		{params{"path": "go/docs"}, "go/docs: no file named *_test.go is in it or under it, so go has no tests to profile there"},
	} {
		tc.with["folder"] = dir
		got := owner.Call("profile.capture", tc.with).Decode[topped]("")
		if got.Answer.State != code.Unavailable || got.Answer.Reason != tc.want || got.Profile != nil {
			t.Errorf("a capture with %v answered %+v, want unavailable:\n%s", tc.with, got.Answer, tc.want)
		}
	}
	owner.Call("profile.capture", params{"folder": dir, "path": "gone"}).AssertCode(api.CodeNotFound)
	owner.Call("profile.capture", params{"folder": dir, "path": "go", "benchtime": 3}).AssertCode(api.CodeBadRequest)

	// A folder with no test of its own stands for the one under it that has
	// some.
	one := owner.Call("profile.capture", params{"folder": dir, "path": "go/deep/a", "all": true}).Decode[topped]("")
	if one.Profile == nil || one.Profile.Paths != "./deep/a" || one.Profile.Folder != "go" || one.Profile.Ran.Counts != (tests.Counts{Passed: 1}) {
		t.Errorf("the folder go/deep/a was profiled as %+v, want go test ./deep/a in go, with its one test", one.Profile)
	}
}

// It isn't parallel: the server finds another go on the PATH that t.Setenv
// sets, one that writes a profile at once.
func TestTheServerKeepsTwentyProfilesAndACaptureSaysWhichItEvicted(t *testing.T) {
	profile, err := filepath.Abs("testdata/go-cpu.pprof")
	if err != nil {
		t.Fatal(err)
	}
	bin := t.TempDir()
	ran := filepath.Join(bin, "ran")
	fake := "#!/bin/sh\necho ran >> '" + ran + "'\nfor arg; do\n  case \"$arg\" in -cpuprofile=*) cp '" + profile + "' \"${arg#-cpuprofile=}\" ;; esac\ndone\n"
	if err := os.WriteFile(filepath.Join(bin, "go"), []byte(fake), 0o700); err != nil {
		t.Fatal(err)
	}
	t.Setenv("PATH", bin+string(os.PathListSeparator)+os.Getenv("PATH"))

	repo := gittest.New(t)
	repo.Write("go.mod", "module example.com/kept\n\ngo 1.24\n")
	repo.Write("k_test.go", "package kept\n")
	repo.Commit("a module")
	dir, err := filepath.EvalSymlinks(repo.Dir)
	if err != nil {
		t.Fatal(err)
	}
	app := nytetest.New(t)
	owner := app.Owner()

	var ids []string
	for i := range 22 {
		got := owner.Call("profile.capture", params{"folder": dir}).Decode[topped]("")
		if got.Answer.State != code.Complete || got.Measure.Samples != 90 || got.Profile == nil {
			t.Fatalf("capture %d answered %+v", i, got.Answer)
		}
		ids = append(ids, got.Profile.ID)
		// The twenty-first puts the first out, and the next the second.
		var want []string
		if i >= 20 {
			want = []string{ids[i-20]}
		}
		if !slices.Equal(got.Evicted, want) {
			t.Errorf("capture %d evicted %v, want %v", i, got.Evicted, want)
		}
		if i == 0 && !regexp.MustCompile(`^[0-9a-f]{10}$`).MatchString(got.Profile.Tree) {
			t.Errorf("the capture's tree is %q, want the commit the folder is at", got.Profile.Tree)
		}
	}
	type kept struct {
		Profiles []tests.Capture `json:"profiles"`
		Bytes    int64           `json:"bytes"`
	}
	saved := owner.Call("profile.saved", params{"folder": dir}).Decode[kept]("")
	var listed []string
	for _, c := range saved.Profiles {
		listed = append(listed, c.ID)
	}
	if !slices.Equal(listed, ids[2:]) || saved.Bytes != 20*saved.Profiles[0].Bytes {
		t.Errorf("the server keeps %v, %d bytes; want the last twenty, oldest first", listed, saved.Bytes)
	}
	if held, _ := os.ReadDir(filepath.Join(app.Home(), "profiles")); len(held) != 20 {
		t.Errorf("the folder of profiles holds %d, want twenty", len(held))
	}
	owner.Call("profile.top", params{"folder": dir, "id": ids[0]}).AssertCode(api.CodeNotFound)

	// An answer from a saved profile runs nothing: go ran once for each
	// capture, and no more for these.
	owner.Call("profile.top", params{"folder": dir, "id": ids[21]}).AssertOK()
	owner.Call("profile.peek", params{"folder": dir, "id": ids[21], "function": "example.com/hot.Sum"}).AssertOK()
	owner.Call("profile.lines", params{"folder": dir, "id": ids[21], "function": "example.com/hot.Sum"}).AssertOK()
	if runs, err := os.ReadFile(ran); err != nil || strings.Count(string(runs), "\n") != 22 {
		t.Errorf("go ran %d times (%v), want once for each of the 22 captures", strings.Count(string(runs), "\n"), err)
	}

	// A file git tracks that has changes is said with the commit.
	repo.Write("go.mod", "module example.com/kept\n\ngo 1.25\n")
	dirty := owner.Call("profile.capture", params{"folder": dir}).Decode[topped]("")
	if !regexp.MustCompile(`^[0-9a-f]{10}-dirty$`).MatchString(dirty.Profile.Tree) {
		t.Errorf("the capture's tree is %q once a tracked file changed, want the commit and -dirty", dirty.Profile.Tree)
	}

	if gone := owner.Call("profile.remove", params{"all": true}).Decode[removed](""); len(gone.Removed) != 20 {
		t.Errorf("removing every profile removed %d, want twenty", len(gone.Removed))
	}
	if held, _ := os.ReadDir(filepath.Join(app.Home(), "profiles")); len(held) != 0 {
		t.Errorf("the folder of profiles holds %v after all were removed", held)
	}
}
