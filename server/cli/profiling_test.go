package cli_test

import (
	"errors"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"testing"

	"github.com/interfaces-lab/nyte/server/internal/gittest"
)

// spinner is a repository with a Go module in go whose time is in one
// function, with a benchmark of it and a test that fails at once. Two
// folders of the module each hold tests, and web is a vitest package.
var spinner = map[string]string{
	"go/go.mod":           "module example.com/spin\n\ngo 1.24\n",
	"go/spin.go":          "package spin\n\n//go:noinline\nfunc Spin(n int) int {\n\ttotal := 0\n\tfor i := range n {\n\t\ttotal += i % 7\n\t}\n\treturn total\n}\n",
	"go/spin_test.go":     "package spin\n\nimport \"testing\"\n\nfunc TestSpin(t *testing.T) {\n\tif Spin(8) != 22 {\n\t\tt.Fatal(Spin(8))\n\t}\n}\n\nfunc BenchmarkSpin(b *testing.B) {\n\tfor range b.N {\n\t\tSpin(1_000_000)\n\t}\n}\n",
	"go/deep/a/a_test.go": "package a\n\nimport \"testing\"\n\nfunc TestA(t *testing.T) {}\n",
	"go/deep/b/b_test.go": "package b\n\nimport \"testing\"\n\nfunc TestB(t *testing.T) {}\n",
	"web/package.json":    `{"scripts": {"test": "vitest --run"}}`,
}

func TestProfileCapturesABenchmarkThenAnswersFromTheSavedProfileWithoutRunningAgain(t *testing.T) {
	t.Parallel()

	repo := gittest.New(t).Dir
	writeTree(t, repo, spinner)
	home, module := serve(t), filepath.Join(repo, "go")
	row := `spin\.go:4 example\.com/spin\.Spin flat \S+ \S+%, cum \S+ \S+%`
	measured := `: \S+ of cpu in (?:\d+|no) samples? over \S+`

	stdout, stderr, code := runIn(t, module, home, "profile", "test", "--bench", "Spin")
	captured := regexp.MustCompile(`^` + row + `\n(?:.+\n)*complete: cpu profile ([0-9a-f]{8}) of go \. --bench Spin in \.` + measured +
		`; ran BenchmarkSpin \d+ times at \S+ ns/op; the first \d+ of \d+ functions by flat, --all prints every one; saved as (\S+/profiles/[0-9a-f]{8}/profile\.pprof)\n$`).FindStringSubmatch(stdout)
	if code != 0 || stderr != "" || captured == nil {
		t.Fatalf("nyte profile test --bench Spin = exit %d, stderr %q, stdout\n%s\nwant exit 0, Spin where it begins as the first row, and a last line with what ran, how much was sampled, the profile's ID and where it is", code, stderr, stdout)
	}
	id := captured[1]
	if _, err := os.Stat(captured[2]); err != nil {
		t.Errorf("the profile is not where the last line says: %v", err)
	}
	of := `complete: cpu profile ` + id + ` of go \. --bench Spin in go` + measured

	// From the repository, the same profile is answered with paths from
	// there, and the same bytes each time.
	for _, tc := range []struct {
		args []string
		want string
	}{
		{[]string{"profile", "top", id}, `^go/` + row + `\n(?:.+\n)*` + of + `; (?:the first \d+ of )?\d+ functions by flat.*\n$`},
		{[]string{"profile", "top", id, "--cum", "--all"}, `(?m)^go/spin_test\.go:11 example\.com/spin\.BenchmarkSpin flat 0 0%, cum \S+ \S+%$(?s:.*)^` + of + `; \d+ functions by cum\n\z`},
		{[]string{"profile", "peek", id, "example.com/spin.Spin"}, `^go/` + row + `\n  called by go/spin_test\.go:11 example\.com/spin\.BenchmarkSpin \S+ 100%\n(?:  calls .+\n)*` + of + `; 1 function that example\.com/spin\.Spin names\n$`},
		{[]string{"profile", "lines", id, "[.]Spin$"}, `^go/` + row + `\n(?:  \d+ flat .+\n)*  7 flat \S+, cum \S+: total \+= i % 7\n(?:  \d+ flat .+\n)*` + of + `; 1 function that \[\.\]Spin\$ names\n$`},
		{[]string{"profile", "peek", id, "Spin", "--all"}, `(?m)^go/spin_test\.go:11 example\.com/spin\.BenchmarkSpin flat 0 0%, cum \S+ \S+%\n  called by .+\n  calls go/spin\.go:4 example\.com/spin\.Spin \S+ \S+%$(?s:.*); 2 functions that Spin names\n\z`},
		{[]string{"profile", "saved"}, `^cpu profile ` + id + ` of go \. --bench Spin in go, \S+\ncomplete: 1 profile, \S+\n$`},
		{[]string{"profile", "top", id, "--json"}, `^\{"functions":\[\{"name":"example\.com/spin\.Spin","path":"go/spin\.go","line":4,`},
	} {
		first, stderr, code := runIn(t, repo, home, tc.args...)
		again, _, _ := runIn(t, repo, home, tc.args...)
		if code != 0 || stderr != "" || !regexp.MustCompile(tc.want).MatchString(first) || again != first {
			t.Errorf("nyte %v = exit %d, stderr %q, stdout\n%s\nand then\n%s\nwant exit 0, both times the same, matching\n%s", tc.args, code, stderr, first, again, tc.want)
		}
	}

	for _, tc := range []struct {
		dir  string
		args []string
		code int
		out  string
		told string
	}{
		{repo, []string{"profile", "top", "00000000"}, 1, "", "Can't find the profile 00000000"},
		{repo, []string{"profile", "peek", id, "NothingHasThis"}, 1, "", "nyte profile top " + id + " --all"},
		// Several packages is a command that can't run as given, and lists them.
		{module, []string{"profile", "test", "deep"}, 2, "", "Can't profile deep: a profile is captured of one package, and it has 2\n  It has          deep/a\n                  deep/b\n"},
		{repo, []string{"profile", "test"}, 2, "", "  It has          go go\n                  web vitest\n"},
		{module, []string{"profile", "test", "../web"}, 5, "unavailable: ../web: vitest captures no profile: it runs each file as vite rewrites it, so a profile's lines would not be the file's\n", ""},
		{module, []string{"profile", "test", "--kind", "wall"}, 5, "unavailable: .: go captures no wall profile; it captures cpu, heap, block, mutex\n", ""},
	} {
		stdout, stderr, code := runIn(t, tc.dir, home, tc.args...)
		if code != tc.code || stdout != tc.out || !strings.Contains(stderr, tc.told) {
			t.Errorf("nyte %v = exit %d, stdout %q, stderr\n%s\nwant exit %d, stdout %q and %q", tc.args, code, stdout, stderr, tc.code, tc.out, tc.told)
		}
	}

	// A test that is over at once gives too few samples to print, and the
	// run's failure is said and is the exit code.
	stdout, stderr, code = runIn(t, module, home, "profile", "test", "--run", "TestSpin")
	thin := regexp.MustCompile(`^partial: cpu profile [0-9a-f]{8} of go \. --run TestSpin in \.` + measured + `; ran tests: 1 failed; its run failed, and nyte test lists 1 failure(?:; none of its \d+ functions printed, --all prints them)?; saved as \S+; not checked: \. \(the profile was measured from \d+ samples?, and under 50 can't say where it went: profile a benchmark, or one for longer with benchtime\)\n$`)
	if code != 3 || stderr != "" || !thin.MatchString(stdout) {
		t.Errorf("nyte profile test --run TestSpin = exit %d, stderr %q, stdout\n%s\nwant exit 3 and one line that says the profile has too few samples and its run failed", code, stderr, stdout)
	}

	_, stderr, code = runIn(t, repo, home, "profile", "remove", "--all")
	if code != 0 || !strings.Contains(stderr, "Removed 2 profiles: "+id+" ") {
		t.Errorf("nyte profile remove --all = exit %d, stderr %q; want both profiles removed, the first first", code, stderr)
	}
	if stdout, _, code := runIn(t, repo, home, "profile", "saved"); code != 0 || stdout != "complete: no profiles are saved\n" {
		t.Errorf("nyte profile saved = exit %d, %q; want none", code, stdout)
	}
	if held, _ := os.ReadDir(filepath.Join(home, "server", "profiles")); len(held) != 0 {
		t.Errorf("the server's folder of profiles holds %v after all were removed", held)
	}
}

func TestProfileChecksItsArgumentsThenFailsWithoutAServerAndNeverStartsOne(t *testing.T) {
	t.Parallel()

	dir, home := t.TempDir(), shortHome(t, "np-")
	for _, tc := range []struct {
		args []string
		told string
	}{
		{[]string{"profile", "test", "a", "b"}, "nyte profile test takes one path: a profile is captured of one package"},
		{[]string{"profile", "test", "missing"}, "missing is not there"},
		{[]string{"profile", "test", "/etc/hosts"}, "/etc/hosts is outside the folder"},
		{[]string{"profile", "test", "--timeout", "10ms"}, "--timeout is 10ms; give at least 1s"},
		{[]string{"profile", "test", "--benchtime", "5s"}, "--benchtime is how long each benchmark of --bench runs for, at least 1s"},
		{[]string{"profile", "top"}, "nyte profile top takes the ID of a saved profile"},
		{[]string{"profile", "peek", "3f9a2c1e"}, "nyte profile peek takes the ID of a saved profile and a function"},
		{[]string{"profile", "lines", "3f9a2c1e"}, "nyte profile lines takes the ID of a saved profile and a function"},
		{[]string{"profile", "remove"}, "nyte profile remove takes the IDs of saved profiles, or --all and none"},
		{[]string{"profile", "bench"}, `nyte profile has no command "bench"`},
		{[]string{"profile", "test"}, "Can't reach the Nyte server: it isn't running"},
		{[]string{"profile", "top", "3f9a2c1e"}, "nyte server start"},
		{[]string{"profile", "saved"}, "nyte server start"},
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
