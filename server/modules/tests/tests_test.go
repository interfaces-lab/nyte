package tests_test

import (
	"bufio"
	"fmt"
	"os"
	"path/filepath"
	"reflect"
	"regexp"
	"runtime"
	"slices"
	"strconv"
	"strings"
	"syscall"
	"testing"
	"time"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/internal/gittest"
	"github.com/interfaces-lab/nyte/server/internal/nytetest"
	"github.com/interfaces-lab/nyte/server/modules/code"
	"github.com/interfaces-lab/nyte/server/modules/tests"
)

type params = nytetest.Params

type ran struct {
	Failures  []tests.Failure `json:"failures"`
	Tests     []tests.Listed  `json:"tests"`
	Counts    tests.Counts    `json:"counts"`
	Runs      []tests.Run     `json:"runs"`
	Unserved  []string        `json:"unserved"`
	Coverage  []tests.Covered `json:"coverage"`
	Uncovered []tests.Range   `json:"uncovered"`
	Answer    code.Answer     `json:"answer"`
}

func tree(t *testing.T, files map[string]string) string {
	t.Helper()
	dir, err := filepath.EvalSymlinks(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	for name, text := range files {
		file := filepath.Join(dir, name)
		if err := os.MkdirAll(filepath.Dir(file), 0o755); err != nil {
			t.Fatal(err)
		}
		mode := os.FileMode(0o644)
		if strings.Contains(name, "/.bin/") {
			mode = 0o755
		}
		if err := os.WriteFile(file, []byte(text), mode); err != nil {
			t.Fatal(err)
		}
	}
	return dir
}

// module is a Go module of two packages: one test of its own fails, one
// passes and one is skipped, and the package in sub passes.
var module = map[string]string{
	"go.mod":        "module example.com/shop\n\ngo 1.24\n",
	"price.go":      "package shop\n\nfunc Total(price, discount int) int {\n\tif discount > price {\n\t\treturn 0\n\t}\n\treturn price + discount\n}\n",
	"price_test.go": "package shop\n\nimport \"testing\"\n\nfunc TestTotal(t *testing.T) {\n\tif got := Total(100, 10); got != 90 {\n\t\tt.Errorf(\"Total(100, 10) = %d\\nwant 90\", got)\n\t}\n}\n\nfunc TestFree(t *testing.T) {\n\tfor _, discount := range []int{200, 300} {\n\t\tt.Run(strconv.Itoa(discount), func(t *testing.T) {})\n\t}\n}\n\nfunc TestLater(t *testing.T) { t.Skip(\"not yet\") }\n",
	"sub/s.go":      "package sub\n\nfunc One() int { return 1 }\n",
	"sub/s_test.go": "package sub\n\nimport \"testing\"\n\nfunc TestOne(t *testing.T) {\n\tif One() != 1 {\n\t\tt.Fatal(\"no\")\n\t}\n}\n",
}

func rows(failures []tests.Failure) []string {
	lines := make([]string, len(failures))
	for i, f := range failures {
		lines[i] = fmt.Sprintf("%s %s:%d:%d %s: %s", f.Kind, f.Path, f.Line, f.Column, f.Name, f.Message)
	}
	return lines
}

func unchecked(a code.Answer) []string {
	lines := make([]string, len(a.Unchecked))
	for i, gap := range a.Unchecked {
		lines[i] = gap.What + " (" + gap.Why + ")"
	}
	return lines
}

func differ(t *testing.T, what string, got, want []string) {
	t.Helper()
	if !slices.Equal(got, want) {
		t.Errorf("%s:\n%s\nwant\n%s", what, strings.Join(got, "\n"), strings.Join(want, "\n"))
	}
}

var elapsed = regexp.MustCompile(`"elapsed_ms":\d+`)

func TestAFailedGoTestIsARowWithItsPlaceAndMessageAndTheOthersAreCounted(t *testing.T) {
	t.Parallel()
	files := map[string]string{}
	for name, text := range module {
		files[name] = strings.Replace(text, "import \"testing\"\n\nfunc TestTotal", "import (\n\t\"strconv\"\n\t\"testing\"\n)\n\nfunc TestTotal", 1)
	}
	dir := tree(t, files)
	owner := nytetest.New(t).Owner()

	first := owner.Call("tests.run", params{"folder": dir, "fresh": true, "list": []string{"skipped"}})
	got := first.Decode[ran]("")
	differ(t, "the failures", rows(got.Failures), []string{"test price_test.go:10:0 TestTotal: Total(100, 10) = 110\n    want 90"})
	if got.Counts != (tests.Counts{Passed: 3, Failed: 1, Skipped: 1}) {
		t.Errorf("the counts are %+v, want the two cases of TestFree and TestOne passed, TestTotal failed and TestLater skipped", got.Counts)
	}
	if len(got.Tests) != 1 || got.Tests[0] != (tests.Listed{Suite: ".", Name: "TestLater", Outcome: tests.Skipped}) {
		t.Errorf("the tests listed are %+v, want the one skipped", got.Tests)
	}
	if len(got.Runs) != 1 {
		t.Fatalf("there are %d runs, want one for the module", len(got.Runs))
	}
	run := got.Runs[0]
	if run.Runner != "go" || run.Folder != "." || run.Command != "go test -json -count=1 ./..." || run.Paths != "./..." || run.Reader != "go-test-json" || run.Exit != 1 || run.Output != "" {
		t.Errorf("the run is %+v, want go test -json -count=1 ./... in the folder, read as go-test-json, with exit code 1 and no output", run)
	}
	if want := []tests.Suite{{Name: ".", Counts: tests.Counts{Passed: 2, Failed: 1, Skipped: 1}}, {Name: "sub", Counts: tests.Counts{Passed: 1}}}; !slices.Equal(run.Suites, want) {
		t.Errorf("the suites are %+v, want %+v", run.Suites, want)
	}
	if got.Answer.State != code.Complete || got.Answer.Provider != "go" || got.Answer.Checked != "5 tests" || got.Answer.Unchecked != nil {
		t.Errorf("the answer ends %+v, want it complete: a test that failed is a row, not something unchecked", got.Answer)
	}

	again := owner.Call("tests.run", params{"folder": dir, "fresh": true, "list": []string{"skipped"}})
	if a, b := elapsed.ReplaceAllString(string(first.JSON().Raw("")), ""), elapsed.ReplaceAllString(string(again.JSON().Raw("")), ""); a != b {
		t.Errorf("the same tests answered\n%s\nand then\n%s", a, b)
	}

	// Without fresh, go test answers the second call from its cache, and the
	// run says for which suites.
	owner.Call("tests.run", params{"folder": dir, "paths": []string{"sub"}}).AssertOK()
	cached := owner.Call("tests.run", params{"folder": dir, "paths": []string{"sub"}}).Decode[ran]("")
	if len(cached.Runs) != 1 || cached.Runs[0].Command != "go test -json ./sub/..." || !slices.Equal(cached.Runs[0].Suites, []tests.Suite{{Name: "sub", Counts: tests.Counts{Passed: 1}, Cached: true}}) {
		t.Errorf("the folder sub ran again as %+v, want go test -json ./sub/... with its one suite from the cache", cached.Runs)
	}
}

func TestAPathRunsThePackageItIsInForThatPathAndNothingElse(t *testing.T) {
	t.Parallel()
	dir := tree(t, module)
	owner := nytetest.New(t).Owner()

	// go test runs no less than a package, so a file runs the package in its
	// folder, and the run says so.
	file := owner.Call("tests.run", params{"folder": dir, "paths": []string{"sub/s_test.go"}}).Decode[ran]("")
	if len(file.Runs) != 1 || file.Runs[0].Paths != "./sub" || !slices.Equal(file.Runs[0].Wider, []tests.Wider{{Path: "sub/s_test.go", Ran: "the package in its folder"}}) {
		t.Errorf("the file sub/s_test.go ran %+v, want ./sub, and wider saying that is its package", file.Runs)
	}
	if file.Counts != (tests.Counts{Passed: 1}) || file.Answer.State != code.Complete {
		t.Errorf("the file's tests are %+v, %+v; want the one test of sub, passed", file.Counts, file.Answer)
	}

	// The module's own package does not build with its tests, and sub is not
	// in it: the folder's tests pass.
	named := owner.Call("tests.run", params{"folder": dir, "run": "TestFree/2.0"}).Decode[ran]("")
	if len(named.Runs) != 1 || named.Runs[0].Command != "go test -json -run TestFree/2.0 ./..." {
		t.Errorf("the tests named TestFree/2.0 ran as %+v, want -run TestFree/2.0", named.Runs)
	}
	differ(t, "the failures of a module whose tests do not build", rows(named.Failures), []string{"build price_test.go:13:9 : undefined: strconv"})
}

func TestAFileInAPackageOfTwoRunnersIsRunByTheOneItIsFor(t *testing.T) {
	t.Parallel()
	dir := tree(t, map[string]string{
		"go.mod":        "module example.com/both\n\ngo 1.24\n",
		"package.json":  `{"scripts": {"test": "echo ran; exit 1"}}`,
		"both.go":       "package both\n",
		"both_test.go":  "package both\n\nimport \"testing\"\n\nfunc TestBoth(t *testing.T) {}\n",
		"both.test.mjs": "",
	})
	owner := nytetest.New(t).Owner()
	for file, runner := range map[string]string{"both_test.go": "go", "both.go": "go", "both.test.mjs": "script"} {
		got := owner.Call("tests.run", params{"folder": dir, "paths": []string{file}}).Decode[ran]("")
		if len(got.Runs) != 1 || got.Runs[0].Runner != runner || runner == "go" && got.Answer.State != code.Complete {
			t.Errorf("%s ran %+v and answered %+v, want %s alone", file, got.Runs, got.Answer, runner)
		}
	}
	if got := owner.Call("tests.run", params{"folder": dir}).Decode[ran](""); len(got.Runs) != 2 {
		t.Errorf("the folder ran %+v, want both", got.Runs)
	}
}

func TestAFailureIsPlacedAndExplainedWhenItsTestSaysLittleOrMuch(t *testing.T) {
	t.Parallel()
	dir := tree(t, map[string]string{
		"go.mod":            "module example.com/odd\n\ngo 1.24\n",
		"out/out_test.go":   "package out\n\nimport (\n\t\"os\"\n\t\"testing\"\n)\n\nfunc TestOut(t *testing.T) { os.Exit(4) }\n",
		"loud/loud_test.go": "package loud\n\nimport (\n\t\"fmt\"\n\t\"testing\"\n)\n\nfunc TestLoud(t *testing.T) {\n\tfmt.Println(\"printed first\")\n\tt.Error(\"case three\")\n}\n",
	})
	got := nytetest.New(t).Owner().Call("tests.run", params{"folder": dir}).Decode[ran]("")
	differ(t, "the failures", rows(got.Failures), []string{
		"test loud/loud_test.go:10:0 TestLoud: printed first\ncase three",
		"test out/out_test.go:8:0 TestOut: the process ended while the test ran, as os.Exit ends it",
	})
	if len(got.Failures) == 2 && (got.Failures[0].Error != "case three" || got.Failures[1].Error != "") {
		t.Errorf("the errors are %q and %q, want the line reported after what was printed, and none where the message is it", got.Failures[0].Error, got.Failures[1].Error)
	}
}

func TestTheRowsOfAModuleWhoseTestsDoNotBuildAreTheCompilersErrors(t *testing.T) {
	t.Parallel()
	dir := tree(t, map[string]string{
		"go.mod":       "module example.com/broken\n\ngo 1.24\n",
		"a.go":         "package broken\n\nfunc Add(a, b int) int { return a + missing }\n",
		"a_test.go":    "package broken\n\nimport \"testing\"\n\nfunc TestAdd(t *testing.T) {\n\tvar s string = Add(1, 2)\n\t_ = s\n}\n",
		"ok/o_test.go": "package ok\n\nimport \"testing\"\n\nfunc TestFine(t *testing.T) {}\n",
	})
	got := nytetest.New(t).Owner().Call("tests.run", params{"folder": dir}).Decode[ran]("")

	differ(t, "the failures", rows(got.Failures), []string{
		"build a.go:3:37 : undefined: missing",
		"build a_test.go:6:17 : cannot use Add(1, 2) (value of type int) as string value in variable declaration",
	})
	if got.Counts != (tests.Counts{Passed: 1}) || got.Answer.State != code.Complete {
		t.Errorf("the counts are %+v and the answer %+v; want the test of ok passed, no test failed, and the answer complete", got.Counts, got.Answer)
	}
}

func TestATestScriptNoRowReadsRunsAsWrittenAndAnswersPartialWithItsExitCodeAndOutput(t *testing.T) {
	t.Parallel()
	dir := tree(t, map[string]string{
		"app/package.json":      `{"scripts": {"test": "echo checking; echo \"at $PWD\" >&2; exit 7"}}`,
		"app/docs/package.json": `{"name": "docs"}`,
		"notes/readme.md":       "nothing to run\n",
	})
	app := nytetest.New(t)
	owner := app.Owner()

	got := owner.Call("tests.run", params{"folder": dir, "paths": []string{"app"}}).Decode[ran]("")
	if len(got.Runs) != 1 {
		t.Fatalf("there are %d runs, want one for the script", len(got.Runs))
	}
	run := got.Runs[0]
	if run.Runner != "script" || run.Folder != "app" || run.Reader != "" || run.Exit != 7 || run.Output != "checking\nat "+filepath.Join(dir, "app") {
		t.Errorf("the run is %+v, want the script run in app as written, with its exit code 7 and what it printed", run)
	}
	differ(t, "what was not checked", unchecked(got.Answer), []string{"app (no reader for what script prints; it exited 7)"})
	if got.Answer.State != code.Partial || len(got.Failures) != 0 || !slices.Equal(got.Unserved, []string{"app/docs"}) {
		t.Errorf("the answer is %+v with %d failures and %q unserved; want it partial, with no row, and app/docs named as a package no row serves", got.Answer, len(got.Failures), got.Unserved)
	}

	// A file of the package runs the script too, which runs no less.
	inside := owner.Call("tests.run", params{"folder": dir, "paths": []string{"app/docs"}}).Decode[ran]("")
	if inside.Answer.State != code.Unavailable || len(inside.Runs) != 0 || !strings.HasPrefix(inside.Answer.Reason, "app/docs: no test runner serves it") {
		t.Errorf("a package with no test script answers %+v with %d runs, want unavailable: the script above it is another package's", inside.Answer, len(inside.Runs))
	}

	none := owner.Call("tests.run", params{"folder": dir, "paths": []string{"notes"}}).Decode[ran]("")
	if none.Answer.State != code.Unavailable || !strings.HasPrefix(none.Answer.Reason, "notes: no test runner serves it") {
		t.Errorf("a folder no runner serves answers %+v, want unavailable with that as the reason", none.Answer)
	}
	owner.Call("tests.run", params{"folder": dir, "paths": []string{"gone"}}).AssertCode(api.CodeNotFound)
	owner.Call("tests.run", params{"folder": dir, "paths": []string{"../elsewhere"}}).AssertCode(api.CodeBadRequest)

	// A script can't select tests by name or measure coverage, so asked for
	// either it is not run.
	for _, with := range []params{{"run": "one"}, {"cover": true}} {
		with["folder"], with["paths"] = dir, []string{"app"}
		refused := owner.Call("tests.run", with).Decode[ran]("")
		if refused.Answer.State != code.Unavailable || len(refused.Runs) != 0 {
			t.Errorf("the script asked with %v answers %+v with %d runs, want unavailable and nothing run", with, refused.Answer, len(refused.Runs))
		}
	}
}

func TestAScriptAbovePackagesThatRanIsLeftOutAndNamed(t *testing.T) {
	t.Parallel()
	dir := tree(t, map[string]string{
		"package.json":   `{"scripts": {"test": "turbo test"}}`,
		"lib/go.mod":     "module example.com/lib\n\ngo 1.24\n",
		"lib/l_test.go":  "package lib\n\nimport \"testing\"\n\nfunc TestL(t *testing.T) {}\n",
		"lib/deep/d.txt": "",
	})
	owner := nytetest.New(t).Owner()

	got := owner.Call("tests.run", params{"folder": dir}).Decode[ran]("")
	if len(got.Runs) != 1 || got.Runs[0].Runner != "go" || got.Runs[0].Folder != "lib" || got.Counts != (tests.Counts{Passed: 1}) {
		t.Errorf("the folder ran %+v, want the module in lib alone", got.Runs)
	}
	differ(t, "what was not checked", unchecked(got.Answer), []string{". (its test script is not one a runner's row reads, and the 1 package under it ran instead)"})

	// A folder of the module is the module's, not the script's above it.
	deep := owner.Call("tests.run", params{"folder": dir, "paths": []string{"lib/deep"}}).Decode[ran]("")
	if len(deep.Runs) != 1 || deep.Runs[0].Command != "go test -json ./deep/..." || deep.Answer.State != code.Partial {
		t.Errorf("a folder of the module ran %+v and answered %+v, want go test ./deep/... alone", deep.Runs, deep.Answer)
	}
}

func TestAPackageThatDeclaresTestsNoRowCanRunMakesTheAnswerPartial(t *testing.T) {
	t.Parallel()
	dir := tree(t, map[string]string{
		"go.mod":             module["go.mod"],
		"s.go":               "package shop\n",
		"none/package.json":  `{"name": "none", "scripts": {"build": "tsc"}}`,
		"blank/package.json": `{"scripts": {"test": " "}}`,
		"list/package.json":  `{"scripts": {"test": ["one", "two"]}}`,
		"torn/package.json":  `{"scripts": {"test": "vitest --run"`,
		"php/composer.json":  `{"scripts": {"test": "pest"}}`,
		"bare/composer.json": `{}`,
		".nyte/code.json":    `{"version": 1, "runners": [{"name": "phpunit", "marker": "composer.json", "field": "/scripts/test", "matches": "phpunit", "command": "phpunit"}]}`,
	})
	owner := nytetest.New(t).Owner()
	owner.Call("workspace.trust", params{"folder": dir, "trusted": true}).AssertOK()

	got := owner.Call("tests.run", params{"folder": dir}).Decode[ran]("")
	differ(t, "the packages that declare no tests", got.Unserved, []string{"bare", "blank", "none"})
	differ(t, "the packages whose tests did not run", unchecked(got.Answer), []string{
		"list (its package.json has tests at /scripts/test that are not written as text, and no runner's row reads them)",
		"php (its composer.json has tests at /scripts/test that no runner's row matches)",
		"torn (its package.json can't be read as JSON)",
	})
	if got.Answer.State != code.Partial {
		t.Errorf("the answer is %+v, want it partial", got.Answer)
	}
	// Asked for alone, it is said of the package itself, and the module it is
	// inside runs for the folder.
	if one := owner.Call("tests.run", params{"folder": dir, "paths": []string{"php"}}).Decode[ran](""); one.Answer.State != code.Partial || !slices.Contains(unchecked(one.Answer), "php (its composer.json has tests at /scripts/test that no runner's row matches)") {
		t.Errorf("that package alone answers %+v, want it partial, and why it did not run", one.Answer)
	}
}

func TestAFolderGitIgnoresRunsWhenItIsAskedForAndNotWhenTheFolderAboveItIs(t *testing.T) {
	t.Parallel()
	repo := gittest.New(t)
	repo.Write(".gitignore", "lab/\n")
	repo.Write("lab/package.json", `{"scripts": {"test": "echo the lab"}}`)
	repo.Write("app/package.json", `{"scripts": {"test": "echo the app"}}`)
	dir, err := filepath.EvalSymlinks(repo.Dir)
	if err != nil {
		t.Fatal(err)
	}
	owner := nytetest.New(t).Owner()

	asked := owner.Call("tests.run", params{"folder": dir, "paths": []string{"lab"}}).Decode[ran]("")
	if len(asked.Runs) != 1 || asked.Runs[0].Folder != "lab" || asked.Runs[0].Output != "the lab" {
		t.Errorf("the ignored folder, asked for, ran %+v; want its own script", asked.Runs)
	}
	above := owner.Call("tests.run", params{"folder": dir}).Decode[ran]("")
	if len(above.Runs) != 1 || above.Runs[0].Folder != "app" {
		t.Errorf("the folder above ran %+v, want the package git does not ignore alone", above.Runs)
	}
}

// vitest stands in for the runner: it writes the report the row asks for,
// with one test that failed in the file it was asked to run.
const vitest = `#!/bin/sh
for arg; do
  case "$arg" in --outputFile=*) out="${arg#--outputFile=}" ;; esac
  last="$arg"
done
cat > "$out" <<XML
<testsuites name="vitest tests"><testsuite name="$last"><testcase classname="$last" name="adds"><failure message="expected 3 to be 4">AssertionError: expected 3 to be 4
 ❯ $last:3:5</failure></testcase><testcase classname="$last" name="fine"/></testsuite></testsuites>
XML
exit 1
`

func TestAFolderReachedByALinkHasItsFilesNamedInIt(t *testing.T) {
	t.Parallel()
	dir := tree(t, map[string]string{
		"package.json":             `{"scripts": {"test": "vitest --run"}}`,
		"node_modules/.bin/vitest": strings.ReplaceAll(vitest, "$last", "$(pwd -P)/$last"),
		"src/calc.test.ts":         "one\ntwo\nthree\n",
	})
	link := filepath.Join(t.TempDir(), "link")
	if err := os.Symlink(dir, link); err != nil {
		t.Fatal(err)
	}
	got := nytetest.New(t).Owner().Call("tests.run", params{"folder": link, "paths": []string{"src/calc.test.ts"}}).Decode[ran]("")
	if len(got.Failures) != 1 || got.Failures[0].Path != "src/calc.test.ts" || got.Failures[0].Suite != "src/calc.test.ts" || got.Failures[0].Line != 3 {
		t.Errorf("the failures are %+v, want the one at line 3 of src/calc.test.ts", got.Failures)
	}
}

func TestARowsCommandIsFoundInThePackagesProgramsAndItsReportIsReadFromTheFileItNames(t *testing.T) {
	t.Parallel()
	dir := tree(t, map[string]string{
		"web/package.json":             `{"scripts": {"test": "vitest --run"}}`,
		"web/node_modules/.bin/vitest": vitest,
		"web/src/calc.test.ts":         "one\ntwo\nthree\n",
		"bare/package.json":            `{"scripts": {"test": "vitest --run"}}`,
	})
	owner := nytetest.New(t).Owner()

	got := owner.Call("tests.run", params{"folder": dir, "paths": []string{"web/src/calc.test.ts"}}).Decode[ran]("")
	differ(t, "the failures", rows(got.Failures), []string{"test web/src/calc.test.ts:3:5 adds: AssertionError: expected 3 to be 4\n ❯ src/calc.test.ts:3:5"})
	if len(got.Runs) != 1 || got.Runs[0].Command != "vitest --run --reporter=junit --outputFile={tmp}/junit.xml src/calc.test.ts" || got.Runs[0].Reader != "junit" {
		t.Errorf("the run is %+v, want vitest with the reporter that writes JUnit to a file, for the one file", got.Runs)
	}
	if got.Counts != (tests.Counts{Passed: 1, Failed: 1}) || got.Answer.State != code.Complete {
		t.Errorf("the counts are %+v and the answer %+v, want one passed, one failed and the answer complete", got.Counts, got.Answer)
	}

	// vitest measures coverage with a package that is not installed here.
	covered := owner.Call("tests.run", params{"folder": dir, "paths": []string{"web"}, "cover": true}).Decode[ran]("")
	if covered.Answer.State != code.Unavailable || !strings.Contains(covered.Answer.Reason, "@vitest/coverage-v8") {
		t.Errorf("coverage without vitest's provider answers %+v, want unavailable and what it needs", covered.Answer)
	}
	missing := owner.Call("tests.run", params{"folder": dir, "paths": []string{"bare"}}).Decode[ran]("")
	if missing.Answer.State != code.Unavailable || missing.Answer.Reason != "bare: vitest is not installed: it is not on the PATH of the Nyte server" {
		t.Errorf("a package whose runner is not installed answers %+v, want unavailable and that vitest is not installed", missing.Answer)
	}
}

func TestCoverCountsTheStatementsTheTestsRanAndUncoveredListsTheLinesTheyDidNot(t *testing.T) {
	t.Parallel()
	files := map[string]string{"price_test.go": "package shop\n\nimport \"testing\"\n\nfunc TestTotal(t *testing.T) {\n\tif got := Total(100, 10); got != 110 {\n\t\tt.Fatal(got)\n\t}\n}\n"}
	for _, name := range []string{"go.mod", "price.go", "sub/s.go"} {
		files[name] = module[name]
	}
	dir := tree(t, files)
	owner := nytetest.New(t).Owner()

	got := owner.Call("tests.run", params{"folder": dir, "cover": true}).Decode[ran]("")
	if want := []tests.Covered{{Path: "price.go", Covered: 2, Total: 3, Unit: "statements"}, {Path: "sub/s.go", Covered: 0, Total: 1, Unit: "statements"}}; !reflect.DeepEqual(got.Coverage, want) {
		t.Errorf("the coverage is %+v, want %+v", got.Coverage, want)
	}
	if got.Uncovered != nil || got.Answer.State != code.Complete {
		t.Errorf("without a file named, the lines not run are %+v and the answer %+v", got.Uncovered, got.Answer)
	}

	// With no paths, the tests of the file's folder run.
	lines := owner.Call("tests.run", params{"folder": dir, "uncovered": "price.go"}).Decode[ran]("")
	if !slices.Equal(lines.Uncovered, []tests.Range{{Line: 5, End: 5}}) || len(lines.Runs) != 1 || lines.Runs[0].Command != "go test -json -coverprofile={tmp}/cover.out ./..." {
		t.Errorf("the lines of price.go no test ran are %+v after %+v, want line 5", lines.Uncovered, lines.Runs)
	}
	other := owner.Call("tests.run", params{"folder": dir, "uncovered": "sub/s.go", "paths": []string{"price_test.go"}}).Decode[ran]("")
	differ(t, "what was not checked for a file the run did not measure", unchecked(other.Answer), []string{"sub/s.go (no run measured its coverage)"})
}

func TestASuiteThatPanicsWritesNoCoverageAndTheAnswerSaysSo(t *testing.T) {
	t.Parallel()
	files := map[string]string{"price_test.go": "package shop\n\nimport \"testing\"\n\nfunc TestTotal(t *testing.T) {\n\tif Total(100, 10) == 110 {\n\t\tpanic(\"no\")\n\t}\n}\n"}
	for _, name := range []string{"go.mod", "price.go", "sub/s.go", "sub/s_test.go"} {
		files[name] = module[name]
	}
	dir := tree(t, files)
	owner := nytetest.New(t).Owner()

	why := "go wrote no coverage of its tests, which did not run to their end"
	got := owner.Call("tests.run", params{"folder": dir, "cover": true}).Decode[ran]("")
	differ(t, "what was not checked", unchecked(got.Answer), []string{". (" + why + ")"})
	if want := []tests.Covered{{Path: "sub/s.go", Covered: 1, Total: 1, Unit: "statements"}}; !reflect.DeepEqual(got.Coverage, want) || got.Answer.State != code.Partial || len(got.Failures) != 1 {
		t.Errorf("the coverage is %+v with %d failures and the answer %+v, want only what sub has, the panic, and the answer partial", got.Coverage, len(got.Failures), got.Answer)
	}
	lines := owner.Call("tests.run", params{"folder": dir, "uncovered": "price.go"}).Decode[ran]("")
	differ(t, "what was not checked of one file", unchecked(lines.Answer), []string{". (" + why + ")", "price.go (no run measured its coverage)"})
	if plain := owner.Call("tests.run", params{"folder": dir}).Decode[ran](""); plain.Answer.State != code.Complete {
		t.Errorf("without coverage asked for, the answer is %+v, want it complete", plain.Answer)
	}
}

func TestANameNoTestThatRanHasIsNotAnsweredAsPassed(t *testing.T) {
	t.Parallel()
	files := map[string]string{}
	for name, text := range module {
		files[name] = strings.Replace(text, "import \"testing\"\n\nfunc TestTotal", "import (\n\t\"strconv\"\n\t\"testing\"\n)\n\nfunc TestTotal", 1)
	}
	dir := tree(t, files)
	owner := nytetest.New(t).Owner()
	run := func(name string, paths ...string) ran {
		t.Helper()
		return owner.Call("tests.run", params{"folder": dir, "run": name, "paths": paths}).Decode[ran]("")
	}

	if got := run("TestTotla"); got.Answer.State != code.Partial || got.Counts != (tests.Counts{}) {
		t.Errorf("a name no test has answers %+v, want partial", got)
	} else {
		differ(t, "what was not checked for a name no test has", unchecked(got.Answer), []string{". (no test that TestTotla matches ran)"})
	}
	// A test that has the name and was skipped did not run either.
	differ(t, "what was not checked for a test that is skipped", unchecked(run("TestLater").Answer), []string{". (no test that TestLater matches ran)"})
	differ(t, "what was not checked in two paths", unchecked(run("TestFree", "sub", "sub/s_test.go").Answer), []string{"sub (no test that TestFree matches ran)", "sub/s_test.go (no test that TestFree matches ran)"})
	// One that ran is enough, wherever it is, and a failure is a test that ran.
	for _, name := range []string{"TestOne", "TestTotal"} {
		if got := run(name); got.Answer.State != code.Complete {
			t.Errorf("--run %s answers %+v, want it complete", name, got.Answer)
		}
	}
	// With no name asked for, a package with no tests has run all it has.
	if got := owner.Call("tests.run", params{"folder": tree(t, map[string]string{"go.mod": module["go.mod"], "price.go": module["price.go"]})}).Decode[ran](""); got.Answer.State != code.Complete {
		t.Errorf("a package with no tests answers %+v, want it complete", got.Answer)
	}

	// node --test names a file it picked no test in as a test that passed.
	dir = tree(t, map[string]string{
		"own.marker": "", "a.test.js": "",
		"run.sh":          "printf 'TAP version 13\\nok 1 - adds\\nok 2 - a.test.js\\n' > \"$1\"\n",
		".nyte/code.json": `{"version": 1, "runners": [{"name": "own", "marker": "own.marker", "command": "sh run.sh {tmp}/report.tap {run}", "run": "{pattern}", "reader": "tap", "report": "{tmp}/report.tap"}]}`,
	})
	owner.Call("workspace.trust", params{"folder": dir, "trusted": true}).AssertOK()
	if got := run("adds"); got.Counts != (tests.Counts{Passed: 1}) || got.Runs[0].Counts != got.Counts {
		t.Errorf("a name one test has counts %+v and in its run %+v, want that test alone in both", got.Counts, got.Runs[0].Counts)
	}
}

// waiting is a test script that starts a process, writes that process's ID
// and the script's to a FIFO, and waits.
func waiting(t *testing.T) (dir, fifo string) {
	t.Helper()
	fifo = filepath.Join(t.TempDir(), "started")
	if err := syscall.Mkfifo(fifo, 0o600); err != nil {
		t.Fatal(err)
	}
	return tree(t, map[string]string{
		"package.json": `{"scripts": {"test": "echo began; sleep 600 & echo $! $$ > '` + fifo + `'; wait"}}`,
	}), fifo
}

func started(t *testing.T, fifo string) []int {
	t.Helper()
	// Opened to write as well, it does not wait for the end of what was
	// written, which macOS may never tell of.
	from, err := os.OpenFile(fifo, os.O_RDWR, 0)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = from.Close() }()
	said, err := bufio.NewReader(from).ReadString('\n')
	if err != nil {
		t.Fatal(err)
	}
	var pids []int
	for field := range strings.FieldsSeq(said) {
		pid, _ := strconv.Atoi(field)
		pids = append(pids, pid)
	}
	if len(pids) != 2 || syscall.Kill(pids[0], 0) != nil || syscall.Kill(pids[1], 0) != nil {
		t.Fatalf("the script wrote %q, want the IDs of two processes that run", said)
	}
	return pids
}

func TestATimeoutEndsEverythingTheTestsStartedAndAnswersPartialWithWhatWasPrinted(t *testing.T) {
	t.Parallel()
	dir, fifo := waiting(t)
	app := nytetest.New(t)

	running := app.Owner().Watch("tests.run", params{"folder": dir, "timeout": 7})
	pids := started(t, fifo)
	app.Clock().Pass(7 * time.Second)
	got := running.End().Decode[ran]("")

	gone(t, app, "tests.run", pids)
	if len(got.Runs) != 1 || !got.Runs[0].Stopped || got.Runs[0].Output != "began" {
		t.Errorf("the run is %+v, want it stopped, with what it printed until then", got.Runs)
	}
	differ(t, "what was not checked", unchecked(got.Answer), []string{". (script timed out after 7 s)"})
	if got.Answer.State != code.Partial {
		t.Errorf("the answer is %+v, want partial", got.Answer)
	}
}

func TestCancelingTheCallEndsEverythingTheTestsStarted(t *testing.T) {
	t.Parallel()
	dir, fifo := waiting(t)
	app := nytetest.New(t)

	running := app.Owner().Watch("tests.run", params{"folder": dir})
	pids := started(t, fifo)
	running.Cancel()
	running.End().AssertCode(api.CodeCanceled)

	gone(t, app, "tests.run", pids)
}

// gone waits until the server's call of a method ended, which it does when
// what the tests started has: the client had its answer at once.
func gone(t *testing.T, app *nytetest.App, method string, pids []int) {
	t.Helper()
	deadline := time.Now().Add(nytetest.Patience)
	for ; app.Server().API.Running()[method] > 0; runtime.Gosched() {
		if time.Now().After(deadline) {
			t.Fatalf("the call still runs after %s", nytetest.Patience)
		}
	}
	// One that was killed is there until the system has taken its exit.
	for _, pid := range pids {
		for syscall.Kill(pid, 0) != syscall.ESRCH {
			if time.Now().After(deadline) {
				t.Fatalf("process %d is still there %s after the call ended", pid, nytetest.Patience)
			}
			runtime.Gosched()
		}
	}
}

// It isn't parallel: the server inherits another NYTE_HOME and another nyte
// from this process, which t.Setenv sets.
func TestTestsGetTheEnvironmentAChatsShellCommandGets(t *testing.T) {
	other := t.TempDir()
	if err := os.WriteFile(filepath.Join(other, "nyte"), []byte("#!/bin/sh\necho another nyte\n"), 0o700); err != nil {
		t.Fatal(err)
	}
	t.Setenv("NYTE_HOME", filepath.Join(other, "home"))
	t.Setenv("PATH", other+string(os.PathListSeparator)+os.Getenv("PATH"))
	dir := tree(t, map[string]string{
		"package.json":             `{"scripts": {"test": "printf '%s\\n' \"$NYTE_HOME\" \"$(command -v nyte)\" \"$(command -v helper)\""}}`,
		"node_modules/.bin/helper": "#!/bin/sh\n",
	})
	app := nytetest.New(t)

	got := app.Owner().Call("tests.run", params{"folder": dir}).Decode[ran]("")
	want := strings.Join([]string{app.Home(), filepath.Join(app.Home(), "bin", "nyte"), filepath.Join(dir, "node_modules", ".bin", "helper")}, "\n")
	if len(got.Runs) != 1 || got.Runs[0].Output != want {
		t.Errorf("the script has the home, the nyte and the program of its package\n%+v\nwant\n%s", got.Runs, want)
	}
}
