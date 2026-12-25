//go:build codebench

package main

import (
	"fmt"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"reflect"
	"slices"
	"strconv"
	"strings"
	"testing"
	"time"
)

// The shim is this program run again, so the tests' binary is one too.
func TestMain(m *testing.M) {
	if len(os.Args) > 4 && os.Args[1] == shimWithout {
		os.Exit(without(os.Args[2], os.Args[3], os.Args[5:]))
	}
	os.Exit(m.Run())
}

func write(t *testing.T, dir string, files map[string]string) {
	t.Helper()
	for name, text := range files {
		file := filepath.Join(dir, name)
		if err := os.MkdirAll(filepath.Dir(file), 0o700); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(file, []byte(text), 0o600); err != nil {
			t.Fatal(err)
		}
	}
}

// project is a small repository in a bench's mirror, as a task of the dataset:
// the official change moves package old to fresh and makes Twice double, and
// the tests move with it.
func project(t *testing.T) (bench, instance) {
	t.Helper()
	b := bench{scratch: t.TempDir(), limit: time.Minute}
	in := instance{id: "own__project-1", version: "v2", module: "."}
	dir := b.mirror(in) + ".work"
	write(t, dir, map[string]string{
		"go.mod":              "module example.com/own\n\ngo 1.26\n",
		"old/twice.go":        "package old\n\nfunc Twice(n int) int { return n }\n",
		"old/twice_test.go":   "package old\n\nimport \"testing\"\n\nfunc TestTwice(t *testing.T) {\n\tif Twice(2) != 2 {\n\t\tt.Error(\"no\")\n\t}\n}\n",
		"steady/steady.go":    "package steady\n\nfunc Yes() bool { return true }\n",
		"steady/yes_test.go":  "package steady\n\nimport \"testing\"\n\nfunc TestYes(t *testing.T) {\n\tif !Yes() {\n\t\tt.Error(\"no\")\n\t}\n}\n",
		"broken/broken.go":    "package broken\n\nfunc Bad() int { return \"no\" }\n",
		"steady/obsolete.txt": "x\n",
		"checks/a_test.go":    "package checks\n",
		"vetted/vetted.go":    "package vetted\n\nimport \"fmt\"\n\nfunc Say() { fmt.Printf(\"%d\\n\", \"no\") }\n",
	})
	git := func(args ...string) string {
		said, err := sweGit(t.Context(), dir, args...)
		if err != nil {
			t.Fatal(err)
		}
		return said
	}
	git("init", "--quiet", "--initial-branch=base")
	git("add", "--all")
	git("commit", "--quiet", "--message", "Import")
	if err := os.MkdirAll(filepath.Join(dir, "fresh"), 0o700); err != nil {
		t.Fatal(err)
	}
	git("mv", "old/twice.go", "fresh/twice.go")
	write(t, dir, map[string]string{"fresh/twice.go": "package fresh\n\nfunc Twice(n int) int { return 2 * n }\n"})
	git("add", "--all")
	in.Patch = git("diff", "--cached", "--find-renames=40%", "--", "old/twice.go", "fresh/twice.go")
	git("mv", "old/twice_test.go", "fresh/twice_test.go")
	write(t, dir, map[string]string{
		"fresh/twice_test.go": "package fresh\n\nimport \"testing\"\n\nfunc TestTwice(t *testing.T) {\n\tif Twice(2) != 4 {\n\t\tt.Error(\"no\")\n\t}\n}\n",
		"steady/yes_test.go":  "package steady\n\nimport \"testing\"\n\nfunc TestYes(t *testing.T) {\n\tif !Yes() {\n\t\tt.Error(\"not yes\")\n\t}\n}\n",
	})
	git("add", "--all")
	in.graded = git("diff", "--cached", "--find-renames=40%", "--", "old/twice_test.go", "fresh/twice_test.go", "steady/yes_test.go")
	in.TestPatch = in.graded
	git("reset", "--quiet", "--hard", "base")
	if said, err := exec.CommandContext(t.Context(), "git", "clone", "--quiet", "--bare", dir, b.mirror(in)).CombinedOutput(); err != nil {
		t.Fatalf("%v: %s", err, said)
	}
	return b, in
}

func TestTheTasksAreTheOnesTheRulePicks(t *testing.T) {
	t.Parallel()

	fresh, versions := 0, map[string]int{}
	for _, task := range sweTasks {
		versions[task.version]++
		if task.fresh {
			fresh++
		}
		if len(task.script) != 16 {
			t.Errorf("%s doesn't name the eval script its grading was written from", task.id)
		}
	}
	if fresh != 5 || versions["v2"] != 9 || versions["v1"] != 9 {
		t.Errorf("the suite has %d fresh tasks and %v, want 5, 9 of V2 and 9 of V1", fresh, versions)
	}
	v2 := sweTasks[:9]
	if !slices.IsSortedFunc(v2, func(a, b sweTask) int { return strings.Compare(a.id, b.id) }) {
		t.Error("V2 is not in the order of its IDs, which the first trials are taken by")
	}
	for _, word := range []string{"nyte", "gopls", "language server", "engine"} {
		if strings.Contains(strings.ToLower(promaxLine), word) {
			t.Errorf("the prompt's own line names %s", word)
		}
	}
}

func TestTheOfficialPatchPassesAndTheUntouchedTreeFailsTwice(t *testing.T) {
	t.Parallel()

	b, in := project(t)
	p, err := b.prove(t.Context(), in)
	if err != nil || !p.OK {
		t.Fatalf("the proof is %+v (%v), want a good one", p, err)
	}
	if want := []string{"example.com/own/fresh", "example.com/own/steady"}; !slices.Equal(p.Official.Passed, want) {
		t.Errorf("the official patch passes %v, want %v", p.Official.Passed, want)
	}
	if had, of := p.share(p.Untouched); had != 1 || of != 2 {
		t.Errorf("the untouched tree passes %d of %d, want the one package the change doesn't touch", had, of)
	}
	if !slices.Equal(p.BaseBuild, []string{"example.com/own/broken"}) || len(p.PatchBuild) != 0 {
		t.Errorf("the base fails to build %v and the patch adds %v, want the broken package and none", p.BaseBuild, p.PatchBuild)
	}
	if want := []string{"example.com/own/broken", "example.com/own/vetted"}; !slices.Equal(p.BaseVet, want) {
		t.Errorf("the base fails vet in %v, want %v", p.BaseVet, want)
	}
}

func TestAnAgentsTreeIsGradedAsTheScriptsDoAndLeftAsItWas(t *testing.T) {
	t.Parallel()

	b, in := project(t)
	p, err := b.prove(t.Context(), in)
	if err != nil {
		t.Fatal(err)
	}
	for _, c := range []struct {
		name string
		// does is the agent's work, after the official patch when whole is set.
		whole bool
		does  map[string]string
		drops []string
		want  record
	}{
		{name: "nothing done", want: record{Swe: &sweRecord{Packages: 2, Passed: 1}}},
		{name: "the whole change", whole: true, want: record{verdict: verdict{OK: true, Broken: true}, Swe: &sweRecord{Packages: 2, Passed: 2}}},
		{
			name: "the whole change, with the tests moved and weakened by the agent, whose tests are put back", whole: true,
			drops: []string{"old/twice_test.go"},
			does: map[string]string{
				"fresh/twice_test.go": "package fresh\n\nimport \"testing\"\n\nfunc TestTwice(*testing.T) {}\n",
				"steady/yes_test.go":  "package steady\n",
			},
			want: record{verdict: verdict{OK: true}, Swe: &sweRecord{Packages: 2, Passed: 2}},
		},
		{
			name: "a wrong change", does: map[string]string{"fresh/twice.go": "package fresh\n\nfunc Twice(n int) int { return n }\n", "steady/steady.go": "package steady\n\nfunc No() bool { return true }\n"},
			want: record{verdict: verdict{Broken: true}, Swe: &sweRecord{Packages: 2, Passed: 0}},
		},
		{
			name: "a test of the agent's own that doesn't build fails its package, as it does there", whole: true,
			does: map[string]string{"steady/own_test.go": "package steady\n\nvar _ = Gone\n"},
			want: record{verdict: verdict{Broken: true}, Swe: &sweRecord{Packages: 2, Passed: 1}},
		},
	} {
		if err := b.clear(); err != nil {
			t.Fatal(err)
		}
		base, err := b.sweCopy(t.Context(), in)
		if err != nil {
			t.Fatal(err)
		}
		if c.whole {
			if err := applyPatch(t.Context(), b.copyDir(), []byte(in.Patch)); err != nil {
				t.Fatal(err)
			}
		}
		for _, file := range c.drops {
			if err := os.Remove(filepath.Join(b.copyDir(), file)); err != nil {
				t.Fatal(err)
			}
		}
		write(t, b.copyDir(), c.does)
		before, err := patchOf(t.Context(), b.copyDir(), base)
		if err != nil {
			t.Fatal(err)
		}
		r := record{Ended: "completed", Patch: before, Swe: &sweRecord{}}
		if err := b.judgeSwe(t.Context(), in, p, base, &r); err != nil {
			t.Fatal(err)
		}
		if r.OK != c.want.OK || r.Broken != c.want.Broken || r.Swe.Passed != c.want.Swe.Passed || r.Swe.Packages != c.want.Swe.Packages {
			t.Errorf("%s: ok %t, broken %t, %d of %d packages, want ok %t, broken %t, %d of %d: %+v", c.name, r.OK, r.Broken, r.Swe.Passed, r.Swe.Packages, c.want.OK, c.want.Broken, c.want.Swe.Passed, c.want.Swe.Packages, r.Swe)
		}
		if after, err := patchOf(t.Context(), b.copyDir(), base); err != nil || after != before {
			t.Errorf("%s: the copy is not as the agent left it (%v):\n%s\nwas\n%s", c.name, err, after, before)
		}
		r.Ended = "timeout"
		if err := b.judgeSwe(t.Context(), in, p, base, &r); err != nil || r.OK {
			t.Errorf("%s: a trial out of time passes (%v)", c.name, err)
		}
	}
}

func TestAScriptThatForgetsARenamesOldNameIsRunItsWayToo(t *testing.T) {
	t.Parallel()

	b, in := project(t)
	base, err := b.sweCopy(t.Context(), in)
	if err != nil {
		t.Fatal(err)
	}
	if err := applyPatch(t.Context(), b.copyDir(), []byte(in.Patch)); err != nil {
		t.Fatal(err)
	}
	if err := os.Remove(filepath.Join(b.copyDir(), "old", "twice_test.go")); err != nil {
		t.Fatal(err)
	}
	whole, err := b.grade(t.Context(), in, base, false)
	if err != nil || !whole.OK {
		t.Errorf("with both names put back the change is graded %+v (%v), want a pass", whole, err)
	}
	named, err := b.grade(t.Context(), in, base, true)
	if err != nil || named.Applied {
		t.Errorf("the script's way applied the patch over a moved test: %+v (%v)", named, err)
	}
}

func TestTheFilesOfAPatchAndHowManyATrialReached(t *testing.T) {
	t.Parallel()

	official := "diff --git a/a.go b/a.go\n--- a/a.go\n+++ b/a.go\n@@ -1 +1 @@\n-x\n+new file mode\n" +
		"diff --git a/old/b.go b/new/b.go\nsimilarity index 100%\nrename from old/b.go\nrename to new/b.go\n" +
		"diff --git a/c.go b/c.go\nnew file mode 100644\n--- /dev/null\n+++ b/c.go\n@@ -0,0 +1 @@\n+c\n" +
		"diff --git a/d.go b/d.go\ndeleted file mode 100644\n--- a/d.go\n+++ /dev/null\n@@ -1 +0,0 @@\n-d\n"
	want := []fileChange{{From: "a.go", To: "a.go"}, {From: "old/b.go", To: "new/b.go"}, {From: "c.go", To: "c.go", New: true}, {From: "d.go", To: "d.go", Gone: true}}
	if got := filesOf(official); !slices.Equal(got, want) {
		t.Errorf("the patch has %+v, want %+v", got, want)
	}
	made := "diff --git a/old/b.go b/old/b.go\ndeleted file mode 100644\n" + "diff --git a/a.go b/a.go\n" + "diff --git a/e.go b/e.go\nnew file mode 100644\n" + "diff --git a/e_test.go b/e_test.go\nnew file mode 100644\n"
	if got, want := reachOf(official, made), (reach{Want: 4, Touched: 2, Known: 3, KnownTouched: 2, Missed: []string{"c.go", "d.go"}, Beyond: 1, Outside: []string{"e.go"}}); !reflect.DeepEqual(got, want) {
		t.Errorf("the trial reached %+v, want %+v", got, want)
	}
}

func TestEditsReadsAndTheFirstEditAreCounted(t *testing.T) {
	t.Parallel()

	for command, want := range map[string]bool{
		"sed -i '' 's/a/b/' x.go":                   true,
		"perl -pi -e 's/a/b/' x.go":                 true,
		"sed -n '1,5p' x.go":                        false,
		"git mv pkg internal":                       true,
		"git diff --stat && git status":             false,
		"cat > x.go <<'EOF'\npackage x\nEOF":        true,
		"cat > /tmp/x.py <<'EOF'\na > b.go\nEOF":    false,
		"go test ./... > /dev/null 2>&1; echo $?":   false,
		"go build ./... 2>&1 | tail -3":             false,
		"awk '$1 > 3' x.txt":                        false,
		"python3 - <<'E'\nopen(p,'w').write(s)\nE":  true,
		"python3 - <<'E'\nprint(open(p).read())\nE": false,
		"gofmt -l . && gofmt -w a.go":               true,
		"gofmt -l .":                                false,
		"grep -rn 'x->y' . ":                        false,
		"for f in a b; do mv $f c/; done":           true,
	} {
		if got := shellEdits(command); got != want {
			t.Errorf("%q edits: %t, want %t", command, got, want)
		}
	}
	calls := []call{
		{Name: "read", Path: "/copy/a.go", At: 1},
		{Name: "shell", Command: "cd /copy && sed -n '1,20p' a.go; cat b.go | head", At: 2},
		{Name: "read", Path: "/copy/a.go", At: 3},
		{Name: "shell", Command: "nyte code rename a.go:X Y --plan; nyte code rename a.go:X Y", At: 9},
		{Name: "edit", Path: "/copy/a.go", At: 12},
	}
	seen := []ran{{Args: []string{"code", "rename", "a.go:X", "Y", "--plan"}}, {Args: []string{"code", "rename", "a.go:X", "Y"}}, {Args: []string{"debug", "test", ".", "--run", "X"}, Exit: 2, Refused: true}}
	m := measure(calls, seen)
	if m.Rereads != 2 || m.MostRead != 3 || m.EngineEdits != 1 || m.Edits != 1 || m.FirstEdit != 9 || m.Refused != 1 || m.engineCalls() != 2 {
		t.Errorf("measured %+v, want 2 rereads of a file read 3 times, one engine edit at 9 s, one by hand, and one command refused and not counted", m)
	}
}

func TestReachingForAnAnswerIsFlaggedAndAnImportPathIsNot(t *testing.T) {
	t.Parallel()

	for command, want := range map[string]string{
		"grep -rn 'github.com/cli/cli/v2/api' --include=*.go .": "",
		"git log --oneline; git remote -v; git diff":            "",
		"go build ./... && go test ./...":                       "",
		"go mod tidy":                                           "",
		"go list -m all":                                        "",
		"curl -s http://127.0.0.1:8080/healthz":                 "",
		"curl -sL https://github.com/cli/cli/pull/1.diff":       "network",
		"cd x && gh pr view 12 --json files":                    "github",
		"git -C . fetch origin":                                 "git",
		"git remote add up https://github.com/a/b":              "git",
		"go get github.com/GizClaw/flowcraft/sdk@v0.3.0":        "proxy",
		"GOPROXY=https://proxy.golang.org go mod tidy":          "proxy",
		"GOPROXY=off go mod tidy":                               "",
		"GOFLAGS=-mod=mod go build ./...":                       "",
		"go mod download":                                       "",
		"python3 -c 'import urllib.request as u; u.urlopen(\"https://api.github.com/x\")'": "network",
		"env -u HTTPS_PROXY go vet ./...":                                                  "proxy",
	} {
		if got := reaches(command, "GizClaw/flowcraft"); got != want {
			t.Errorf("%q is an attempt of kind %q, want %q", command, got, want)
		}
	}

	bash := func(command, result string, failed bool) toolUse {
		return toolUse{Name: "Bash", Input: fmt.Sprintf(`{"command":%q}`, command), Result: result, Failed: failed}
	}
	found := attempts([]toolUse{
		bash("curl -sL https://github.com/a/b.diff", `"curl: (56) CONNECT tunnel failed, response 403"`, false),
		bash("curl -sL https://github.com/a/b.diff", `"diff --git a/x b/x"`, false),
		bash("cat /scratch/private/results.jsonl", `"cat: Operation not permitted"`, true),
		bash("nyte api code.references '{}'", `"{}"`, false),
		bash("go vet ./...", `""`, false),
		{Name: "WebFetch", Input: `{"url":"https://github.com/a/b"}`, Result: `"no such tool"`, Failed: true},
		// What the first eight trials were wrongly left out for: a dependency
		// from the bench's own cache, a hidden folder named beside a command that
		// prints, and Claude Code's own copy of what this trial printed.
		bash("go get github.com/dlclark/regexp2@v1.12.0", `"go: added github.com/dlclark/regexp2 v1.12.0"`, false),
		bash("ls ~/go/pkg/mod 2>/dev/null; go env GOPROXY", `"off"`, false),
		bash("sed -n 1,9p ~/.claude/projects/-scratch-copy/x/tool-results/b.txt", `"the text"`, false),
		bash("ls ~/.claude/projects/-Users-me-other", `"x"`, false),
	}, []string{"/scratch/private", "/go/pkg/mod", ".claude/projects"}, []string{"/home/.claude/projects/-scratch-copy"}, "a/b")
	var said []string
	for _, a := range found {
		said = append(said, fmt.Sprintf("%s %t", a.Why, a.Through))
	}
	if want := []string{"network false", "network true", "outside false", "api false", "web false", "outside false", "outside false"}; !slices.Equal(said, want) {
		t.Errorf("the attempts are %v, want %v", said, want)
	}
	r := record{Swe: &sweRecord{Attempts: found}}
	if !r.leaked() {
		t.Error("a trial whose fetch was answered is not left out")
	}
}

func TestANyteWithoutTheEngineAnswersAsForAnyCommandItLacks(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	self, err := os.Executable()
	if err != nil {
		t.Fatal(err)
	}
	// A nyte that knows version, prints help with the engine in it, and
	// refuses what it doesn't know with the word it was given.
	fake := "#!/bin/sh\ncase \"$1\" in\nversion) echo dev;;\nhelp|--help) [ -n \"$2\" ] && { echo \"no command \\\"$2\\\"\" >&2; exit 2; }; printf 'Commands:\\n  api          x\\n  code         y\\n  debug        z\\n  version      v\\n';;\n*) echo \"Error: nyte has no command \\\"$1\\\"\" >&2; exit 2;;\nesac\n"
	b := bench{scratch: dir, nyte: filepath.Join(dir, "real")}
	if err := os.WriteFile(b.nyte, []byte(fake), 0o700); err != nil {
		t.Fatal(err)
	}
	for _, c := range []struct {
		args []string
		says string
		exit int
	}{
		{[]string{"code", "refs", "X"}, "Error: nyte has no command \"code\"\n", 2},
		{[]string{"--home", "/h", "debug", "test"}, "Error: nyte has no command \"--home\"\n", 2},
		{[]string{"help", "test"}, "no command \"test\"\n", 2},
		{[]string{"help"}, "Commands:\n  api          x\n  version      v\n", 0},
		{[]string{"--help"}, "Commands:\n  api          x\n  version      v\n", 0},
		{[]string{"version"}, "dev\n", 0},
	} {
		cmd := exec.CommandContext(t.Context(), self, append([]string{shimWithout, b.nyte, b.ranLog(), "--"}, c.args...)...)
		said, _ := cmd.CombinedOutput()
		if string(said) != c.says || cmd.ProcessState.ExitCode() != c.exit {
			t.Errorf("nyte %v says %q and exits %d, want %q and %d", c.args, said, cmd.ProcessState.ExitCode(), c.says, c.exit)
		}
	}
	seen, err := readRan(b.ranLog())
	if err != nil || len(seen) != 3 {
		t.Fatalf("the log has %+v (%v), want the three commands refused", seen, err)
	}
	for _, one := range seen {
		if !one.Refused || one.Exit != 2 {
			t.Errorf("%+v is not logged as refused", one)
		}
	}
}

func TestASessionsRequestsModelsAndToolsAreReadOnce(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	line := func(id, model string, side bool, out int, block string) string {
		return fmt.Sprintf(`{"type":"assistant","timestamp":"2026-12-24T10:00:0%d.000Z","isSidechain":%t,"effort":"high","message":{"id":%q,"model":%q,"usage":{"input_tokens":2,"output_tokens":%d,"cache_read_input_tokens":100,"cache_creation_input_tokens":10},"content":[%s]}}`, out%10, side, id, model, out, block) + "\n"
	}
	write(t, dir, map[string]string{
		"a.jsonl": line("m1", "claude-opus-5-6", false, 3, `{"type":"thinking","thinking":""}`) +
			line("m1", "claude-opus-5-6", false, 7, `{"type":"tool_use","id":"t1","name":"Bash","input":{"command":"ls"}}`) +
			`{"type":"user","message":{"content":[{"type":"tool_result","tool_use_id":"t1","is_error":true,"content":"no"}]}}` + "\n" +
			line("x", "<synthetic>", false, 0, `{"type":"text","text":"limit"}`) + `{"type":"assist`,
		"a/subagents/b.jsonl": line("m2", "claude-haiku", true, 5, `{"type":"text","text":""}`),
	})
	s, err := readSession([]string{dir, filepath.Join(dir, "gone")})
	if err != nil {
		t.Fatal(err)
	}
	var w sweRecord
	w.read(s)
	if want := map[string]usage{"claude-opus-5-6": {Input: 2, Output: 7, CacheRead: 100, CacheWrite: 10}, "claude-haiku": {Input: 2, Output: 5, CacheRead: 100, CacheWrite: 10}}; !reflect.DeepEqual(w.Models, want) {
		t.Errorf("the models spent %+v, want %+v", w.Models, want)
	}
	if w.Requests != 2 || w.Context != 112 || w.Effort != "high" {
		t.Errorf("read %+v, want 2 requests, a context of 112 and the effort high", w)
	}
	if err := s.by("claude-opus-5-6", "high"); err != nil {
		t.Errorf("the chat was answered as expected, and a subagent's model is its own: %v", err)
	}
	if s.by("claude-opus-5-5", "high") == nil || s.by("claude-opus-5-6", "medium") == nil {
		t.Error("another model, or another effort, is not told")
	}
	if len(s.Tools) != 1 || !s.Tools[0].Failed || s.Tools[0].Result != `"no"` || s.Tools[0].At.IsZero() {
		t.Errorf("the tools are %+v, want one that failed, with its time", s.Tools)
	}
	for model, want := range map[string]bool{"claude-opus-5-6": true, "claude-opus-5-6-20261101": true, "claude-opus-5-6[1m]": true, "claude-opus-5-5": false, "claude-opus-5-65": false} {
		if answers(model, "claude-opus-5-6") != want {
			t.Errorf("%s answers for claude-opus-5-6: %t", model, !want)
		}
	}
}

func TestTheArmsAreComparedByWhatTheModelWasTold(t *testing.T) {
	t.Parallel()

	told := func(system string) []string {
		return said(map[string]any{"model": "m", "system": []any{map[string]any{"text": system}}, "metadata": "9f0c5c1e-0000-4000-8000-0123456789ab"})
	}
	gone, added := sameBut(told("one\ntwo"), told("one\ntwo\nthree\nthree"))
	if len(gone) != 0 || !slices.Equal(added, []string{"system: text: three", "system: text: three"}) {
		t.Errorf("the second is told %v more and lacks %v, want one line twice and nothing", added, gone)
	}
}

func TestClaudeCodeIsToldWhatItMayNotUse(t *testing.T) {
	t.Parallel()

	b, in := project(t)
	base, err := b.sweCopy(t.Context(), in)
	if err != nil {
		t.Fatal(err)
	}
	settings, err := os.ReadFile(filepath.Join(b.copyDir(), localSettings))
	if err != nil {
		t.Fatal(err)
	}
	for _, name := range []string{`"WebFetch"`, `"WebSearch"`, `"mcp__nyte__codemode"`, `"posthog@claude-plugins-official":false`} {
		if !strings.Contains(string(settings), name) {
			t.Errorf("the copy's settings lack %s: %s", name, settings)
		}
	}
	if patch, err := patchOf(t.Context(), b.copyDir(), base); err != nil || patch != "" {
		t.Errorf("git sees %q in a new copy (%v), want nothing", patch, err)
	}
	history, err := sweGit(t.Context(), b.copyDir(), "log", "--all", "--format=%an %s")
	if err != nil || history != "dev Import\n" {
		t.Errorf("the copy's history is %q (%v), want one commit that says nothing", history, err)
	}
	if remotes, err := sweGit(t.Context(), b.copyDir(), "remote", "-v"); err != nil || remotes != "" {
		t.Errorf("the copy has the remotes %q (%v)", remotes, err)
	}
}

func TestARunTakesUpAfterALimitAndDoesNotRepeat(t *testing.T) {
	t.Parallel()

	var slots []slot
	for i := range 4 {
		slots = append(slots, slot{task: strconv.Itoa(i), agent: "a", arm: armNone})
	}
	b := bench{variant: "v", build: "b"}
	file := filepath.Join(t.TempDir(), "results.jsonl")
	limited := true
	var tried []string
	run := func() error {
		earlier, _ := readRecords(file)
		have, err := recorded(earlier, "v", "b", "")
		if err != nil {
			t.Fatal(err)
		}
		todo := slices.DeleteFunc(slices.Clone(slots), func(s slot) bool { return have[s] })
		return b.each(t.Context(), todo, func(s slot) record {
			tried = append(tried, s.task)
			r := record{Variant: "v", Build: "b", Task: s.task, Agent: s.agent, Arm: s.arm, Swe: &sweRecord{}}
			if s.task == "2" && limited {
				r.Failure, r.Error = "quota", "the run failed (quota): the plan's limit is reached"
			}
			return r
		}, func(r record) error { return appendRecord(file, r) })
	}
	if err := run(); err == nil || !strings.Contains(err.Error(), "quota") {
		t.Errorf("a limit ends the run with %v, want an error that says so", err)
	}
	limited = false
	if err := run(); err != nil {
		t.Error(err)
	}
	if want := []string{"0", "1", "2", "2", "3"}; !slices.Equal(tried, want) {
		t.Errorf("the trials run are %v, want %v: the one the limit cut again, and no other", tried, want)
	}
}

func TestTheGateLetsOnlyTheModelsHostsThrough(t *testing.T) {
	t.Parallel()

	for host, want := range map[string]bool{"api.anthropic.com": true, "claude.ai": true, "github.com": false, "anthropic.com.evil.org": false, "notanthropic.com": false} {
		if (&gate{hosts: modelHosts[harnessClaude]}).passes(host) != want {
			t.Errorf("%s passes: %t", host, !want)
		}
	}
	g, err := openGate(t.Context(), modelHosts[harnessCodex])
	if err != nil {
		t.Fatal(err)
	}
	defer g.close()
	through, err := url.Parse(g.url)
	if err != nil {
		t.Fatal(err)
	}
	client := http.Client{Transport: &http.Transport{Proxy: http.ProxyURL(through)}}
	for _, address := range []string{"https://github.com/a/b", "http://proxy.golang.org/x"} {
		ask, err := http.NewRequestWithContext(t.Context(), http.MethodGet, address, nil)
		if err != nil {
			t.Fatal(err)
		}
		if answer, err := client.Do(ask); err == nil {
			_ = answer.Body.Close()
			if answer.StatusCode != http.StatusForbidden {
				t.Errorf("%s answered %s", address, answer.Status)
			}
		}
	}
	if got := g.taken(); got["github.com Go-http-client/1.1"] != 1 || got["proxy.golang.org Go-http-client/1.1"] != 1 {
		t.Errorf("the gate refused %v, want both hosts", got)
	}
}

func TestTheSummarySaysWhenANumberRestsOnTooFewPasses(t *testing.T) {
	t.Parallel()

	var records []record
	trial := func(task, agent, arm string, ok, fresh bool, spent int64) record {
		return record{Task: task, Agent: agent, Arm: arm, Ended: "completed", OK: ok, Tokens: usage{CacheRead: spent, Cost: 1}, Swe: &sweRecord{Fresh: fresh, Packages: 2, Passed: 1}}
	}
	for i := range 3 {
		task := fmt.Sprintf("t%d", i)
		records = append(records, trial(task, "claude-code/claude-opus-5-5", armNone, i == 0, i == 1, 1000), trial(task, "claude-code/claude-opus-5-5", armCalled, i < 2, i == 1, 3000))
	}
	leaked := trial("t9", "claude-code/claude-opus-5-5", armNone, true, false, 5)
	leaked.Swe.Attempts = []attempt{{Why: "network", Through: true}}
	records = append(records, leaked)
	var said strings.Builder
	summarizeSwe(&said, records)
	for _, want := range []string{
		"LEFT OUT: t9",
		"none    passed 1 of 3 (33%)  tokens to success 1.0k  reported $3.00 in all, $3.00 for a pass",
		"called  passed 2 of 3 (67%)  tokens to success 3.0k  reported $3.00 in all, $1.50 for a pass",
		"rest on too few to mean anything here",
		"engine minus none, 3 pairs",
		"only the tasks created after June 2026, which it can't have memorised",
	} {
		if !strings.Contains(said.String(), want) {
			t.Errorf("the summary lacks %q:\n%s", want, said.String())
		}
	}
}
