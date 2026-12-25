//go:build codebench

package main

import (
	"os"
	"path/filepath"
	"reflect"
	"slices"
	"strings"
	"testing"
)

// The task of project as a pull request: its commits in the private mirror of
// its repository, with a function whose signature changes and a package that
// goes, so the hidden tests don't build on the base.
func pullRequest(t *testing.T) (bench, mergedTask) {
	t.Helper()
	b := bench{scratch: t.TempDir()}
	task := mergedTask{
		ID: "own-1", Repo: "own/project", Pull: 1, Kind: "fix", Language: "go", Merged: "2026-12-01",
		Statement: []passage{{Text: "Join leaves its words apart.", From: "issue"}},
		Runner:    runner{Kind: "go", Packages: []string{"./join", "./steady"}, Checks: "./..."},
	}
	dir := b.upstream(task.Repo)
	work := filepath.Join(t.TempDir(), "work")
	git := func(args ...string) string {
		said, err := sweGit(t.Context(), work, args...)
		if err != nil {
			t.Fatal(err)
		}
		return strings.TrimSpace(said)
	}
	write(t, work, map[string]string{
		"go.mod":                "module example.com/own\n\ngo 1.26\n",
		"join/join.go":          "package join\n\nfunc Join(a, b string) string { return a + b }\n",
		"join/join_test.go":     "package join\n\nimport \"testing\"\n\nfunc TestJoin(t *testing.T) {\n\tif Join(\"a\", \"b\") != \"ab\" {\n\t\tt.Error(\"no\")\n\t}\n}\n\nfunc TestEmpty(t *testing.T) {\n\tif len(\"\") != 0 {\n\t\tt.Error(\"no\")\n\t}\n}\n",
		"steady/steady.go":      "package steady\n\nfunc Yes() bool { return true }\n",
		"steady/steady_test.go": "package steady\n\nimport \"testing\"\n\nfunc TestYes(t *testing.T) {\n\tif !Yes() {\n\t\tt.Error(\"no\")\n\t}\n}\n",
	})
	git("init", "--quiet", "--initial-branch=main")
	git("add", "--all")
	git("commit", "--quiet", "--message", "one")
	task.Base = git("rev-parse", "HEAD")
	write(t, work, map[string]string{
		"join/join.go":      "package join\n\n// Separator stands between two words.\nconst Separator = \" and \"\n\nfunc Join(words ...string) (string, error) {\n\tout := \"\"\n\tfor i, w := range words {\n\t\tif i > 0 {\n\t\t\tout += Separator\n\t\t}\n\t\tout += w\n\t}\n\treturn out, nil\n}\n",
		"join/join_test.go": "package join\n\nimport \"testing\"\n\nfunc TestJoin(t *testing.T) {\n\tif got, _ := Join(\"a\", \"b\", \"c\"); got != \"a and b\"+Separator+\"c\" {\n\t\tt.Error(got)\n\t}\n}\n\nfunc TestEmpty(t *testing.T) {\n\tif len(\"\") != 0 {\n\t\tt.Error(\"no\")\n\t}\n}\n",
	})
	git("add", "--all")
	git("commit", "--quiet", "--message", "two")
	task.Merge = git("rev-parse", "HEAD")
	if err := os.MkdirAll(filepath.Dir(dir), 0o700); err != nil {
		t.Fatal(err)
	}
	git("clone", "--quiet", "--bare", work, dir)
	return b, task
}

func TestAPullRequestIsDividedProvenAndAdmitted(t *testing.T) {
	t.Parallel()

	b, task := pullRequest(t)
	if err := b.pull(t.Context(), task); err != nil {
		t.Fatal(err)
	}
	all, err := b.loadMerged([]mergedTask{task})
	if err != nil {
		t.Fatal(err)
	}
	in := all[0]
	if files := filesOf(in.Patch); len(files) != 1 || files[0].To != "join/join.go" {
		t.Errorf("the solution has %+v, want join.go alone", files)
	}
	if !slices.Equal(in.rewrote, []string{"join.TestJoin"}) {
		t.Errorf("the pull request rewrote %v, want TestJoin and not TestEmpty, whose text is the same", in.rewrote)
	}
	if err := b.fetchBase(t.Context(), in); err != nil {
		t.Fatal(err)
	}
	p, err := b.proveMerged(t.Context(), in)
	if err != nil || !p.OK {
		t.Fatalf("the proof is %+v (%v), want a good one", p, err)
	}
	if want := []string{"example.com/own/join.TestJoin"}; !slices.Equal(p.Must, want) {
		t.Errorf("the tests that must turn are %v, want %v", p.Must, want)
	}
	// Neither builds on the base with the hidden tests, and TestEmpty passed
	// there before them.
	if want := []string{"example.com/own/join.TestEmpty", "example.com/own/steady.TestYes"}; !slices.Equal(p.Keep, want) {
		t.Errorf("the tests that must stay are %v, want %v", p.Keep, want)
	}
	var names []string
	for _, l := range p.Lacks {
		names = append(names, l.Name)
	}
	if want := []string{"Join", "Separator"}; !slices.Equal(names, want) {
		t.Errorf("the base lacks %v by the compiler, want %v: %+v", names, want, p.Lacks)
	}

	if p.Seen != p.SeenOf || p.Seen < 5 {
		t.Errorf("the tests run %d of %d lines of the change, want all of a function the test calls", p.Seen, p.SeenOf)
	}

	data := map[string]proof{task.ID: p}
	if err := b.writeProofs(data); err != nil {
		t.Fatal(err)
	}
	var said strings.Builder
	if err := b.admit(t.Context(), &said, task); err == nil || !strings.Contains(err.Error(), `"Separator"`) {
		t.Errorf("a statement without Separator is admitted (%v):\n%s", err, said.String())
	}
	task.Statement = append(task.Statement, passage{Text: "`Join(words ...string) (string, error)` puts `Separator` between them.", Added: "the tests call it so"})
	if err := b.admit(t.Context(), &said, task); err != nil {
		t.Errorf("a statement that says both is refused: %v", err)
	}
	task.Statement = append(task.Statement, passage{Text: "See #1234 and join/join.go.", From: "issue"})
	if err := b.admit(t.Context(), &said, task); err == nil || !strings.Contains(err.Error(), "#1234") || !strings.Contains(err.Error(), "join/join.go") {
		t.Errorf("a statement with a link and a file of the solution is admitted: %v", err)
	}
}

func TestATestCountsWhenThreeRunsAgree(t *testing.T) {
	t.Parallel()

	run := func(names ...string) map[string]bool {
		passed := map[string]bool{}
		for _, name := range names {
			passed["m/p."+name] = true
		}
		return passed
	}
	own := run("TestOld", "TestRewritten", "TestShaky", "TestGone")
	before := []map[string]bool{run("TestOld"), run("TestOld"), run("TestOld", "TestLucky")}
	after := []map[string]bool{
		run("TestOld", "TestRewritten", "TestNew", "TestShaky", "TestLucky"),
		run("TestOld", "TestRewritten", "TestNew", "TestLucky"),
		run("TestOld", "TestRewritten", "TestNew", "TestShaky", "TestLucky"),
	}
	must, keep, unstable := lists(own, before, after, []string{"p.TestRewritten", "p.TestNew", "p.TestLucky"})
	for _, c := range []struct {
		what      string
		got, want []string
	}{
		{"must turn", must, []string{"m/p.TestNew", "m/p.TestRewritten"}},
		{"must stay", keep, []string{"m/p.TestOld"}},
		{"are unstable", unstable, []string{"m/p.TestLucky", "m/p.TestShaky"}},
	} {
		if !slices.Equal(c.got, c.want) {
			t.Errorf("the tests that %s are %v, want %v", c.what, c.got, c.want)
		}
	}
	p := proof{Must: must, Keep: keep}
	if of, turned, broke := p.turned(graded{passing: run("TestNew")}); of != 2 || turned != 1 || !slices.Equal(broke, keep) {
		t.Errorf("a tree that passes one new test and breaks the old turned %d of %d and broke %v", turned, of, broke)
	}
}

func TestWhatTheCompilerSaysIsReadByName(t *testing.T) {
	t.Parallel()

	said := "# x\n./a_test.go:9:4: m.UpdatePod undefined (type *manager has no field or method UpdatePod)\n" +
		"./a_test.go:12:4: m.UpdatePod undefined (type *manager has no field or method UpdatePod)\n" +
		"./a_test.go:20:2: undefined: q.WithHandler\n" +
		"./a_test.go:21:12: assignment mismatch: 2 variables but New returns 1 value\n" +
		"./a_test.go:22:30: not enough arguments in call to s.evaluate\n\thave (string)\n\twant (string, int)\n" +
		"./a_test.go:23:3: unknown field Rank in struct literal of type Node\n" +
		"b_test.go:3:2: no required module provides package example.com/own/new; to add it:\n\tgo get example.com/own/new\nFAIL\n"
	var names []string
	for _, l := range missingIn(said) {
		names = append(names, l.Name)
	}
	if want := []string{"New", "Rank", "UpdatePod", "WithHandler", "evaluate", "example.com/own/new"}; !slices.Equal(names, want) {
		t.Errorf("read %v, want %v", names, want)
	}
	if l := missingIn(said)[4]; l.Said != "not enough arguments in call to s.evaluate have (string) want (string, int)" {
		t.Errorf("the signature is kept as %q", l.Said)
	}
}

func TestATaskOfVSCodeFitsTheFormatAndIsRefusedAtARun(t *testing.T) {
	t.Parallel()

	commit := strings.Repeat("a", 40)
	task, err := readTask([]byte(`{"id":"vscode-1","repo":"microsoft/vscode","pull":1,"kind":"fix","language":"typescript","merged":"2026-12-01","base":"` + commit + `","merge":"` + commit + `",
		"statement":[{"text":"x","from":"issue"}],
		"runner":{"kind":"command","install":["pnpm","install","--frozen-lockfile"],"test":["pnpm","run","test-node","--run","{files}"],"types":["pnpm","run","typecheck-client"],"lint":["pnpm","run","oxlint","{files}"]}}`))
	if err != nil {
		t.Fatal(err)
	}
	if !task.isTest("src/vs/base/test/common/strings.test.ts") || task.isTest("src/vs/base/common/strings.ts") {
		t.Error("a test of VS Code's is not told from its source")
	}
	if _, err := (bench{scratch: t.TempDir()}).loadMerged([]mergedTask{task}); err == nil || !strings.Contains(err.Error(), "command") {
		t.Errorf("a runner nothing runs is taken: %v", err)
	}
	for name, wrong := range map[string]string{
		"a passage with no source": `{"id":"a","repo":"a/b","kind":"fix","merged":"2026-12-01","base":"` + commit + `","merge":"` + commit + `","statement":[{"text":"x"}],"runner":{"kind":"go","packages":["."],"checks":"."}}`,
		"a field nobody reads":     `{"id":"a","hints":"x"}`,
	} {
		if _, err := readTask([]byte(wrong)); err == nil {
			t.Errorf("%s is taken", name)
		}
	}
}

func TestTheSuitesTasksAreWhole(t *testing.T) {
	t.Parallel()

	tasks, err := loadTasks("")
	if err != nil {
		t.Fatal(err)
	}
	for _, task := range tasks {
		for _, model := range []string{"claude-haiku-5-5", "claude-sonnet-5-6", "claude-opus-5-6"} {
			if err := task.unseen(model); err != nil {
				t.Error(err)
			}
		}
		for _, word := range []string{"nyte", "gopls", "language server"} {
			if strings.Contains(strings.ToLower(task.statement()), word) {
				t.Errorf("%s: the statement names %s", task.ID, word)
			}
		}
	}
	if err := (mergedTask{ID: "old", Merged: "2026-10-31"}).unseen("claude-opus-5-6"); err == nil {
		t.Error("a task from inside the training data is taken")
	}
	if err := (mergedTask{ID: "new", Merged: "2026-12-31"}).unseen("claude-next"); err == nil {
		t.Error("a model whose training data nobody knows is taken")
	}
}

func TestARunStopsWhenNoAgentCallsTheEngine(t *testing.T) {
	t.Parallel()

	trial := func(arm string, calls int, problem string) record {
		return record{Variant: "v", Arm: arm, Error: problem, Engine: map[string]int{"refs": calls}}
	}
	silent := []record{trial(armCalled, 0, ""), trial(armNone, 0, ""), trial(armCalled, 0, "no server"), trial(armCalled, 0, "")}
	if err := unused(silent, "v", 3); err != nil {
		t.Errorf("two trials that ended are enough to stop at three: %v", err)
	}
	silent = append(silent, trial(armCalled, 0, ""))
	if err := unused(silent, "v", 3); err == nil {
		t.Error("three trials without a call don't stop the run")
	}
	if unused(silent, "v", 0) != nil || unused(append(silent, trial(armCalled, 1, "")), "v", 3) != nil {
		t.Error("a run stops with -idle 0, or though an agent called the engine")
	}
}

func TestTheExportHasARowForEachPoint(t *testing.T) {
	t.Parallel()

	trial := func(task, arm string, ok bool, cost float64) record {
		return record{Variant: "v", Task: task, Agent: "claude-code/opus@medium", Arm: arm, Skill: "0123456789abcdef", Build: "b1", OK: ok, Tokens: usage{Cost: 7}, Swe: &sweRecord{Effort: "medium", Computed: cost, Must: 4, Turned: 2, Models: map[string]usage{"claude-opus-5-6": {}}}}
	}
	var said strings.Builder
	leaked := trial("c", armNone, true, 9)
	leaked.Swe.Attempts = []attempt{{Through: true}}
	if err := export(&said, []record{trial("a", armNone, true, 1), trial("b", armNone, false, 3), trial("a", armCalled, true, 2), trial("b", armCalled, true, 2), leaked}); err != nil {
		t.Fatal(err)
	}
	rows := strings.Split(strings.TrimSpace(said.String()), "\n")
	want := []string{
		"v,none,claude-code,claude-opus-5-6,medium,2,2,0.5000,0.0000,1.0000,0.5000,2.0000,1.0000,3.0000,7.0000,0.5000",
		"v,called,claude-code,claude-opus-5-6,medium,2,2,1.0000,1.0000,1.0000,1.0000,2.0000,2.0000,2.0000,7.0000,0.5000",
	}
	if len(rows) != 3 || !strings.HasPrefix(rows[1], want[0]) || !strings.HasPrefix(rows[2], want[1]) {
		t.Errorf("the export is\n%s\nwant rows that begin\n%s", said.String(), strings.Join(want, "\n"))
	}
	if low, high := interval([]float64{1, 1, 1}); low != 1 || high != 1 {
		t.Errorf("the interval of equal tasks is %v to %v", low, high)
	}
	if !reflect.DeepEqual(first2(interval([]float64{0, 1, 5, 9})), first2(interval([]float64{0, 1, 5, 9}))) {
		t.Error("the interval is another each time")
	}
}

func first2(a, b float64) []float64 { return []float64{a, b} }

func TestTheSecondGradeStandsBesideTheFirstAndNeverInItsPlace(t *testing.T) {
	t.Parallel()

	trial := func(arm string, ok bool, second *verdicts) record {
		return record{Variant: "v", Task: "a", Agent: "claude-code/haiku@medium", Arm: arm, OK: ok, Ended: "completed", Swe: &sweRecord{Effort: "medium", Computed: 1, Second: second, Models: map[string]usage{"m": {}}}}
	}
	records := []record{trial(armNone, false, &verdicts{}), trial(armCalled, false, &verdicts{OK: true})}
	if line := sweLine(records[1]); !strings.Contains(line, "fail, second grade PASS") {
		t.Errorf("the line doesn't say both, the first first: %s", line)
	}
	var said strings.Builder
	summarizeSwe(&said, records)
	for _, want := range []string{"called  passed 0 of 1", "made after results were seen: 1 of 1", "made after results were seen: 0 of 1"} {
		if !strings.Contains(said.String(), want) {
			t.Errorf("the summary lacks %q:\n%s", want, said.String())
		}
	}
	for _, r := range rowsOf(records) {
		if r.score != 0 || r.arm == armCalled && r.over(passedSecond) != 1 {
			t.Errorf("%s scores %v and %v by the second grade", r.arm, r.score, r.over(passedSecond))
		}
	}
}

func TestAnAmendmentChangesWhatTheFileHasOnce(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	file := filepath.Join(dir, "a_test.go")
	if err := os.WriteFile(file, []byte("one two two"), 0o600); err != nil {
		t.Fatal(err)
	}
	if (replace{File: "a_test.go", Old: "two", New: "x"}).in(dir) == nil || (replace{File: "a_test.go", Old: "three", New: "x"}).in(dir) == nil {
		t.Error("a text that is there twice or not at all is changed")
	}
	if err := (replace{File: "a_test.go", Old: "one", New: "1"}).in(dir); err != nil {
		t.Fatal(err)
	}
	if text, _ := os.ReadFile(file); string(text) != "1 two two" {
		t.Errorf("the file is %q", text)
	}
}

func TestTheArmsDifferInTheMessageAlone(t *testing.T) {
	t.Parallel()

	if said := (taught{}).message("Do it."); said != "Do it." {
		t.Errorf("the none arm is asked %q", said)
	}
	if said := (taught{Link: "[$nyte-code](/h/SKILL.md) "}).message("Do it."); said != "[$nyte-code](/h/SKILL.md) Do it." {
		t.Errorf("the called arm is asked %q", said)
	}
	if checkArms([]string{armNone, armCalled}) != nil || checkArms([]string{"engine"}) == nil || checkArms([]string{armOptional}) == nil {
		t.Error("an arm of earlier builds can run, or one of this build can't")
	}
	old := filepath.Join(t.TempDir(), "old.jsonl")
	if err := os.WriteFile(old, []byte(`{"arm":"engine","task":"a"}`+"\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	if records, err := readRecords(old); err != nil || records[0].Arm != armOptional {
		t.Errorf("an engine record of an earlier build is read as %+v (%v), want the arm %s", records, err, armOptional)
	}
}
