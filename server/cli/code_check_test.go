package cli_test

import (
	"path/filepath"
	"strings"
	"testing"

	"github.com/interfaces-lab/nyte/server/internal/gittest"
	"github.com/interfaces-lab/nyte/server/internal/lsptest"
)

func TestCheckListsErrorsCountsTheRestAndNamesWhoChecked(t *testing.T) {
	t.Parallel()

	repo := gittest.New(t).Dir
	writeTree(t, repo, map[string]string{
		"lib/host.ts":  "def host\n",
		"app/main.ts":  "import ../lib/host.ts\nuse host\nuse gone\nnote tidy this\nwarn slow\n",
		"app/notes.ts": "nothing is used here\n",
		"app/many.ts":  strings.Repeat("use gone\n", 150),
		"py/a.py":      "def a\n",
		"py/b.py":      "def b\n",
		"README.md":    "No language server reads this.\n",
	})
	lsptest.Install(t, repo, "typescript-language-server")
	lsptest.Install(t, repo, "basedpyright-langserver", "NYTE_TEST_LACKS=diagnosticProvider")
	blind := gittest.New(t).Dir
	writeTree(t, blind, map[string]string{"main.ts": "use gone\n"})
	lsptest.Install(t, blind, "typescript-language-server", "NYTE_TEST_LACKS=diagnosticProvider")
	home, app := serveTrusting(t), filepath.Join(repo, "app")

	for _, tc := range []struct {
		args []string
		want string
		code int
	}{
		{[]string{"code", "check", "main.ts", "../lib"}, "main.ts:3:5 error fake(undefined): undefined: gone\ncomplete: 1 error; 1 warning, 1 hint not listed; typescript checked 2 files\n", 3},
		{[]string{"code", "check", "main.ts", "--severity", "warning"}, "main.ts:3:5 error fake(undefined): undefined: gone\nmain.ts:5:1 warning fake(warned): slow\ncomplete: 1 error, 1 warning; 1 hint not listed; typescript checked 1 file\n", 3},
		{[]string{"code", "check", "main.ts", "--severity", "hint"}, "main.ts:3:5 error fake(undefined): undefined: gone\nmain.ts:4:1 hint fake(noted): tidy this\nmain.ts:5:1 warning fake(warned): slow\ncomplete: 1 error, 1 warning, 1 hint; typescript checked 1 file\n", 3},
		// A clean check is one line.
		{[]string{"code", "check", "notes.ts", "../lib"}, "complete: no errors; typescript checked 2 files\n", 0},
		{[]string{"code", "check", "../README.md"}, "partial: nothing was checked; not checked: README.md (no language server serves it)\n", 4},
		// The last line counts the files left out, and --all names each, by
		// its path from the folder as that line does.
		{[]string{"code", "check", "notes.ts", "../py"}, "partial: no errors; typescript checked 1 file; not checked: py/a.py and 1 more (pyright has no diagnosticProvider)\n", 4},
		{[]string{"code", "check", "notes.ts", "../py", "../README.md", "--all"}, "not checked: README.md (no language server serves it)\nnot checked: py/a.py (pyright has no diagnosticProvider)\nnot checked: py/b.py (pyright has no diagnosticProvider)\npartial: no errors; typescript checked 1 file; not checked: README.md (no language server serves it); py/a.py and 1 more (pyright has no diagnosticProvider)\n", 4},
		{[]string{"code", "check", "notes.ts", "../README.md"}, "partial: no errors; typescript checked 1 file; not checked: README.md (no language server serves it)\n", 4},
		// Errors end the command the same way however much was checked.
		{[]string{"code", "check", "main.ts", "../README.md"}, "main.ts:3:5 error fake(undefined): undefined: gone\npartial: 1 error; 1 warning, 1 hint not listed; typescript checked 1 file; not checked: README.md (no language server serves it)\n", 3},
	} {
		if stdout, stderr, code := runIn(t, app, home, tc.args...); stdout != tc.want || stderr != "" || code != tc.code {
			t.Errorf("nyte %v = exit %d, stderr %q, stdout\n%s\nwant exit %d and\n%s", tc.args, code, stderr, stdout, tc.code, tc.want)
		}
	}

	stdout, stderr, code := runIn(t, repo, home, "code", "check")
	lines := strings.Split(strings.TrimSuffix(stdout, "\n"), "\n")
	if last := "partial: 151 errors; 1 warning, 1 hint not listed; typescript checked 4 files; printed the first 100, --all prints every row; not checked: py/a.py and 1 more (pyright has no diagnosticProvider)"; code != 3 || stderr != "" || len(lines) != 101 || lines[len(lines)-1] != last {
		t.Errorf("nyte code check = exit %d, stderr %q, %d lines ending %q; want exit 3, 100 rows, then %q", code, stderr, len(lines), lines[len(lines)-1], last)
	}
	if stdout, _, code := runIn(t, app, home, "code", "check", "main.ts", "--json"); code != 3 || !strings.Contains(stdout, `"counts":{"errors":1,"warnings":1,"information":0,"hints":1}`) {
		t.Errorf("nyte code check --json = exit %d, stdout %q; want exit 3 and the server's result", code, stdout)
	}

	if stdout, stderr, code := runIn(t, blind, home, "code", "check"); code != 5 || stderr != "" || !strings.HasPrefix(stdout, "unavailable: typescript ") || strings.Count(stdout, "\n") != 1 {
		t.Errorf("nyte code check with a server that checks nothing = exit %d, stderr %q, stdout %q; want exit 5 and one line that says why", code, stderr, stdout)
	}
	if _, stderr, code := runIn(t, app, home, "code", "check", "gone.ts"); code != 1 || !strings.Contains(stderr, "app/gone.ts is not there") {
		t.Errorf("nyte code check gone.ts = exit %d, stderr %q; want exit 1 and that the file is not there", code, stderr)
	}
}
