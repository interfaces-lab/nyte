package cli_test

import (
	"encoding/json/v2"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"testing"

	"github.com/interfaces-lab/nyte/server/internal/gittest"
	"github.com/interfaces-lab/nyte/server/internal/lsptest"
)

func TestWhatAFolderDeclaresIsNamedUntilItIsTrustedAndUsedAfter(t *testing.T) {
	t.Parallel()

	// The folder declares how its language server starts, a checker that
	// only exits with a code, one that prints lines, and a package with no
	// tests beside one that has a runner. A checker that exits with 1 found
	// something.
	files := map[string]string{
		"lib/host.ts":  "def host\n",
		"app/main.ts":  "import ../lib/host.ts\nuse host\n",
		"go.mod":       "module example.com/declared\n\ngo 1.24\n",
		"one.go":       "package declared\n",
		"tools/go.mod": "module example.com/tools\n\ngo 1.24\n",
		"tools/t.go":   "package tools\n",
		".nyte/code.json": `{
  "version": 1,
  "checkers": [
    { "name": "gate", "files": ["*.ts"], "command": "exit 1" },
    { "name": "notes", "files": ["*.ts"], "command": "echo 'app/main.ts:2: host is used here'", "reader": "lines" }
  ],
  "untested": ["tools"],
  "providers": { "typescript": { "env": { "DECLARED": "1" } } }
}
`,
	}
	repo := gittest.New(t).Dir
	writeTree(t, repo, files)
	bin := t.TempDir()
	lsptest.InstallAt(t, filepath.Join(bin, "tsgo"))
	home, app := serve(t, "PATH="+bin+":"+os.Getenv("PATH")), filepath.Join(repo, "app")

	const unused = "; .nyte/code.json declares how typescript starts, not used: the folder is not trusted\n"
	for _, tc := range []struct {
		args []string
		want string
		code int
	}{
		{[]string{"code", "def", "../lib/host.ts:host"}, "../lib/host.ts:1:5 def host\ncomplete: 1 definition under .." + unused, 0},
		{[]string{"code", "refs", "../lib/host.ts:host"}, "main.ts:2:5 use host\n../lib/host.ts:1:5 declaration: def host\ncomplete: 2 references in 2 files under .." + unused, 0},
		{[]string{"code", "rename", "../lib/host.ts:host", "guest", "--plan"}, "git -C .. apply takes the diff" + unused, 0},
		{[]string{"code", "check", "main.ts"}, "partial: no errors; typescript checked 1 file; not checked: gate, notes (declared in .nyte/code.json, not run: the folder is not trusted)" + unused, 4},
		{[]string{"code", "status", "main.ts"}, "complete: 1 language server for main.ts; declared checkers: gate for 1 file, notes for 1 file, not run: the folder is not trusted" + unused, 0},
	} {
		if stdout, stderr, code := runIn(t, app, home, tc.args...); !strings.HasSuffix(stdout, tc.want) || stderr != "" || code != tc.code {
			t.Errorf("nyte %v in a folder that is not trusted = exit %d, stderr %q, stdout\n%s\nwant exit %d and an end of\n%s", tc.args, code, stderr, stdout, tc.code, tc.want)
		}
	}

	trusted, err := json.Marshal(map[string]any{"folder": repo, "trusted": true})
	if err != nil {
		t.Fatal(err)
	}
	if stdout, stderr, code := runIn(t, repo, home, "api", "call", "workspace.trust", string(trusted)); code != 0 {
		t.Fatalf("nyte api call workspace.trust = exit %d, stdout %q, stderr %q", code, stdout, stderr)
	}

	// A checker that says something of the folder is a row with the path
	// alone, and one that names no source is named itself.
	want := ".. error gate: gate exited 1\nmain.ts:2:1 error notes: host is used here\ncomplete: 2 errors; gate checked 1 file, notes checked 1 file, typescript checked 1 file\n"
	if stdout, stderr, code := runIn(t, app, home, "code", "check", "main.ts"); stdout != want || stderr != "" || code != 3 {
		t.Errorf("nyte code check main.ts in the trusted folder = exit %d, stderr %q, stdout\n%s\nwant exit 3 and\n%s", code, stderr, stdout, want)
	}
	if stdout, stderr, code := runIn(t, app, home, "code", "def", "../lib/host.ts:host"); stdout != "../lib/host.ts:1:5 def host\ncomplete: 1 definition under ..\n" || stderr != "" || code != 0 {
		t.Errorf("nyte code def in the trusted folder = exit %d, stderr %q, stdout\n%s\nwant it without a word of the declaration", code, stderr, stdout)
	}

	if stdout, stderr, code := runIn(t, app, home, "code", "status", "main.ts"); !strings.HasSuffix(stdout, "complete: 1 language server for main.ts; declared checkers: gate for 1 file, notes for 1 file\n") || stderr != "" || code != 0 {
		t.Errorf("nyte code status main.ts in the trusted folder = exit %d, stderr %q, stdout\n%s\nwant a last line that names the declared checkers and nothing left unused", code, stderr, stdout)
	}

	// The package the folder says has no tests is named, and nothing runs there.
	stdout, stderr, code := runIn(t, repo, home, "test")
	if last := regexp.MustCompile(`^complete: no tests ran; go \./\.\.\. in \.; no tests in tools\n$`); !last.MatchString(stdout) || stderr != "" || code != 0 {
		t.Errorf("nyte test in the trusted folder = exit %d, stderr %q, stdout\n%s\nwant exit 0 and one line that ends in no tests in tools", code, stderr, stdout)
	}
}
