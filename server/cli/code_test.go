package cli_test

import (
	"context"
	"encoding/json/v2"
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strings"
	"testing"

	"github.com/interfaces-lab/nyte/server/internal/gittest"
	"github.com/interfaces-lab/nyte/server/internal/lsptest"
)

// hosts is a repository of two folders: lib declares host and a class, app
// uses both, and declares a host of its own in another file.
var hosts = map[string]string{
	"lib/host.ts":  "def host\nclass Box\n  def open\nuse host\n",
	"app/main.ts":  "import ../lib/host.ts\nuse host\nuse Box.open\n",
	"app/other.ts": "def host\nuse host\n",
}

func writeTree(t *testing.T, dir string, files map[string]string) {
	t.Helper()

	for name, text := range files {
		file := filepath.Join(dir, name)
		if err := os.MkdirAll(filepath.Dir(file), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(file, []byte(text), 0o644); err != nil {
			t.Fatal(err)
		}
	}
}

// runIn runs nyte with a working directory, as an agent's shell does.
func runIn(t *testing.T, dir, home string, args ...string) (stdout, stderr string, code int) {
	t.Helper()

	cmd := exec.CommandContext(context.WithoutCancel(t.Context()), nyte, append(args, "--home", home)...)
	cmd.Dir = dir
	var out, told strings.Builder
	cmd.Stdout, cmd.Stderr = &out, &told
	err := cmd.Run()
	if exited, ok := errors.AsType[*exec.ExitError](err); ok {
		return out.String(), told.String(), exited.ExitCode()
	}
	if err != nil {
		t.Fatal(err)
	}
	return out.String(), told.String(), 0
}

func TestCodeCommandsPrintRowsWithPathsFromTheWorkingDirectoryThenOneLineThatSaysComplete(t *testing.T) {
	t.Parallel()

	repo := gittest.New(t).Dir
	writeTree(t, repo, hosts)
	writeTree(t, repo, map[string]string{"notes.txt": "words\n"})
	lsptest.Install(t, repo, "typescript-language-server")
	home, app := serveTrusting(t), filepath.Join(repo, "app")

	for _, tc := range []struct {
		dir  string
		args []string
		want string
	}{
		{app, []string{"code", "refs", "../lib/host.ts:host"}, "main.ts:2:5 use host\n../lib/host.ts:1:5 declaration: def host\n../lib/host.ts:4:5 use host\ncomplete: 3 references in 2 files under ..\n"},
		{repo, []string{"code", "refs", "Box.open"}, "app/main.ts:3:9 use Box.open\nlib/host.ts:3:7 declaration: def open\ncomplete: 2 references in 2 files under .\n"},
		{app, []string{"code", "refs", "main.ts:3:9"}, "main.ts:3:9 use Box.open\n../lib/host.ts:3:7 declaration: def open\ncomplete: 2 references in 2 files under ..\n"},
		{app, []string{"code", "def", "Box.open"}, "../lib/host.ts:3:7 def open\ncomplete: 1 definition under ..\n"},
		{app, []string{"code", "def", "main.ts:2:5"}, "../lib/host.ts:1:5 def host\ncomplete: 1 definition under ..\n"},
		{app, []string{"code", "outline", "../lib/host.ts"}, "1:5 function host\n2:7 class Box\n3:7 method Box.open\ncomplete: 3 symbols in ../lib/host.ts\n"},
		{app, []string{"code", "symbols", "box.O"}, "../lib/host.ts:3:7 method Box.open\ncomplete: 1 symbol under ..\n"},
		{app, []string{"code", "symbols", "nothingHasThis"}, "complete: no symbols under ..\n"},
		{app, []string{"code", "status", "../notes.txt"}, "complete: no language servers for ../notes.txt\n"},
	} {
		stdout, stderr, code := runIn(t, tc.dir, home, tc.args...)
		if stdout != tc.want || stderr != "" || code != 0 {
			t.Errorf("nyte %v in %s = exit %d, stderr %q, stdout\n%s\nwant exit 0 and\n%s", tc.args, tc.dir, code, stderr, stdout, tc.want)
		}
	}

	// A server's row ends in the operations it lacks, whichever the engine
	// has by now, or says it offers them all.
	for args, want := range map[string]string{
		"":        `^typescript: ready for 3 files, root \.\.(, lacks [a-z]+( [a-z]+)*|, offers every operation)\ncomplete: 1 language server under \.\.\n$`,
		"main.ts": `^typescript: ready, root \.\.(, lacks [a-z]+( [a-z]+)*|, offers every operation)\ncomplete: 1 language server for main\.ts\n$`,
	} {
		stdout, stderr, code := runIn(t, app, home, append([]string{"code", "status"}, strings.Fields(args)...)...)
		if !regexp.MustCompile(want).MatchString(stdout) || stderr != "" || code != 0 {
			t.Errorf("nyte code status %s = exit %d, stderr %q, stdout\n%s\nwant exit 0 and a match of\n%s", args, code, stderr, stdout, want)
		}
	}

	// From outside, the folder is the one --folder names, and paths are still
	// from the working directory.
	outside := t.TempDir()
	rel, err := filepath.Rel(outside, repo)
	if err != nil {
		t.Fatal(err)
	}
	want := rel + "/app/main.ts:3:9 use Box.open\n" + rel + "/lib/host.ts:3:7 declaration: def open\ncomplete: 2 references in 2 files under " + rel + "\n"
	if stdout, stderr, code := runIn(t, outside, home, "code", "refs", "Box.open", "--folder", repo); stdout != want || stderr != "" || code != 0 {
		t.Errorf("nyte code refs Box.open --folder %s = exit %d, stderr %q, stdout\n%s\nwant exit 0 and\n%s", repo, code, stderr, stdout, want)
	}

	stdout, stderr, code := runIn(t, app, home, "code", "refs", "../lib/host.ts:host", "--json")
	var result struct {
		References []struct {
			Path string `json:"path"`
		} `json:"references"`
		Answer struct {
			State   string `json:"state"`
			Checked string `json:"checked"`
		} `json:"answer"`
	}
	if err := json.Unmarshal([]byte(stdout), &result); err != nil || code != 0 || stderr != "" || len(result.References) != 3 || result.References[0].Path != "app/main.ts" || result.Answer.State != "complete" || result.Answer.Checked == "" {
		t.Errorf("nyte code refs --json = exit %d, stderr %q, stdout %q (%v); want the server's result, with paths from the folder", code, stderr, stdout, err)
	}
}

func TestSeveralSymbolsAreGroupsWithTheirOwnStateAndOneLastLine(t *testing.T) {
	t.Parallel()

	repo := gittest.New(t).Dir
	writeTree(t, repo, hosts)
	lsptest.Install(t, repo, "typescript-language-server")
	home, app := serveTrusting(t), filepath.Join(repo, "app")

	for _, tc := range []struct {
		args []string
		want string
		code int
	}{
		{[]string{"code", "refs", "Box.open", "../lib/host.ts:host"}, "== Box.open: complete: 2 references in 2 files under ..\nmain.ts:3:9 use Box.open\n../lib/host.ts:3:7 declaration: def open\n== ../lib/host.ts:host: complete: 3 references in 2 files under ..\nmain.ts:2:5 use host\n../lib/host.ts:1:5 declaration: def host\n../lib/host.ts:4:5 use host\ncomplete: 2 symbols\n", 0},
		{[]string{"code", "show", "open", "nowhere"}, "== open: complete: 1 declaration\n../lib/host.ts:3 method Box.open\n  def open\n== nowhere: no symbol is named nowhere in the 0 files that mention it\npartial: 2 symbols; not all of: nowhere\n", 4},
		{[]string{"code", "show", "open", "--refs"}, "../lib/host.ts:3 method Box.open\n  def open\nmain.ts:3 use Box.open\ncomplete: 1 declaration; 1 use in 1 place under ..\n", 0},
	} {
		if stdout, stderr, code := runIn(t, app, home, tc.args...); stdout != tc.want || stderr != "" || code != tc.code {
			t.Errorf("nyte %v = exit %d, stderr %q, stdout\n%s\nwant exit %d and\n%s", tc.args, code, stderr, stdout, tc.code, tc.want)
		}
	}
	if _, stderr, code := runIn(t, app, home, "code", "show", "nowhere"); code != 1 || !strings.HasPrefix(stderr, "Error: Can't find the symbol nowhere\n") {
		t.Errorf("nyte code show nowhere = exit %d, stderr\n%s\nwant exit 1 and that there is none", code, stderr)
	}
}

func TestAGroupHasItsOwnGapsRowsAndPlaceInTheJSON(t *testing.T) {
	t.Parallel()

	repo := gittest.New(t).Dir
	writeTree(t, repo, map[string]string{
		"lib/package.json":   "{}\n",
		"lib/host.ts":        "def host\nuse host\nclass Box\n  def open\ndef many\n" + strings.Repeat("use many\n", 150),
		"two/pyproject.toml": "",
		"two/host.py":        "def host\n",
		"three/uses.py":      "use host\n",
	})
	lsptest.Install(t, repo, "typescript-language-server")
	lsptest.Install(t, repo, "basedpyright-langserver")
	home := serveTrusting(t)

	for _, tc := range []struct {
		args []string
		want string
		code int
	}{
		// What is not checked of one symbol is not said of the other.
		{[]string{"code", "show", "host", "--refs"}, `^== host at lib/host\.ts:1:5: complete: 1 declaration; 1 use in 1 place under \.\n(.+\n){3}== host at two/host\.py:1:5: partial: 1 declaration; no uses under \.; not checked: 1 file in \. \(outside two, the root of pyright\)\n(.+\n){2}partial: 2 symbols; not all of: host at two/host\.py:1:5\n$`, 4},
		// 200 rows are shared by however many symbols there are.
		{[]string{"code", "refs", "many", "lib/host.ts:many"}, `^== many: complete: 151 references in 1 file under \.; printed the first 100, --all prints every row\n(.+\n){100}== lib/host\.ts:many: complete: 151 references in 1 file under \.; printed the first 100, --all prints every row\n(.+\n){100}complete: 2 symbols\n$`, 0},
		{[]string{"code", "refs", "host", "nowhere", "--json"}, `^\{"answer":\{"state":"partial","unchecked":\[\{"what":"host at two/host\.py:1:5","why":"partial"\},\{"what":"nowhere","why":"no symbol is named nowhere [^"]+"\}\]\},"symbols":\[\{"asked":"host at lib/host\.ts:1:5","result":\{.+\},\{"asked":"nowhere","error":"[^"]+"\}\]\}\n$`, 4},
		{[]string{"code", "refs", "lib/host.ts:host", "--json"}, `^\{"references":\[`, 0},
	} {
		if stdout, stderr, code := runIn(t, repo, home, tc.args...); !regexp.MustCompile(tc.want).MatchString(stdout) || stderr != "" || code != tc.code {
			t.Errorf("nyte %v = exit %d, stderr %q, stdout\n%.1500s\nwant exit %d and a match of\n%s", tc.args, code, stderr, stdout, tc.code, tc.want)
		}
	}
	// Only a refusal of a name that several symbols share is asked about again.
	if stdout, stderr, code := runIn(t, repo, home, "code", "refs", "Box..open"); code != 2 || stdout != "" || !strings.Contains(stderr, `"Box..open" is not a name path`) {
		t.Errorf("nyte code refs Box..open = exit %d, stdout %q, stderr\n%s\nwant exit 2 and that it is not a name path", code, stdout, stderr)
	}
}

func TestANameSeveralSymbolsShareHasTheUsesOfEachApartAndIsRefusedElsewhere(t *testing.T) {
	t.Parallel()

	repo := gittest.New(t).Dir
	writeTree(t, repo, hosts)
	lsptest.Install(t, repo, "typescript-language-server")
	home, app := serveTrusting(t), filepath.Join(repo, "app")

	stdout, stderr, code := runIn(t, app, home, "code", "refs", "host")
	want := "== host at other.ts:1:5: complete: 2 references in 1 file under ..\nother.ts:1:5 declaration: def host\nother.ts:2:5 use host\n== host at ../lib/host.ts:1:5: complete: 3 references in 2 files under ..\nmain.ts:2:5 use host\n../lib/host.ts:1:5 declaration: def host\n../lib/host.ts:4:5 use host\ncomplete: 2 symbols\n"
	if code != 0 || stdout != want || stderr != "" {
		t.Errorf("nyte code refs host = exit %d, stderr %q, stdout\n%s\nwant exit 0 and\n%s", code, stderr, stdout, want)
	}
	stdout, stderr, code = runIn(t, app, home, "code", "show", "host", "--refs")
	want = "== host at other.ts:1:5: complete: 1 declaration; 1 use in 1 place under ..\nother.ts:1 function host\ndef host\nother.ts:2 use host\n== host at ../lib/host.ts:1:5: complete: 1 declaration; 2 uses in 2 places under ..\n../lib/host.ts:1 function host\ndef host\nmain.ts:2 use host\n../lib/host.ts:4 use host\ncomplete: 2 symbols\n"
	if code != 0 || stdout != want || stderr != "" {
		t.Errorf("nyte code show host --refs = exit %d, stderr %q, stdout\n%s\nwant exit 0 and\n%s", code, stderr, stdout, want)
	}
	if _, stderr, code = runIn(t, app, home, "code", "rename", "host", "guest"); code != 2 || !strings.HasPrefix(stderr, "Error: Can't choose a symbol: host names 2 symbols\n") {
		t.Errorf("nyte code rename host = exit %d, stderr\n%s\nwant exit 2: an edit never takes a name for several symbols", code, stderr)
	}

	stdout, stderr, code = runIn(t, app, home, "code", "def", "host")
	want = "Error: Can't choose a symbol: host names 2 symbols\n  Matches         other.ts:1:5 function host\n                  ../lib/host.ts:1:5 function host\n\n  Address one of them:\n    nyte code def <PATH>:host\n"
	if code != 2 || stdout != "" || stderr != want {
		t.Errorf("nyte code def host = exit %d, stdout %q, stderr\n%s\nwant exit 2 and\n%s", code, stdout, stderr, want)
	}

	_, stderr, code = runIn(t, app, home, "code", "def", "host", "--json")
	var failed struct {
		Reason string `json:"reason"`
		Data   struct {
			Matches []string `json:"matches"`
		} `json:"data"`
	}
	if err := json.Unmarshal([]byte(stderr), &failed); err != nil || code != 2 || failed.Reason != "bad_request" || len(failed.Data.Matches) != 2 || failed.Data.Matches[0] != "other.ts:1:5 function host" {
		t.Errorf("nyte code def host --json = exit %d, stderr %q (%v); want exit 2 and the matches as data", code, stderr, err)
	}

	stdout, stderr, code = runIn(t, app, home, "code", "refs", "../lib/host.ts:Other.open")
	if code != 1 || stdout != "" || !strings.HasPrefix(stderr, "Error: Can't find the symbol ../lib/host.ts:Other.open\n") || !strings.Contains(stderr, "\n                  ../lib/host.ts:3:7 method Box.open\n") || !strings.Contains(stderr, "    nyte code symbols open\n") {
		t.Errorf("nyte code refs ../lib/host.ts:Other.open = exit %d, stdout %q, stderr\n%s\nwant exit 1, the method that has the name, and where to look", code, stdout, stderr)
	}

	if _, stderr, code = runIn(t, app, home, "code", "def", "main.ts:9:1"); code != 2 || !strings.Contains(stderr, "so nothing is at app/main.ts:9:1") || !strings.Contains(stderr, "nyte code def --help") {
		t.Errorf("nyte code def at a place with no name = exit %d, stderr\n%s\nwant exit 2 with what the server said", code, stderr)
	}
}

func TestDeclarationsWithUsesInCommonAreOneAnswerThatSaysSo(t *testing.T) {
	t.Parallel()

	// Without definitions, nothing says the alias is the function's.
	repo := gittest.New(t).Dir
	writeTree(t, repo, map[string]string{"host.ts": "def host\n", "index.ts": "import host.ts\nalias host\n", "main.ts": "import index.ts\nuse host\n"})
	lsptest.Install(t, repo, "typescript-language-server", "NYTE_TEST_LACKS=definitionProvider")
	home := serveTrusting(t)

	for _, tc := range []struct {
		args []string
		want string
	}{
		{[]string{"code", "refs", "host"}, "host.ts:1:5 def host\nindex.ts:2:7 alias host\nmain.ts:2:5 use host\ncomplete: 3 references in 3 files under .; of 2 declarations with uses in common, as an interface's method and what implements it have; a row is a use of one of them or more\n"},
		{[]string{"code", "show", "host", "--refs"}, "host.ts:1 function host\ndef host\nindex.ts:1-2 variable host\nimport host.ts\nalias host\nmain.ts:2 use host\ncomplete: 2 declarations; 1 use in 1 place under .; the uses are of the 2 declarations together, which have uses in common\n"},
		// The shape is that of the question, though one answer came of it.
		{[]string{"code", "refs", "host", "--json"}, `{"answer":{"state":"complete"},"symbols":[{"asked":"host","result":{"answer":{"state":"complete"},"outside":0,"references":[{"path":"host.ts","line":1,"column":5,"text":"def host"},{"path":"index.ts","line":2,"column":7,"text":"alias host"},{"path":"main.ts","line":2,"column":5,"text":"use host"}]}}]}` + "\n"},
	} {
		if stdout, stderr, code := runIn(t, repo, home, tc.args...); stdout != tc.want || stderr != "" || code != 0 {
			t.Errorf("nyte %v = exit %d, stderr %q, stdout\n%s\nwant exit 0 and\n%s", tc.args, code, stderr, stdout, tc.want)
		}
	}
}

func TestAnAnswerThatIsNotCompleteSaysWhyAndExitsWithItsOwnCode(t *testing.T) {
	t.Parallel()

	partial := gittest.New(t).Dir
	writeTree(t, partial, map[string]string{"host.ts": "def host\nuse host\n", "notes.ts": "the host is only written about here\n"})
	lsptest.Install(t, partial, "typescript-language-server", "NYTE_TEST_LACKS=definitionProvider")
	lacking := gittest.New(t).Dir
	writeTree(t, lacking, hosts)
	lsptest.Install(t, lacking, "typescript-language-server", "NYTE_TEST_LACKS=referencesProvider")
	home := serveTrusting(t)

	stdout, stderr, code := runIn(t, partial, home, "code", "refs", "host")
	rows, last, _ := strings.Cut(stdout, "partial: ")
	if code != 4 || stderr != "" || rows != "host.ts:1:5 declaration: def host\nhost.ts:2:5 use host\n" || !strings.HasPrefix(last, "2 references in 1 file under .; not checked: ") || !strings.Contains(last, "notes.ts") || !strings.Contains(last, "definitionProvider") || strings.Count(last, "\n") != 1 {
		t.Errorf("nyte code refs host where the server can't confirm a file = exit %d, stderr %q, stdout\n%s\nwant exit 4, both rows, and one last line that says what was not checked", code, stderr, stdout)
	}
	if stdout, _, code = runIn(t, partial, home, "code", "refs", "host", "--json"); code != 4 || !strings.Contains(stdout, `"state":"partial"`) {
		t.Errorf("nyte code refs host --json = exit %d, stdout %q; want exit 4 with the partial result", code, stdout)
	}

	if stdout, stderr, code = runIn(t, lacking, home, "code", "refs", "Box.open"); code != 5 || stderr != "" || !strings.HasPrefix(stdout, "unavailable: typescript ") || !strings.Contains(stdout, "referencesProvider") || strings.Count(stdout, "\n") != 1 {
		t.Errorf("nyte code refs from a server without references = exit %d, stderr %q, stdout %q; want exit 5 and one line that says typescript has no referencesProvider", code, stderr, stdout)
	}
	if stdout, _, code = runIn(t, lacking, home, "code", "status", "lib/host.ts"); code != 0 || !regexp.MustCompile(`^typescript: ready, root \., lacks ([a-z]+ )*references( [a-z]+)*\n`).MatchString(stdout) {
		t.Errorf("nyte code status = exit %d, stdout %q; want the server with what it lacks", code, stdout)
	}
}

func TestAFileWhoseLanguageServerIsNotInstalledIsUnavailableWithWhatToInstall(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	writeTree(t, dir, map[string]string{"thing.py": "def thing\n"})
	// The guard keeps the server from asking a login shell for a longer PATH.
	home := serve(t, "PATH="+t.TempDir(), "NYTE_SHELL_ENV=1")

	const install = "install basedpyright-langserver or pyright-langserver\n"
	for _, args := range [][]string{{"code", "outline", "thing.py"}, {"code", "refs", "thing.py:1:5"}, {"code", "def", "thing.py:thing"}} {
		if stdout, stderr, code := runIn(t, dir, home, args...); code != 5 || stderr != "" || !strings.HasPrefix(stdout, "unavailable: ") || !strings.HasSuffix(stdout, install) || strings.Count(stdout, "\n") != 1 {
			t.Errorf("nyte %v = exit %d, stderr %q, stdout %q; want exit 5 and one line, unavailable: ... %s", args, code, stderr, stdout, install)
		}
	}
	if stdout, _, code := runIn(t, dir, home, "code", "status", "thing.py"); code != 0 || !strings.HasPrefix(stdout, "pyright: missing: ") || !strings.HasSuffix(stdout, install+"complete: 1 language server for thing.py\n") {
		t.Errorf("nyte code status thing.py = exit %d, stdout %q; want exit 0, pyright missing with what to install, and complete", code, stdout)
	}
}

func TestMoreThanAHundredRowsAreCutAndTheLastLineSaysSo(t *testing.T) {
	t.Parallel()

	repo := gittest.New(t).Dir
	writeTree(t, repo, map[string]string{
		"many.ts": "def host\n" + strings.Repeat("use host\n", 150),
		"deep.ts": strings.Repeat("class Box\n"+strings.Repeat("  def open\n", 60), 3),
	})
	lsptest.Install(t, repo, "typescript-language-server")
	home := serveTrusting(t)

	for _, tc := range []struct {
		args []string
		rows int
		last string
	}{
		{[]string{"code", "refs", "many.ts:host"}, 100, "complete: 151 references in 1 file under .; printed the first 100, --all prints every row"},
		{[]string{"code", "refs", "many.ts:host", "--all"}, 151, "complete: 151 references in 1 file under ."},
		{[]string{"code", "outline", "deep.ts"}, 3, "complete: 183 symbols in deep.ts; printed the 3 at the top level, --all prints every row"},
		{[]string{"code", "outline", "deep.ts", "--all"}, 183, "complete: 183 symbols in deep.ts"},
	} {
		stdout, stderr, code := runIn(t, repo, home, tc.args...)
		lines := strings.Split(strings.TrimSuffix(stdout, "\n"), "\n")
		if code != 0 || stderr != "" || len(lines) != tc.rows+1 || lines[len(lines)-1] != tc.last {
			t.Errorf("nyte %v = exit %d, stderr %q, %d lines ending %q; want exit 0, %d rows, then %q", tc.args, code, stderr, len(lines), lines[len(lines)-1], tc.rows, tc.last)
		}
	}
}

func TestACodeCommandChecksItsArgumentsThenFailsWithoutAServerAndNeverStartsOne(t *testing.T) {
	t.Parallel()

	dir, home := t.TempDir(), shortHome(t, "nk-")
	for _, tc := range []struct {
		args []string
		told string
	}{
		{[]string{"code", "refs", "main.ts:3"}, "main.ts:3 has a line and no column; a place is <PATH>:<LINE>:<COLUMN>"},
		{[]string{"code", "refs", "/etc/hosts:name"}, "/etc/hosts is outside the folder"},
		{[]string{"code", "refs"}, "nyte code refs takes a symbol"},
		{[]string{"code", "outline", "a.ts", "b.ts"}, "nyte code outline takes a file"},
		{[]string{"code", "def", "name", "--folder", filepath.Join(dir, "missing")}, "which isn't a folder"},
		{[]string{"code", "refs", "name"}, "Can't reach the Nyte server: it isn't running"},
		{[]string{"code", "status"}, "nyte server start"},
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

// shapes is a repository of two folders: lib declares a class, a kind of it
// and a function that calls its method, and app another kind and the calls of
// the function, two in a function and one outside any.
var shapes = map[string]string{
	"lib/shape.ts": "class Shape\n  def area\nclass Square\n  is Shape\n  def area\ndef total\n  call Shape.area\n",
	"app/main.ts":  "import ../lib/shape.ts\nclass Circle\n  is Shape\n  def area\ndef start\n  call total\n  call total\n\ncall total\n",
}

func TestCallsAndTypesPrintEachRowWithWhatItIsToTheSymbol(t *testing.T) {
	t.Parallel()

	repo := gittest.New(t).Dir
	writeTree(t, repo, shapes)
	lsptest.Install(t, repo, "typescript-language-server")
	flat := gittest.New(t).Dir
	writeTree(t, flat, shapes)
	lsptest.Install(t, flat, "typescript-language-server", "NYTE_TEST_LACKS=typeHierarchyProvider")
	home, app := serveTrusting(t), filepath.Join(repo, "app")

	for _, tc := range []struct {
		args []string
		want string
		code int
	}{
		{[]string{"code", "calls", "../lib/shape.ts:total"}, "main.ts:6:8 in start: call total\nmain.ts:7:8 in start: call total\nmain.ts:9:6 in main.ts: call total\ncomplete: 3 calls in 1 file under ..\n", 0},
		{[]string{"code", "calls", "../lib/shape.ts:total", "--callees"}, "../lib/shape.ts:2:7 method Shape.area\ncomplete: 1 callee\n", 0},
		{[]string{"code", "types", "main.ts:Circle"}, "../lib/shape.ts:1:7 supertype class Shape\ncomplete: 1 supertype, no subtypes under ..\n", 0},
		{[]string{"code", "types", "../lib/shape.ts:Shape"}, "main.ts:2:7 subtype class Circle\n../lib/shape.ts:3:7 subtype class Square\ncomplete: no supertypes, 2 subtypes under ..\n", 0},
		// A TypeScript server lists what names the type, so its answer is never all of it.
		{[]string{"code", "impls", "../lib/shape.ts:Shape"}, "main.ts:2:7 class Circle\n../lib/shape.ts:3:7 class Square\npartial: 2 implementations in 2 files under ..; not checked: what fits the type without naming it (typescript does not list it)\n", 4},
		{[]string{"code", "impls", "../lib/shape.ts:Shape.area"}, "main.ts:4:7 method Circle.area\n../lib/shape.ts:5:7 method Square.area\npartial: 2 implementations in 2 files under ..; not checked: what fits the type without naming it (typescript does not list it)\n", 4},
	} {
		if stdout, stderr, code := runIn(t, app, home, tc.args...); stdout != tc.want || stderr != "" || code != tc.code {
			t.Errorf("nyte %v = exit %d, stderr %q, stdout\n%s\nwant exit %d and\n%s", tc.args, code, stderr, stdout, tc.code, tc.want)
		}
	}

	stdout, stderr, code := runIn(t, app, home, "code", "types", "../lib/shape.ts:Shape", "--json")
	var both map[string]struct {
		Subtypes []struct {
			Path string `json:"path"`
		} `json:"subtypes"`
		Answer struct {
			State string `json:"state"`
		} `json:"answer"`
	}
	if err := json.Unmarshal([]byte(stdout), &both); err != nil || code != 0 || stderr != "" || len(both) != 2 || len(both["subtypes"].Subtypes) != 2 || both["subtypes"].Subtypes[0].Path != "app/main.ts" || both["supertypes"].Answer.State != "complete" {
		t.Errorf("nyte code types --json = exit %d, stderr %q, stdout %q (%v); want the two results, under supertypes and subtypes", code, stderr, stdout, err)
	}

	if stdout, stderr, code := runIn(t, flat, home, "code", "types", "Shape"); code != 5 || stderr != "" || stdout != "unavailable: typescript has no typeHierarchyProvider\n" {
		t.Errorf("nyte code types from a server without a type hierarchy = exit %d, stderr %q, stdout %q; want exit 5 and one line that says so", code, stderr, stdout)
	}
}

func TestShortNameNotesOthersOnQuestionsAndRefusesUnscopedEdit(t *testing.T) {
	t.Parallel()
	repo := gittest.New(t).Dir
	writeTree(t, repo, map[string]string{
		"main.ts": "def Close\nclass A\n  def Close\nclass B\n  def Close\nuse Close\nclass Shape\nclass Box\n  def Shape\n",
	})
	lsptest.Install(t, repo, "typescript-language-server")
	home := serveTrusting(t)

	for _, args := range [][]string{
		{"code", "def", "Close"},
		{"code", "refs", "Close"},
		{"code", "show", "Close"},
	} {
		stdout, stderr, code := runIn(t, repo, home, args...)
		if code != 0 || stderr != "" || !strings.Contains(stdout, "; 2 other symbols end in Close\n") {
			t.Errorf("nyte %v = exit %d, stderr %q, stdout\n%s\nwant exit 0 with 2 other symbols noted", args, code, stderr, stdout)
		}
	}
	if _, stderr, code := runIn(t, repo, home, "code", "rename", "Close", "Shut", "--plan"); code != 2 || !strings.Contains(stderr, "Close names 3 symbols") {
		t.Errorf("nyte code rename Close Shut --plan = exit %d, stderr\n%s\nwant exit 2 listing 3 symbols", code, stderr)
	}
	if stdout, stderr, code := runIn(t, repo, home, "code", "rename", "main.ts:Close", "Shut", "--plan"); code != 0 || stderr != "" || !strings.Contains(stdout, "complete:") {
		t.Errorf("nyte code rename main.ts:Close Shut --plan = exit %d, stderr %q, stdout\n%s\nwant exit 0 and complete", code, stderr, stdout)
	}
	if stdout, stderr, code := runIn(t, repo, home, "code", "types", "Shape"); code != 0 || stderr != "" || !strings.Contains(stdout, "; 1 other symbol ends in Shape\n") {
		t.Errorf("nyte code types Shape = exit %d, stderr %q, stdout\n%s\nwant exit 0 with 1 other symbol noted", code, stderr, stdout)
	}
}

func TestReadAtPlacesNoteIsPrintedOnLastLine(t *testing.T) {
	t.Parallel()
	root := t.TempDir()
	repo := filepath.Join(root, "repo")
	outside := filepath.Join(root, "deps", "dep.ts")
	var main strings.Builder
	main.WriteString("import ../deps/dep.ts\n")
	for range 70 {
		main.WriteString("use dep.Open\n")
	}
	writeTree(t, root, map[string]string{
		"repo/main.ts": main.String(),
		"deps/dep.ts":  "class dep\n  def Open\n",
	})
	lsptest.Install(t, repo, "typescript-language-server", "NYTE_TEST_KNOWS="+outside)
	home := serveTrusting(t)

	stdout, stderr, code := runIn(t, repo, home, "code", "def", "dep.Open")
	if code != 0 || stderr != "" || !strings.Contains(stdout, "; read at 64 of the 70 places it is written\n") {
		t.Errorf("nyte code def dep.Open = exit %d, stderr %q, stdout\n%s\nwant exit 0 with read at 64 of 70", code, stderr, stdout)
	}
}
