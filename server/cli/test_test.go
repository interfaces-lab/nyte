package cli_test

import (
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/interfaces-lab/nyte/server/internal/gittest"
)

// shop is a repository with a Go module in go: one test of its package
// fails and one passes, and the package in sub passes. Beside it, a package
// whose test script no runner's row reads, and one with no test script.
var shop = map[string]string{
	"go/go.mod":         "module example.com/shop\n\ngo 1.24\n",
	"go/price.go":       "package shop\n\nfunc Total(price, discount int) int {\n\tif discount > price {\n\t\treturn 0\n\t}\n\treturn price + discount\n}\n",
	"go/price_test.go":  "package shop\n\nimport \"testing\"\n\nfunc TestTotal(t *testing.T) {\n\tif got := Total(100, 10); got != 90 {\n\t\tt.Errorf(\"Total(100, 10) = %d\\nwant 90\", got)\n\t}\n}\n\nfunc TestFree(t *testing.T) {\n\tif Total(1, 2) != 0 {\n\t\tt.Fatal(\"not free\")\n\t}\n}\n",
	"go/sub/s.go":       "package sub\n\nfunc One() int { return 1 }\n",
	"go/sub/s_test.go":  "package sub\n\nimport \"testing\"\n\nfunc TestOne(t *testing.T) {\n\tif One() != 1 {\n\t\tt.Fatal(\"no\")\n\t}\n}\n",
	"js/package.json":   `{"scripts": {"test": "echo checked by hand; exit 7"}}`,
	"docs/package.json": `{"name": "docs"}`,
}

func TestTestPrintsEachFailedTestWithItsPlaceThenOneLineAndExitsWithThree(t *testing.T) {
	t.Parallel()

	repo := gittest.New(t).Dir
	writeTree(t, repo, shop)
	home, module := serve(t), filepath.Join(repo, "go")

	for _, tc := range []struct {
		dir  string
		args []string
		want string
		code int
	}{
		{module, []string{"test", "--fresh"}, "price_test.go:7 TestTotal: Total(100, 10) = 110\n      want 90\ncomplete: 1 failed, 2 passed; go ./... in .\n", 3},
		// Paths are given and printed from the working directory.
		{repo, []string{"test", "--fresh", "go"}, "go/price_test.go:7 TestTotal: Total(100, 10) = 110\n      want 90\ncomplete: 1 failed, 2 passed; go ./... in go\n", 3},
		{filepath.Join(module, "sub"), []string{"test", "--fresh", ".."}, "../price_test.go:7 TestTotal: Total(100, 10) = 110\n      want 90\ncomplete: 1 failed, 2 passed; go ./... in ..\n", 3},
		// Nothing failed: one line, and the exit code says so.
		{filepath.Join(module, "sub"), []string{"test", "--fresh"}, "complete: 1 passed; go ./sub/... in ..\n", 0},
		{module, []string{"test", "--fresh", "--run", "TestFree"}, "complete: 1 passed; go ./... in .\n", 0},
		{module, []string{"test", "--fresh", "--run", "TestFre$"}, "partial: no tests ran; go ./... in .; not checked: . (no test that TestFre$ matches ran)\n", 4},
		{module, []string{"test", "--fresh", "sub/s_test.go"}, "complete: 1 passed; go ./sub in . (the package in its folder for sub/s_test.go)\n", 0},
		{module, []string{"test", "--fresh", "--list", "passed,suites", "sub"}, "passed sub TestOne\nsub 1 passed\ncomplete: 1 passed; go ./sub/... in .\n", 0},
		{module, []string{"test", "--fresh", "--cover", "sub"}, "complete: 1 passed; go ./sub/... in .; 100.0% of 1 statements ran\n", 0},
		{module, []string{"test", "--uncovered", "price.go", "--run", "TestTotal"}, "price_test.go:7 TestTotal: Total(100, 10) = 110\n      want 90\nprice.go:5\ncomplete: 1 failed; go ./... in .; 66.7% of the 3 statements of price.go ran\n", 3},
		// A script no row reads runs, and the answer is partial with its exit
		// code and what it printed.
		{repo, []string{"test", "js"}, "js script exited 7, and printed:\n  checked by hand\npartial: no tests ran; script in js; not checked: js (no reader for what script prints; it exited 7)\n", 4},
		{filepath.Join(repo, "js"), []string{"test", "--run", "one"}, "unavailable: .: its test script can't run tests by name\n", 5},
		{repo, []string{"test", "docs"}, "unavailable: docs: no test runner serves it: that takes a go.mod or a package.json with a test script, in its folder or one above it\n", 5},
	} {
		stdout, stderr, code := runIn(t, tc.dir, home, tc.args...)
		if code != tc.code || stderr != "" || stdout != tc.want {
			t.Errorf("nyte %v in %s = exit %d, stderr %q, stdout\n%s\nwant exit %d and\n%s", tc.args, tc.dir, code, stderr, stdout, tc.code, tc.want)
		}
	}

	// The last line names one package without a runner, and --all each. They
	// declare no tests, so the answer is complete.
	quiet := map[string]string{"go.mod": shop["go/go.mod"], "s.go": "package shop\n"}
	for _, name := range []string{"a", "b", "c"} {
		quiet[name+"/package.json"] = `{"name": "` + name + `"}`
	}
	bare := gittest.New(t).Dir
	writeTree(t, bare, quiet)
	last := "complete: no tests ran; go ./... in .; no runner for a and 2 more\n"
	if stdout, _, code := runIn(t, bare, home, "test"); code != 0 || stdout != last {
		t.Errorf("nyte test over packages without tests = exit %d, stdout\n%s\nwant exit 0 and\n%s", code, stdout, last)
	}
	if stdout, _, code := runIn(t, bare, home, "test", "--all"); code != 0 || stdout != "no runner for a\nno runner for b\nno runner for c\n"+last {
		t.Errorf("nyte test --all over packages without tests = exit %d, stdout\n%s\nwant exit 0, each package, then\n%s", code, stdout, last)
	}

	// The same tests print the same bytes: no duration is among them.
	first, _, _ := runIn(t, repo, home, "test", "--fresh")
	again, _, code := runIn(t, repo, home, "test", "--fresh")
	want := "go/price_test.go:7 TestTotal: Total(100, 10) = 110\n      want 90\njs script exited 7, and printed:\n  checked by hand\n" +
		"partial: 1 failed, 2 passed; go ./... in go (1 failed, 2 passed), script in js; no runner for docs; not checked: js (no reader for what script prints; it exited 7)\n"
	if code != 3 || first != want || again != want {
		t.Errorf("nyte test in the repository, twice = exit %d,\n%s\nand\n%s\nwant exit 3 both times and\n%s", code, first, again, want)
	}

	stdout, stderr, code := runIn(t, module, home, "test", "--fresh", "--json", "sub")
	if code != 0 || stderr != "" || !strings.HasPrefix(stdout, `{"failures":[],"counts":{"passed":1,"failed":0,"skipped":0},"runs":[{"runner":"go","folder":"go","command":"go test -json -count=1 ./sub/...",`) {
		t.Errorf("nyte test --json = exit %d, stderr %q, stdout %s; want the server's result, with paths relative to the folder", code, stderr, stdout)
	}
}

func TestTestPrintsABuildErrorForEachLineTheCompilerWrote(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	writeTree(t, dir, map[string]string{
		"go.mod":    "module example.com/broken\n\ngo 1.24\n",
		"a.go":      "package broken\n\nfunc Add(a, b int) int { return a + missing }\n",
		"a_test.go": "package broken\n\nimport \"testing\"\n\nfunc TestAdd(t *testing.T) {\n\tvar s string = Add(1, 2)\n\t_ = s\n}\n",
	})
	stdout, stderr, code := runIn(t, dir, serve(t), "test")
	want := "a.go:3:37 build: undefined: missing\na_test.go:6:17 build: cannot use Add(1, 2) (value of type int) as string value in variable declaration\ncomplete: 2 build errors; go ./... in .\n"
	if code != 3 || stderr != "" || stdout != want {
		t.Errorf("nyte test = exit %d, stderr %q, stdout\n%s\nwant exit 3 and\n%s", code, stderr, stdout, want)
	}
}

func TestTestPrintsAHundredRowsAndSaysHowManyItLeftOut(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	writeTree(t, dir, map[string]string{
		"go.mod":    "module example.com/many\n\ngo 1.24\n",
		"m_test.go": "package many\n\nimport (\n\t\"fmt\"\n\t\"testing\"\n)\n\nfunc TestMany(t *testing.T) {\n\tfor i := range 120 {\n\t\tt.Run(fmt.Sprintf(\"n%03d\", i), func(t *testing.T) { t.Error(\"no\") })\n\t}\n}\n",
	})
	home := serve(t)

	stdout, _, code := runIn(t, dir, home, "test")
	lines := strings.Split(strings.TrimSuffix(stdout, "\n"), "\n")
	if want := "complete: 120 failed; go ./... in .; printed the first 100 of 120 rows, --all prints every row"; code != 3 || len(lines) != 101 || lines[100] != want || lines[99] != "m_test.go:10 TestMany/n099: no" {
		t.Errorf("nyte test = exit %d and %d lines ending\n%s\nwant exit 3 and the first 100 rows, then\n%s", code, len(lines), lines[len(lines)-1], want)
	}
	stdout, _, _ = runIn(t, dir, home, "test", "--all")
	if lines := strings.Split(stdout, "\n"); len(lines) != 122 || lines[120] != "complete: 120 failed; go ./... in ." {
		t.Errorf("nyte test --all printed %d lines, want the 120 rows and the last line", len(lines))
	}
}

func TestTestChecksItsArgumentsThenFailsWithoutAServerAndNeverStartsOne(t *testing.T) {
	t.Parallel()

	dir, home := t.TempDir(), shortHome(t, "nt-")
	for _, tc := range []struct {
		args []string
		told string
	}{
		{[]string{"test", "missing"}, "missing is not there"},
		{[]string{"test", "/etc/hosts"}, "/etc/hosts is outside the folder"},
		{[]string{"test", "/etc/hosts"}, "nyte test --help"},
		{[]string{"test", "--folder", filepath.Join(dir, "missing")}, "which isn't a folder"},
		{[]string{"test", "--uncovered", "missing.go"}, "missing.go is not there"},
		{[]string{"test", "--list", "failed"}, "--list is failed; it takes passed, skipped, suites or files"},
		{[]string{"test", "--timeout", "10ms"}, "--timeout is 10ms; give at least 1s"},
		{[]string{"test"}, "Can't reach the Nyte server: it isn't running"},
		{[]string{"test"}, "nyte server start"},
	} {
		stdout, stderr, code := runIn(t, dir, home, tc.args...)
		if code != 2 || stdout != "" || !strings.Contains(stderr, tc.told) {
			t.Errorf("nyte %v = exit %d, stdout %q, stderr\n%s\nwant exit 2 and %q", tc.args, code, stdout, stderr, tc.told)
		}
	}
	if _, err := os.Stat(filepath.Join(home, "server")); !errors.Is(err, os.ErrNotExist) {
		t.Errorf("after the commands, the home has a server folder (%v), want none started", err)
	}
}

func TestATimeoutAnswersPartialWithWhatWasPrintedUntilThen(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	writeTree(t, dir, map[string]string{"package.json": `{"scripts": {"test": "echo began; sleep 600"}}`})
	stdout, stderr, code := runIn(t, dir, serve(t), "test", "--timeout", "1s")
	want := ". script exited 143, and printed:\n  began\npartial: no tests ran; script in .; not checked: . (script timed out after 1 s)\n"
	if code != 4 || stderr != "" || stdout != want {
		t.Errorf("nyte test --timeout 1s = exit %d, stderr %q, stdout\n%s\nwant exit 4 and\n%s", code, stderr, stdout, want)
	}
}
