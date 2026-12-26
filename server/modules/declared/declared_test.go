package declared_test

import (
	"bufio"
	"fmt"
	"os"
	"path/filepath"
	"runtime"
	"slices"
	"strconv"
	"strings"
	"syscall"
	"testing"
	"time"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/internal/lsptest"
	"github.com/interfaces-lab/nyte/server/internal/nytetest"
	"github.com/interfaces-lab/nyte/server/modules/code"
	"github.com/interfaces-lab/nyte/server/modules/tests"
)

type params = map[string]any

type checked struct {
	Diagnostics []code.Diagnostic `json:"diagnostics"`
	Counts      code.Counts       `json:"counts"`
	Checkers    []code.Checker    `json:"checkers"`
	Answer      code.Answer       `json:"answer"`
}

// rows writes each finding on a line, with who found it.
func (c checked) rows() []string {
	lines := make([]string, len(c.Diagnostics))
	for i, d := range c.Diagnostics {
		lines[i] = fmt.Sprintf("%s:%d:%d %s by %s: %s %s: %s", d.Path, d.Line, d.Column, d.Severity, strings.Join(d.Checkers, "+"), d.Source, d.Code, strings.ReplaceAll(d.Message, "\n", " / "))
	}
	return lines
}

// ran writes each checker with how many files it checked.
func (c checked) ran() []string {
	lines := make([]string, len(c.Checkers))
	for i, checker := range c.Checkers {
		lines[i] = fmt.Sprintf("%s %d", checker.Name, checker.Files)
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

func check(t *testing.T, owner *nytetest.Client, dir string, paths ...string) checked {
	t.Helper()
	return owner.Call("code.check", params{"folder": dir, "paths": paths, "severity": "hint"}).Decode[checked]("")
}

func trust(owner *nytetest.Client, dir string) {
	owner.Call("workspace.trust", params{"folder": dir, "trusted": true}).AssertOK()
}

func TestADeclaredCheckersFindingsAreListedBesideALanguageServers(t *testing.T) {
	t.Parallel()
	dir := tree(t, map[string]string{
		"package.json":          "{}\n",
		"src/b.ts":              "// 😀 an astral character before the finding moves its column\nconst s = \"😀\"; debugger;\nexport function f(a: number) { return eval(\"a\") + s; }\nbad type\n",
		".reports/oxlint.sarif": testdata(t, "oxlint.sarif"),
		// oxlint exits 1 when a finding is an error, and its SARIF counts
		// columns in bytes.
		".nyte/code.json": `{"version": 1, "checkers": [{"name": "oxlint", "files": ["*.ts"], "command": "cat .reports/oxlint.sarif; exit 1", "reader": "sarif", "columns": "bytes"}]}`,
	})
	lsptest.Install(t, dir, "typescript-language-server")
	owner := nytetest.New(t).Owner()
	trust(owner, dir)

	first := owner.Call("code.check", params{"folder": dir, "severity": "hint"})
	got := first.Decode[checked]("")
	differ(t, "the findings of both checkers", got.rows(), []string{
		"src/b.ts:2:17 warning by oxlint: oxlint eslint(no-debugger): `debugger` statement is not allowed",
		"src/b.ts:3:19 warning by oxlint: oxlint eslint(no-unused-vars): Parameter 'a' is declared but never used. Unused parameters should start with a '_'.",
		"src/b.ts:3:39 error by oxlint: oxlint eslint(no-eval): eval can be harmful.",
		"src/b.ts:4:1 error by typescript: fake bad: type",
	})
	differ(t, "the checkers", got.ran(), []string{"oxlint 1", "typescript 1"})
	if got.Counts != (code.Counts{Errors: 2, Warnings: 2}) || got.Diagnostics[0].Text != `const s = "😀"; debugger;` {
		t.Errorf("the counts are %+v and the first finding's line %q, want 2 errors, 2 warnings and the line as it is on disk", got.Counts, got.Diagnostics[0].Text)
	}
	if want := (code.Answer{State: code.Complete, Checked: "1 file"}); !slices.Equal(unchecked(got.Answer), nil) || got.Answer.State != want.State || got.Answer.Checked != want.Checked || got.Answer.Provider != "" {
		t.Errorf("the answer is %+v, want %+v", got.Answer, want)
	}
	again := owner.Call("code.check", params{"folder": dir, "severity": "hint"})
	if a, b := string(first.JSON().Raw("")), string(again.JSON().Raw("")); a != b {
		t.Errorf("the same call answered\n%s\nand then\n%s", a, b)
	}

	// With only errors listed, the counts still cover every checker.
	errors := owner.Call("code.check", params{"folder": dir}).Decode[checked]("")
	if len(errors.Diagnostics) != 2 || errors.Counts != got.Counts {
		t.Errorf("down to errors there are %q and %+v, want the two errors and the same counts", errors.rows(), errors.Counts)
	}
}

func TestNothingAFolderDeclaresIsStartedUntilItsOwnerTrustsIt(t *testing.T) { //nolint:paralleltest // It sets the PATH.
	dir := tree(t, map[string]string{
		"package.json":    "{}\n",
		"src/a.ts":        "bad type\n",
		".nyte/code.json": `{"version": 1, "checkers": [{"name": "lint", "files": ["*.ts"], "command": "touch ran; echo 'src/a.ts:1:5: lint says no'", "reader": "lines"}]}`,
	})
	lsptest.OnPath(t, "tsgo")
	owner := nytetest.New(t).Owner()
	ran := func() bool {
		_, err := os.Stat(filepath.Join(dir, "ran"))
		return err == nil
	}

	got := check(t, owner, dir)
	differ(t, "the findings in a folder nobody trusted", got.rows(), []string{"src/a.ts:1:1 error by typescript: fake bad: type"})
	differ(t, "what was not checked there", unchecked(got.Answer), []string{"lint (declared in .nyte/code.json, not run: the folder is not trusted)"})
	differ(t, "the files that checker did not check", got.Answer.Unchecked[0].Files, []string{"src/a.ts"})
	if ran() || got.Answer.State != code.Partial {
		t.Errorf("the checker ran: %v, and the answer is %+v; want it not started and the answer partial", ran(), got.Answer)
	}

	// The file can't trust its own folder: a field for that is no field.
	write(t, dir, map[string]string{".nyte/code.json": `{"version": 1, "trusted": true, "checkers": [{"name": "lint", "files": ["*.ts"], "command": "touch ran", "reader": "lines"}]}`})
	got = check(t, owner, dir)
	differ(t, "what was not checked with a file that says it is trusted", unchecked(got.Answer), []string{".nyte/code.json (not used: unknown field /trusted)"})
	if ran() {
		t.Error("a file that says it is trusted started its checker")
	}

	write(t, dir, map[string]string{".nyte/code.json": `{"version": 1, "checkers": [{"name": "lint", "files": ["*.ts"], "command": "touch ran; echo 'src/a.ts:1:5: lint says no'", "reader": "lines"}]}`})
	trust(owner, dir)
	got = check(t, owner, dir)
	differ(t, "the findings once the owner trusts the folder", got.rows(), []string{
		"src/a.ts:1:1 error by typescript: fake bad: type",
		"src/a.ts:1:5 error by lint:  : lint says no",
	})
	if !ran() || got.Answer.State != code.Complete {
		t.Errorf("the checker ran: %v, and the answer is %+v; want it run and the answer complete", ran(), got.Answer)
	}

	// The file is read by each call, as it is then, and trust can be taken back.
	write(t, dir, map[string]string{".nyte/code.json": `{"version": 1, "checkers": [{"name": "lint", "files": ["*.ts"], "command": "echo 'src/a.ts:1:7: lint changed its mind'", "reader": "lines", "severity": "warning"}]}`})
	differ(t, "the findings once the file changed", check(t, owner, dir).rows(), []string{
		"src/a.ts:1:1 error by typescript: fake bad: type",
		"src/a.ts:1:7 warning by lint:  : lint changed its mind",
	})
	owner.Call("workspace.trust", params{"folder": dir, "trusted": false}).AssertOK()
	differ(t, "what was not checked once trust is taken back", unchecked(check(t, owner, dir).Answer), []string{"lint (declared in .nyte/code.json, not run: the folder is not trusted)"})
}

func TestEachFormatOfFindingsIsReadByItsReader(t *testing.T) {
	t.Parallel()
	dir := tree(t, map[string]string{
		"package.json":               "{}\n",
		"src/list.tsx":               "export const List = () => null;\n",
		"db/x.sql":                   "select 1;\n",
		"db/y.sql":                   "select 2;\n",
		"style.css":                  "a{}\n",
		"notes.md":                   "words\n",
		"deps.lock":                  "\n",
		".reports/react-doctor.json": testdata(t, "react-doctor.json"),
		".nyte/code.json": `{"version": 1, "checkers": [
			{"name": "react-doctor", "files": ["*.tsx"], "command": "cat .reports/react-doctor.json", "reader": "react-doctor"},
			{"name": "sql", "files": ["db/**"], "command": "echo 'db/x.sql:3:5: warning: shadows a column' >&2; echo 'db/x.sql:7: no such table'; echo 'this line is no finding'; echo 'other.sql:1:1: not a file that was asked about'", "reader": "lines"},
			{"name": "fmt", "files": ["*.css"], "command": "echo 'Checking formatting...'; echo 'style.css (3ms)'; exit 1", "reader": "lines", "pattern": "^(?P<path>\\S+) \\(\\d+ms\\)$", "severity": "warning"},
			{"name": "gate", "files": ["*.lock"], "command": "echo 'the lock is stale, as of 12:03:07'; exit 1"},
			{"name": "spell", "files": ["*.md"], "command": "true"}
		]}`,
	})
	lsptest.Install(t, dir, "typescript-language-server")
	owner := nytetest.New(t).Owner()
	trust(owner, dir)

	got := check(t, owner, dir)
	differ(t, "the findings of each reader", got.rows(), []string{
		".:0:0 error by gate:  : gate exited 1",
		"db/x.sql:3:5 warning by sql:  : shadows a column",
		"db/x.sql:7:1 error by sql:  : no such table",
		"src/list.tsx:4:12 warning by react-doctor: react-doctor no-array-index-key: Array index used as a key: rows keep the wrong state when the list changes order.",
		"src/list.tsx:9:3 error by react-doctor: react-doctor no-fetch-in-effect: fetch() inside an effect races with unmount.",
		"style.css:0:0 warning by fmt:  : fmt flags it",
	})
	differ(t, "the checkers", got.ran(), []string{"fmt 1", "gate 1", "react-doctor 1", "spell 1", "sql 2", "typescript 1"})
	if got.Answer.State != code.Complete || got.Answer.Checked != "6 files" {
		t.Errorf("the answer is %+v, want complete over 6 files", got.Answer)
	}

	// A checker is asked only when it covers a path asked.
	one := check(t, owner, dir, "notes.md")
	differ(t, "the checkers for one file", one.ran(), []string{"spell 1"})
	if one.Answer.State != code.Complete || one.Answer.Provider != "spell" {
		t.Errorf("the answer for one file is %+v, want complete by spell", one.Answer)
	}
}

func TestACheckerIsToldThePathsAskedAsItsRowWritesThem(t *testing.T) {
	t.Parallel()
	dir := tree(t, map[string]string{
		"web/a.css":      "a{}\n",
		"web/deep/b.css": "b{}\n",
		"api/mod.marker": "",
		"api/in/c.css":   "c{}\n",
		"api/in/d.css":   "d{}\n",
		"other/e.css":    "e{}\n",
		".nyte/code.json": `{"version": 1, "checkers": [
			{"name": "whole", "files": ["*.css"], "command": "echo whole {paths} >> said.log", "all": "."},
			{"name": "paths", "files": ["*.css"], "command": "echo paths {paths} >> said.log", "all": ".", "folder": "{path}/", "file": "{path}"},
			{"name": "marked", "files": ["*.css"], "marker": "mod.marker", "command": "echo marked {paths} >> said.log", "all": "./...", "folder": "./{path}/...", "file": "./{dir}"}
		]}`,
	})
	owner := nytetest.New(t).Owner()
	trust(owner, dir)
	said := func(where string) []string {
		t.Helper()
		text, err := os.ReadFile(filepath.Join(dir, where, "said.log"))
		if err != nil {
			return nil
		}
		_ = os.Remove(filepath.Join(dir, where, "said.log"))
		lines := strings.Split(strings.TrimSpace(string(text)), "\n")
		slices.Sort(lines)
		return lines
	}

	got := check(t, owner, dir)
	differ(t, "the checkers for the folder", got.ran(), []string{"marked 2", "paths 5", "whole 5"})
	differ(t, "what the commands in the folder were told for the folder", said("."), []string{"paths .", "whole ."})
	differ(t, "what the command in the marked folder was told for the folder", said("api"), []string{"marked ./..."})

	got = check(t, owner, dir, "web/deep", "web/a.css", "api/in/c.css", "api/in/d.css")
	differ(t, "the checkers for some paths", got.ran(), []string{"marked 2", "paths 4", "whole 4"})
	differ(t, "what the commands in the folder were told for some paths", said("."), []string{"paths web/deep/ web/a.css api/in/c.css api/in/d.css", "whole ."})
	differ(t, "what the command in the marked folder was told for two files of one folder", said("api"), []string{"marked ./in"})

	got = check(t, owner, dir, "other")
	differ(t, "the checkers for a folder outside the marked one", got.ran(), []string{"paths 1", "whole 1"})
	if marked := said("api"); marked != nil {
		t.Errorf("the checker of the marked folder ran for a path outside it: %q", marked)
	}
}

func TestAReportAnEarlierRunLeftIsNotReadAndTheSpacesOfACommandStay(t *testing.T) {
	t.Parallel()
	const report = `{"version": "2.1.0", "runs": [{"tool": {"driver": {"name": "lint"}}, "results": [{"ruleId": "r", "level": "error", "message": {"text": "found"}, "locations": [{"physicalLocation": {"artifactLocation": {"uri": "a.txt"}, "region": {"startLine": 1}}}]}]}]}`
	dir := tree(t, map[string]string{
		"a.txt":           "",
		"report.json":     report,
		".nyte/code.json": `{"version": 1, "checkers": [{"name": "lint", "files": ["*.txt"], "command": "echo 'two  spaces' > said; test -e crash || cp report.json out.sarif; exit 1", "reader": "sarif", "report": "out.sarif"}]}`,
	})
	owner := nytetest.New(t).Owner()
	trust(owner, dir)

	for range 2 {
		got := check(t, owner, dir)
		if got.Answer.State != code.Complete || len(got.Diagnostics) != 1 {
			t.Errorf("a run that wrote its report ends %+v with %q, want its one finding", got.Answer, got.rows())
		}
	}
	if said, _ := os.ReadFile(filepath.Join(dir, "said")); string(said) != "two  spaces\n" {
		t.Errorf("the command said %q, want the two spaces its row has", said)
	}
	write(t, dir, map[string]string{"crash": ""})
	got := check(t, owner, dir)
	differ(t, "the findings of a run that crashed before it wrote", got.rows(), nil)
	differ(t, "what was not checked", unchecked(got.Answer), []string{"lint (wrote no report; it exited 1)"})
}

func TestACheckerThatDoesNotRunToItsEndIsNamedAndNothingIsListedForIt(t *testing.T) {
	t.Parallel()
	const unfinished = `{"version": "2.1.0", "runs": [{"tool": {"driver": {"name": "half"}}, "invocations": [{"executionSuccessful": false, "toolExecutionNotifications": [{"level": "error", "message": {"text": "ran out of memory in rule 7"}}]}], "results": [{"ruleId": "r", "level": "error", "message": {"text": "found before it stopped"}, "locations": [{"physicalLocation": {"artifactLocation": {"uri": "a.x5"}, "region": {"startLine": 1}}}]}]}]}`
	const finished = `{"version": "2.1.0", "runs": [{"tool": {"driver": {"name": "whole"}}, "invocations": [{"executionSuccessful": true}], "results": [{"ruleId": "r", "level": "note", "message": {"text": "a note"}, "locations": [{"physicalLocation": {"artifactLocation": {"uri": "a.x7"}, "region": {"startLine": 1, "startColumn": 2}}}]}]}]}`
	dir := tree(t, map[string]string{
		"a.x1": "", "a.x2": "", "a.x3": "", "a.x4": "", "a.x5": "", "a.x6": "", "a.x7": "",
		".reports/unfinished.sarif": unfinished,
		".reports/finished.sarif":   finished,
		".nyte/code.json": `{"version": 1, "checkers": [
			{"name": "crashes", "files": ["*.x1"], "command": "echo 'config is broken' >&2; exit 2", "reader": "sarif"},
			{"name": "garbled", "files": ["*.x2"], "command": "echo 'Checked 3 files'", "reader": "sarif"},
			{"name": "absent", "files": ["*.x3"], "needs": "no-such-program", "command": "no-such-program"},
			{"name": "silent", "files": ["*.x4"], "command": "echo '{\"version\": \"2.1.0\", \"runs\": []}'; exit 1", "reader": "sarif"},
			{"name": "half", "files": ["*.x5"], "command": "cat .reports/unfinished.sarif", "reader": "sarif"},
			{"name": "unwritten", "files": ["*.x6"], "command": "true", "reader": "sarif", "report": "{tmp}/report.sarif"},
			{"name": "whole", "files": ["*.x7"], "command": "cat .reports/finished.sarif; exit 9", "reader": "sarif", "exit": {"clean": [0], "findings": [9]}}
		]}`,
	})
	owner := nytetest.New(t).Owner()
	trust(owner, dir)

	got := check(t, owner, dir)
	gaps := unchecked(got.Answer)
	for i, gap := range gaps {
		// What a JSON reader says of text that is no JSON is its own.
		if before, _, ok := strings.Cut(gap, "as sarif: "); ok {
			gaps[i] = before + "as sarif: ...; it exited 0)"
		}
	}
	differ(t, "what was not checked", gaps, []string{
		"absent (no-such-program is not installed: it is not on the PATH of the Nyte server)",
		"crashes (exited 2: config is broken)",
		"garbled (its output can't be read as sarif: ...; it exited 0)",
		"half (ran out of memory in rule 7)",
		"silent (exited 1, and its report names no finding)",
		"unwritten (wrote no report; it exited 0)",
	})
	differ(t, "the findings, which are those of the one that ran to its end", got.rows(), []string{"a.x7:1:2 information by whole: whole r: a note"})
	differ(t, "the checkers that ran to their end", got.ran(), []string{"whole 1"})
	if got.Answer.State != code.Partial {
		t.Errorf("the answer is %+v, want partial", got.Answer)
	}
}

// slow is a folder whose checker starts a process, writes that process's ID
// and its own to a FIFO, and waits.
func slow(t *testing.T) (dir, fifo string) {
	t.Helper()
	fifo = filepath.Join(t.TempDir(), "started")
	if err := syscall.Mkfifo(fifo, 0o600); err != nil {
		t.Fatal(err)
	}
	return tree(t, map[string]string{
		"a.txt":           "",
		".nyte/code.json": `{"version": 1, "checkers": [{"name": "slow", "files": ["*.txt"], "timeout": 7, "command": "sleep 600 & echo $! $$ > '` + fifo + `'; wait"}]}`,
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
		t.Fatalf("the checker wrote %q, want the IDs of two processes that run", said)
	}
	return pids
}

// reaped waits until processes that were killed are gone, which they are once
// the system has taken their exits.
func reaped(t *testing.T, pids []int) {
	t.Helper()
	deadline := time.Now().Add(nytetest.Patience)
	for _, pid := range pids {
		for syscall.Kill(pid, 0) != syscall.ESRCH {
			if time.Now().After(deadline) {
				t.Fatalf("process %d is still there after %s", pid, nytetest.Patience)
			}
			runtime.Gosched()
		}
	}
}

func TestATimeoutEndsEverythingACheckerStartedAndNamesIt(t *testing.T) {
	t.Parallel()
	dir, fifo := slow(t)
	app := nytetest.New(t)
	trust(app.Owner(), dir)

	running := app.Owner().Watch("code.check", params{"folder": dir})
	pids := started(t, fifo)
	app.Clock().Pass(7 * time.Second)
	got := running.End().Decode[checked]("")
	reaped(t, pids)
	differ(t, "what was not checked", unchecked(got.Answer), []string{"slow (timed out after 7 s)"})
	if got.Answer.State != code.Partial || len(got.Diagnostics) != 0 || len(got.Checkers) != 0 {
		t.Errorf("the answer is %+v with %q, want partial with nothing listed", got.Answer, got.rows())
	}
}

func TestCancelingTheCallEndsEverythingACheckerStarted(t *testing.T) {
	t.Parallel()
	dir, fifo := slow(t)
	app := nytetest.New(t)
	trust(app.Owner(), dir)

	running := app.Owner().Watch("code.check", params{"folder": dir})
	pids := started(t, fifo)
	running.Cancel()
	running.End().AssertCode(api.CodeCanceled)
	for deadline := time.Now().Add(nytetest.Patience); app.Server().API.Running()["code.check"] > 0; runtime.Gosched() {
		if time.Now().After(deadline) {
			t.Fatalf("the canceled call still runs after %s", nytetest.Patience)
		}
	}
	reaped(t, pids)
}

func TestUnsavedTextIsCheckedByADeclaredServerAndNamedAsNotCheckedByACommand(t *testing.T) {
	t.Parallel()
	dir := tree(t, map[string]string{
		"notes.txt": "bad saved\n",
		"other.txt": "fine\n",
		".nyte/code.json": `{"version": 1, "checkers": [
			{"name": "disk", "files": ["*.txt"], "command": "awk '/^bad/ {print FILENAME \":\" FNR \":1: \" $0}' {paths}", "file": "{path}", "all": "notes.txt other.txt", "reader": "lines"},
			{"name": "live", "files": ["*.txt"], "server": {"command": ["fake-lint"], "languages": {".txt": "plaintext"}, "ready": "refresh"}}
		]}`,
	})
	// It finds nothing until it has loaded, and then asks to be asked again.
	lsptest.Install(t, dir, "fake-lint", "NYTE_TEST_CONFIGURES=1")
	owner := nytetest.New(t).Owner()
	trust(owner, dir)

	got := check(t, owner, dir)
	differ(t, "the findings on disk", got.rows(), []string{
		"notes.txt:1:1 error by disk:  : bad saved",
		"notes.txt:1:1 error by live: fake bad: saved",
	})
	differ(t, "the checkers", got.ran(), []string{"disk 2", "live 2"})
	if got.Answer.State != code.Complete {
		t.Errorf("the answer is %+v, want complete", got.Answer)
	}

	document := owner.Watch("documents.open", params{"folder": dir, "path": "notes.txt"})
	owner.Call("documents.change", params{
		"folder": dir, "path": "notes.txt", "version": document.Next().Decode[int]("version"),
		"changes": []params{{"text": "fine\nbad unsaved\n"}},
	}).AssertOK()
	got = check(t, owner, dir)
	differ(t, "the findings with unsaved text", got.rows(), []string{"notes.txt:2:1 error by live: fake bad: unsaved"})
	differ(t, "what was not checked with unsaved text", unchecked(got.Answer), []string{"notes.txt (an editor holds unsaved text, and disk reads the disk)"})
	differ(t, "the checkers with unsaved text", got.ran(), []string{"disk 1", "live 2"})
	if got.Answer.State != code.Partial || got.Diagnostics[0].Text != "bad unsaved" {
		t.Errorf("the answer is %+v and the finding's line %q, want partial and the unsaved line", got.Answer, got.Diagnostics[0].Text)
	}

	// No editor's request reaches a server declared for what it finds.
	owner.Call("language.request", params{"folder": dir, "path": "notes.txt", "method": "textDocument/hover", "params": params{}}).AssertCode(api.CodeNotFound)
	if servers := owner.Call("language.status", params{"folder": dir, "path": "notes.txt"}).Decode[[]any]("servers"); len(servers) != 0 {
		t.Errorf("language.status lists %v for a file only a declared server is shown", servers)
	}
}

func TestTwoCheckersThatSayTheSameOfAPlaceMakeOneFindingThatNamesBoth(t *testing.T) {
	t.Parallel()
	dir := tree(t, map[string]string{
		"a.txt": "bad word\n",
		".nyte/code.json": `{"version": 1, "checkers": [
			{"name": "first", "files": ["*.txt"], "command": "echo 'a.txt:1:1: warning: word'; echo 'a.txt:1:1: only first'", "reader": "lines", "pattern": "^(?P<path>[^:]+):(?P<line>\\d+):(?P<column>\\d+): (?:(?P<severity>warning): )?(?P<message>.*)$"},
			{"name": "second", "files": ["*.txt"], "server": {"command": ["fake-lint"], "languages": {".txt": "plaintext"}}}
		]}`,
	})
	lsptest.Install(t, dir, "fake-lint")
	owner := nytetest.New(t).Owner()
	trust(owner, dir)

	// The server's finding has the code bad, so it is another finding than
	// the command's until the command gives the same code.
	got := check(t, owner, dir)
	differ(t, "the findings where the codes differ", got.rows(), []string{
		"a.txt:1:1 error by first:  : only first",
		"a.txt:1:1 warning by first:  : word",
		"a.txt:1:1 error by second: fake bad: word",
	})
	write(t, dir, map[string]string{".nyte/code.json": `{"version": 1, "checkers": [
		{"name": "first", "files": ["*.txt"], "command": "echo 'a.txt:1:1: warning bad: word'", "reader": "lines", "pattern": "^(?P<path>[^:]+):(?P<line>\\d+):(?P<column>\\d+): (?P<severity>\\w+) (?P<code>\\w+): (?P<message>.*)$"},
		{"name": "second", "files": ["*.txt"], "server": {"command": ["fake-lint"], "languages": {".txt": "plaintext"}}}
	]}`})
	got = check(t, owner, dir)
	differ(t, "the finding both made", got.rows(), []string{"a.txt:1:1 error by first+second: fake bad: word"})
	if got.Counts != (code.Counts{Errors: 1}) {
		t.Errorf("the counts are %+v, want the one finding counted once, as the worse of its severities", got.Counts)
	}
}

func TestAFileThatCantBeUsedIsNamedByEveryCallAndTheBuiltInRowsWork(t *testing.T) {
	t.Parallel()
	for name, file := range map[string]struct{ text, why string }{
		"a misspelt field":   {`{"version": 1, "checkers": [{"name": "lint", "files": ["*.ts"], "comand": "true"}]}`, "unknown field /checkers/0/comand"},
		"text that is cut":   {`{"version": 1, "checkers": [`, `it is not JSON: unexpected EOF within "/checkers" after offset 28`},
		"another version":    {`{"version": 2}`, "version is 2, and this server reads version 1"},
		"an unknown reader":  {`{"version": 1, "checkers": [{"name": "lint", "files": ["*.ts"], "command": "true", "reader": "xml"}]}`, `/checkers/0: reader is "xml"; it is sarif, react-doctor or lines`},
		"a misspelt server":  {`{"version": 1, "providers": {"golps": {"wrap": ["sh"]}}}`, "/providers/golps names no built-in language server"},
		"a runner's reader":  {`{"version": 1, "runners": [{"name": "mine", "marker": "package.json", "command": "true", "reader": "xunit"}]}`, `/runners/0: reader is "xunit"; it is one of go-test-json, junit, tap`},
		"a bad expression":   {`{"version": 1, "runners": [{"name": "mine", "marker": "package.json", "command": "true", "matches": "("}]}`, "/runners/0: matches is not a regular expression: error parsing regexp: missing closing ): `^(?:()$`"},
		"a wrong type":       {`{"version": 1, "untested": "."}`, "wrong type of value at /untested"},
		"a name taken twice": {`{"version": 1, "checkers": [{"name": "lint", "files": ["*.ts"], "command": "true"}, {"name": "lint", "files": ["*.ts"], "command": "true"}]}`, "/checkers/1: name is lint, as an earlier checker's is"},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			dir := tree(t, map[string]string{
				"package.json":    `{"scripts": {"test": "echo ran"}}`,
				"src/a.ts":        "bad type\n",
				".nyte/code.json": file.text,
			})
			lsptest.Install(t, dir, "typescript-language-server")
			owner := nytetest.New(t).Owner()
			trust(owner, dir)

			got := check(t, owner, dir)
			differ(t, "the findings of the built-in row", got.rows(), []string{"src/a.ts:1:1 error by typescript: fake bad: type"})
			differ(t, "what a check did not check", unchecked(got.Answer), []string{".nyte/code.json (not used: " + file.why + ")"})
			if got.Answer.State != code.Partial || got.Answer.Declared != "" {
				t.Errorf("the check's answer is %+v, want partial, with the file named once", got.Answer)
			}

			status := owner.Call("code.status", params{"folder": dir, "path": "src/a.ts"}).Decode[code.Answer]("answer")
			if want := ".nyte/code.json not used: " + file.why; status.State != code.Complete || status.Declared != want {
				t.Errorf("an answer about the provider is %+v, want complete and declared %q", status, want)
			}

			ran := owner.Call("tests.run", params{"folder": dir}).Decode[struct {
				Runs   []tests.Run `json:"runs"`
				Answer code.Answer `json:"answer"`
			}]("")
			if len(ran.Runs) != 1 || ran.Runs[0].Runner != "script" || ran.Runs[0].Output != "ran" {
				t.Errorf("the tests ran as %+v, want the built-in row for a script", ran.Runs)
			}
			if want := ".nyte/code.json (not used: " + file.why + ")"; !slices.Contains(unchecked(ran.Answer), want) {
				t.Errorf("the tests' answer leaves unchecked %q, want %q among them", unchecked(ran.Answer), want)
			}
		})
	}
}

type ran struct {
	Runs     []tests.Run  `json:"runs"`
	Counts   tests.Counts `json:"counts"`
	Unserved []string     `json:"unserved"`
	Untested []string     `json:"untested"`
	Answer   code.Answer  `json:"answer"`
}

// runs writes each run as its runner, its folder and its command.
func (r ran) runs() []string {
	lines := make([]string, len(r.Runs))
	for i, run := range r.Runs {
		lines[i] = fmt.Sprintf("%s in %s: %s", run.Runner, run.Folder, run.Command)
	}
	return lines
}

func TestADeclaredRunnerIsTriedBeforeTheBuiltInRowsAndAPackageCanBeSaidToHaveNoTests(t *testing.T) {
	t.Parallel()
	dir := tree(t, map[string]string{
		"package.json":      `{"name": "root", "scripts": {"test": "exit 1"}}`,
		"run.sh":            "echo 'TAP version 13'; echo \"ok 1 - adds $1\"; echo '1..1'\n",
		"lib/package.json":  `{"name": "lib", "scripts": {"test": "echo lib ran"}}`,
		"docs/package.json": `{"name": "docs", "scripts": {"test": "echo 'no tests here' >&2; exit 1"}}`,
		".nyte/code.json": `{"version": 1,
			"runners": [{"name": "mine", "marker": "package.json", "field": "/name", "matches": "root", "command": "sh run.sh {paths}", "all": "everything", "reader": "tap"}],
			"untested": ["docs"]}`,
	})
	owner := nytetest.New(t).Owner()

	// In a folder nobody trusted the built-in rows run, as without the file.
	got := owner.Call("tests.run", params{"folder": dir}).Decode[ran]("")
	differ(t, "the runs in a folder nobody trusted", got.runs(), []string{"script in docs: echo 'no tests here' >&2; exit 1", "script in lib: echo lib ran"})
	for _, want := range []string{
		". (.nyte/code.json declares runner mine, not used: the folder is not trusted)",
		"docs (.nyte/code.json declares that it has no tests, not used: the folder is not trusted)",
	} {
		if !slices.Contains(unchecked(got.Answer), want) {
			t.Errorf("what was not checked is %q, want %q among it", unchecked(got.Answer), want)
		}
	}
	if got.Untested != nil {
		t.Errorf("untested is %q in a folder nobody trusted", got.Untested)
	}

	trust(owner, dir)
	got = owner.Call("tests.run", params{"folder": dir}).Decode[ran]("")
	differ(t, "the runs once the owner trusts the folder", got.runs(), []string{"mine in .: sh run.sh everything", "script in lib: echo lib ran"})
	differ(t, "the packages said to have no tests", got.Untested, []string{"docs"})
	// lib's script has no reader, which is the one thing left unchecked.
	differ(t, "what was not checked", unchecked(got.Answer), []string{"lib (no reader for what script prints; it exited 0)"})
	if got.Counts != (tests.Counts{Passed: 1}) || got.Unserved != nil {
		t.Errorf("the counts are %+v and unserved %q, want the declared runner's one test and no package unserved", got.Counts, got.Unserved)
	}

	// A package said to have no tests is not run when it is asked for itself.
	alone := owner.Call("tests.run", params{"folder": dir, "paths": []string{"docs"}}).Decode[ran]("")
	if alone.Answer.State != code.Unavailable || alone.Answer.Reason != "docs: .nyte/code.json says it has no tests" || len(alone.Runs) != 0 {
		t.Errorf("a run of the package alone answers %+v with %q, want nothing run, for that reason", alone.Answer, alone.runs())
	}
}

func TestAProviderIsStartedAsTheFolderDeclaresAndNotSharedWithAFolderThatDoesNot(t *testing.T) { //nolint:paralleltest // It sets the PATH.
	dir := tree(t, map[string]string{
		"pkg/package.json": "{}\n",
		"pkg/a.ts":         "bad type\n",
		"wrap.sh":          "WRAPPED=yes exec \"$@\"\n",
		".nyte/code.json": `{"version": 1, "providers": {"typescript": {
			"wrap": ["sh", "{folder}/wrap.sh"],
			"env": {"FLAG": "{folder}/flag"},
			"options": {"preferences": {"quotePreference": "single"}, "extra": true}}}}`,
	})
	log := filepath.Join(dir, "started.log")
	lsptest.OnPath(t, "tsgo", "NYTE_TEST_NAME=tsgo", "NYTE_TEST_STARTED='"+log+"'")
	owner := nytetest.New(t).Owner()
	starts := func() []string {
		t.Helper()
		text, _ := os.ReadFile(log)
		var lines []string
		for line := range strings.Lines(string(text)) {
			name, rest, _ := strings.Cut(strings.TrimSpace(line), " options=")
			has := []string{name}
			for option, said := range map[string]string{`"includeCompletionsForModuleExports":true`: "with the row's options", `"quotePreference":"single"`: "single quotes", `"extra":true`: "extra"} {
				if strings.Contains(rest, option) {
					has = append(has, said)
				}
			}
			slices.Sort(has[1:])
			lines = append(lines, strings.Join(has, ", "))
		}
		return lines
	}
	const plain, wrapped = "tsgo wrapped= flag=, with the row's options", "tsgo wrapped=yes flag=%s/flag, extra, single quotes, with the row's options"

	got := check(t, owner, dir)
	differ(t, "the findings in a folder nobody trusted", got.rows(), []string{"pkg/a.ts:1:1 error by typescript: fake bad: type"})
	differ(t, "the servers started in a folder nobody trusted", starts(), []string{plain})
	if want := ".nyte/code.json declares how typescript starts, not used: the folder is not trusted"; got.Answer.State != code.Complete || got.Answer.Declared != want {
		t.Errorf("the answer is %+v, want complete and declared %q", got.Answer, want)
	}

	status := func() string {
		return owner.Call("language.status", params{"folder": dir, "path": "pkg/a.ts"}).Decode[string]("servers.0.declared")
	}
	if said, want := status(), got.Answer.Declared; said != want {
		t.Errorf("language.status says %q of what is declared, want %q", said, want)
	}

	trust(owner, dir)
	got = check(t, owner, dir)
	differ(t, "the servers started once the owner trusts the folder", starts(), []string{plain, fmt.Sprintf(wrapped, dir)})
	if got.Answer.State != code.Complete || got.Answer.Declared != "" || len(got.Diagnostics) != 1 {
		t.Errorf("the answer is %+v with %q, want complete, the declaration used", got.Answer, got.rows())
	}
	check(t, owner, dir)
	differ(t, "the servers started after a second call", starts(), []string{plain, fmt.Sprintf(wrapped, dir)})

	// A call that names the package as its folder has the same root and no
	// declaration: it gets one of its own, which runs in the trusted folder.
	inside := check(t, owner, filepath.Join(dir, "pkg"))
	differ(t, "the servers started for a folder that declares nothing", starts(), []string{plain, fmt.Sprintf(wrapped, dir), plain})
	if inside.Answer.Declared != "" || len(inside.Diagnostics) != 1 {
		t.Errorf("the answer for the package's own folder is %+v with %q", inside.Answer, inside.rows())
	}

	// Another declaration is another server.
	write(t, dir, map[string]string{".nyte/code.json": `{"version": 1, "providers": {"typescript": {"env": {"FLAG": "other"}}}}`})
	check(t, owner, dir)
	differ(t, "the servers started once the file declares something else", starts(), []string{plain, fmt.Sprintf(wrapped, dir), plain, "tsgo wrapped= flag=other, with the row's options"})
}

func TestAnUnavailableAnswerSaysWhatTheFolderDeclaresThatWasNotUsed(t *testing.T) {
	bin := t.TempDir()
	write(t, bin, map[string]string{"gopls": "#!/bin/sh\necho no toolchain here >&2\nexit 3\n"})
	if err := os.Chmod(filepath.Join(bin, "gopls"), 0o755); err != nil {
		t.Fatal(err)
	}
	t.Setenv("PATH", bin+":"+os.Getenv("PATH"))
	lsptest.OnPath(t, "tsgo", "NYTE_TEST_LACKS=definitionProvider")
	dir := tree(t, map[string]string{
		"package.json":    "{}\n",
		"src/a.ts":        "bad type\n",
		"go.mod":          "module example.com/m\n",
		"main.go":         "package main\n",
		".nyte/code.json": `{"version": 1, "providers": {"typescript": {"env": {"FLAG": "1"}}, "gopls": {"env": {"FLAG": "1"}}}}`,
	})
	owner := nytetest.New(t).Owner()
	defined := func(path string) code.Answer {
		return owner.Call("code.definition", params{"folder": dir, "path": path, "line": 1, "column": 1}).Decode[code.Answer]("answer")
	}
	const untrusted = ", not used: the folder is not trusted"

	// A provider that lacks the operation was started, without what the
	// folder declares for it.
	lacks := defined("src/a.ts")
	if want := (code.Answer{State: code.Unavailable, Provider: "typescript", Reason: "typescript has no definitionProvider", Declared: ".nyte/code.json declares how typescript starts" + untrusted}); !slices.Equal([]string{string(lacks.State), lacks.Provider, lacks.Reason, lacks.Declared}, []string{string(want.State), want.Provider, want.Reason, want.Declared}) {
		t.Errorf("the answer of a provider that lacks the operation is %+v, want %+v", lacks, want)
	}
	// So was one that failed to start.
	failed := defined("main.go")
	if want := ".nyte/code.json declares how gopls starts" + untrusted; failed.State != code.Unavailable || failed.Provider != "gopls" || !strings.Contains(failed.Reason, "no toolchain here") || failed.Declared != want {
		t.Errorf("the answer of a provider that failed to start is %+v, want unavailable, with what it said, and declared %q", failed, want)
	}
	// An answer several providers were asked for names each.
	both := check(t, owner, dir)
	if want := ".nyte/code.json declares how gopls and typescript start" + untrusted; both.Answer.State != code.Partial || both.Answer.Declared != want {
		t.Errorf("the answer of a check of both is %+v, want partial and declared %q", both.Answer, want)
	}

	trust(owner, dir)
	if lacks, failed := defined("src/a.ts"), defined("main.go"); lacks.State != code.Unavailable || failed.State != code.Unavailable || lacks.Declared+failed.Declared != "" {
		t.Errorf("in the trusted folder the answers are %+v and %+v, want both unavailable with the declaration used", lacks, failed)
	}
}

func TestStatusListsTheCheckersAFolderDeclaresForTheFilesAsked(t *testing.T) {
	t.Parallel()
	dir := tree(t, map[string]string{
		"package.json":      "{}\n",
		"src/tsconfig.json": "{}\n",
		"src/a.ts":          "ok\n",
		"src/b.ts":          "ok\n",
		"other/c.ts":        "ok\n",
		"docs/read.md":      "words\n",
		".nyte/code.json": `{"version": 1, "checkers": [
			{"name": "lint", "files": ["*.ts"], "command": "touch ran"},
			{"name": "built", "files": ["*.ts"], "marker": "tsconfig.json", "command": "touch ran"},
			{"name": "prose", "files": ["*.txt"], "command": "touch ran"}
		]}`,
	})
	lsptest.Install(t, dir, "typescript-language-server")
	owner := nytetest.New(t).Owner()
	declares := func(path string) []string {
		t.Helper()
		rows := owner.Call("code.status", params{"folder": dir, "path": path}).Decode[[]code.Declares]("checkers")
		lines := make([]string, len(rows))
		for i, row := range rows {
			lines[i] = strings.TrimSpace(fmt.Sprintf("%s %d %s", row.Name, row.Files, row.NotRun))
		}
		return lines
	}

	// A checker is listed where it covers a file: by its globs, and for a
	// row with a marker under a folder that holds it.
	differ(t, "the checkers of the folder, not trusted", declares(""), []string{"built 2 the folder is not trusted", "lint 3 the folder is not trusted"})
	differ(t, "the checkers of a folder in it", declares("other"), []string{"lint 1 the folder is not trusted"})
	differ(t, "the checkers of a file", declares("src/a.ts"), []string{"built 1 the folder is not trusted", "lint 1 the folder is not trusted"})
	differ(t, "the checkers of a file none covers", declares("docs/read.md"), []string{})

	trust(owner, dir)
	differ(t, "the checkers of the folder, trusted", declares(""), []string{"built 2", "lint 3"})
	if _, err := os.Stat(filepath.Join(dir, "ran")); err == nil {
		t.Error("code.status ran a checker; it only lists them")
	}
}

func TestADeniedFolderIsLeftOutOfWhatATrustedOneRuns(t *testing.T) {
	t.Parallel()
	dir := tree(t, map[string]string{
		"package.json": "{}\n",
		"a.ts":         "ok\n",
		"sub/b.ts":     "ok\n",
		".nyte/code.json": `{"version": 1, "checkers": [
			{"name": "lint", "files": ["*.ts"], "command": "echo {paths} >> ran", "all": ".", "file": "{path}"},
			{"name": "types", "files": ["*.ts"], "command": "echo types >> ran"}]}`,
	})
	lsptest.Install(t, dir, "tsgo")
	owner := nytetest.New(t).Owner()
	trust(owner, dir)
	owner.Call("workspace.trust", params{"folder": filepath.Join(dir, "sub")}).AssertOK()

	got := check(t, owner, dir)
	ran, _ := os.ReadFile(filepath.Join(dir, "ran"))
	if string(ran) != "a.ts\n" {
		t.Errorf("the checker ran on %q, want a.ts alone", ran)
	}
	differ(t, "what was not checked", unchecked(got.Answer), []string{
		"a.ts and 1 more (typescript is not started: the folder sub is not trusted, so nothing of the project around it is run, such as node_modules/.bin/tsgo; install typescript-language-server or tsgo or tsc outside of the project, on the PATH)",
		"lint in sub (declared in .nyte/code.json, not run: the folder is not trusted)",
		"types in . (declared in .nyte/code.json, not run: it can't be given single files, and a folder in this one is not trusted)",
		"types in sub (declared in .nyte/code.json, not run: the folder is not trusted)",
	})
	status := owner.Call("code.status", params{"folder": dir, "path": "sub/b.ts"}).Decode[[]code.Provider]("providers")
	if len(status) != 1 || status[0].State != "untrusted" || !strings.Contains(status[0].Message, "the folder sub is not trusted") {
		t.Errorf("code.status says %+v of a file in the denied folder, want its server off and why", status)
	}
}
