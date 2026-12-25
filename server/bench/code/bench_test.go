//go:build codebench

package main

import (
	"math"
	"os"
	"path/filepath"
	"reflect"
	"slices"
	"strings"
	"testing"
	"time"
)

func TestTheTasksAreWholeAndNeverNameTheEngine(t *testing.T) {
	t.Parallel()

	langs, names, expected := map[string]int{}, map[string]bool{}, map[string]int{}
	for _, task := range tasks {
		langs[task.tier+" "+task.lang]++
		expected[task.expect]++
		if names[task.name] {
			t.Errorf("two tasks are named %s", task.name)
		}
		names[task.name] = true
		for _, word := range []string{"nyte code", "nyte test", "engine", "language server", "lsp", "gopls", "tsc --lsp"} {
			if strings.Contains(strings.ToLower(task.prompt), word) {
				t.Errorf("the prompt of %s says %q, which only one arm should hear of", task.name, word)
			}
		}
		if !slices.Contains([]string{helps, even, nothing, cannot}, task.expect) || task.why == "" || len(task.pin) != 40 {
			t.Errorf("%s needs a pin, what the engine is expected to do for it and why", task.name)
		}
		switch task.kind {
		case question:
			if len(task.truth) == 0 || task.mark == "" || len(slices.Compact(slices.Sorted(slices.Values(task.truth)))) != len(task.truth) {
				t.Errorf("%s needs a truth without repeats and a mark", task.name)
			}
		case change:
			if task.check == nil || len(fixture(task.solution)) == 0 || task.decoy != "" && len(fixture(task.decoy)) == 0 {
				t.Errorf("%s needs a check, a solution, and a decoy that is there if it names one", task.name)
			}
		default:
			t.Errorf("%s is a %q", task.name, task.kind)
		}
	}
	if want := map[string]int{"base go": 5, "base ts": 5, "hard go": 11, "hard ts": 6}; !reflect.DeepEqual(langs, want) {
		t.Errorf("the tasks are %v, want %v", langs, want)
	}
	// A cost for nothing stays visible only while enough tasks are ones the
	// engine is not expected to do better on.
	if 3*(len(tasks)-expected[helps]) < len(tasks) {
		t.Errorf("the engine is expected to help on %d of %d tasks, want a third where it is not", expected[helps], len(tasks))
	}
}

func TestAnAnswerPassesOnlyAsTheSameSetOfPlaces(t *testing.T) {
	t.Parallel()

	truth := []string{"server/a.go:3", "server/b.go:14", "packages/c.ts:9"}
	for _, c := range []struct {
		name, answer string
		want         verdict
	}{
		{
			"the truth in prose, with columns, a leading ./ and paths under the copy",
			"Here they are:\n- `server/a.go:3:14` (declaration)\n- ./server/b.go:14\n- /scratch/copy/packages/c.ts:9: called",
			verdict{OK: true, Said: 3, Want: 3, Found: 3},
		},
		{"a place said twice counts once", "server/a.go:3\nserver/a.go:3\nserver/b.go:14\npackages/c.ts:9", verdict{OK: true, Said: 3, Want: 3, Found: 3}},
		{"a place short", "server/a.go:3\nserver/b.go:14", verdict{Said: 2, Want: 3, Found: 2, Missed: []string{"packages/c.ts:9"}}},
		{"a place more", "server/a.go:3\nserver/b.go:14\npackages/c.ts:9\nserver/b.go:15", verdict{Said: 4, Want: 3, Found: 3, Extra: []string{"server/b.go:15"}}},
		{"no answer", "", verdict{Want: 3, Missed: truth}},
	} {
		if got := scoreAnswer(c.answer, "/scratch/copy", truth); !reflect.DeepEqual(got, c.want) {
			t.Errorf("%s scores %+v, want %+v", c.name, got, c.want)
		}
	}
}

func TestMeasuresAreCountedFromTheToolCalls(t *testing.T) {
	t.Parallel()

	for _, c := range []struct {
		name  string
		calls []call
		want  measures
	}{
		{
			"the agent's own tools",
			[]call{{Name: "read"}, {Name: "search"}, {Name: "find_files"}, {Name: "edit"}, {Name: "update_plan"}},
			measures{Steps: 5, Reads: 1, Searches: 2, Edits: 1},
		},
		{
			"a search and a read lead their pipelines, and what follows a pipe filters",
			[]call{{Name: "shell", Command: `cd server && rg -n "\.End\(" --type go | grep -v _test | head -20; cat go.mod | wc -l`}},
			measures{Steps: 1, Searches: 1, Reads: 1},
		},
		{"git grep, find, and sed that prints", []call{
			{Name: "shell", Command: `git -C server grep -n OpenLedger`},
			{Name: "shell", Command: `find . -name '*.go' | xargs grep -l Ledger`},
			{Name: "shell", Command: `sed -n '20,60p' internal/tree/ledger.go`},
			{Name: "shell", Command: `sed -i '' 's/a/b/' x.go && sh scripts/vt.sh go build ./... 2>&1 | tail -5`},
		}, measures{Steps: 4, Searches: 2, Reads: 1, ShellEdits: 1}},
		{
			"a file written from a here-document is not read, and its lines are not commands",
			[]call{{Name: "shell", Command: "cat > /tmp/x.py <<'EOF'\nimport os\ngrep = 1; cat = 2\nEOF\npython3 /tmp/x.py && head -n 5 out.txt"}},
			measures{Steps: 1, Reads: 1},
		},
		{
			"Codex's commands arrive as reads and searches that carry the command",
			[]call{{Name: "read", Command: "nl -ba store/store.go"}, {Name: "search", Command: "rg -n Reader store"}},
			measures{Steps: 2, Reads: 1, Searches: 1},
		},
		{
			"nyte code is neither a search nor a read, and the skill is read by its path or in a command",
			[]call{
				{Name: "shell", Command: "nyte code refs Tree.End | head -5"},
				{Name: "read", Path: "/scratch/home/agent/skills/nyte-code/SKILL.md"},
			},
			measures{Steps: 2, Reads: 1, SkillRead: true},
		},
		{
			"a language server reached without nyte code: gopls behind vt.sh and in a loop, and Claude Code's LSP tool",
			[]call{
				{Name: "shell", Command: `which gopls; sh scripts/vt.sh gopls rename -w store/store.go:639:17 View; echo "exit $?"`},
				{Name: "shell", Command: `for os in darwin linux; do echo "== $os"; GOOS=$os gopls references -d internal/tree/tree.go:39:15; done`},
				{Name: "LSP"},
				{Name: "shell", Command: "pnpm exec tsc --noEmit"},
			},
			measures{Steps: 4, Direct: 3},
		},
		{
			"the skill read with cat",
			[]call{{Name: "shell", Command: "cat /scratch/home/agent/skills/nyte-code/SKILL.md"}},
			measures{Steps: 1, Reads: 1, SkillRead: true},
		},
	} {
		if got := measure(c.calls, nil); !reflect.DeepEqual(got, c.want) {
			t.Errorf("%s: measured %+v, want %+v", c.name, got, c.want)
		}
	}
}

func TestTheEnginesCommandsAreCountedByTheirWordAndExitCodeFromWhatTheShimSaw(t *testing.T) {
	t.Parallel()

	for args, want := range map[string][2]string{
		"code refs Tree.End":                        {"refs", "Tree.End"},
		"--home /h code --json impls X":             {"impls", "X"},
		"code refs --folder /x --all a.go:Tree.End": {"refs", "a.go:Tree.End"},
		"code rename Store.Read View --plan":        {"rename", "Store.Read"},
		"code generate test X":                      {"generate", "test"},
		"code check":                                {"check", ""},
		"code":                                      {"help", ""},
		"code --help":                               {"help", ""},
		"test ./store --run TestOpen":               {"test", "./store"},
		"profile ./store --run BenchmarkAppend":     {"profile", "./store"},
		"code move --to b.go a.go:Clip":             {"move", "a.go:Clip"},
		"code signature a.go:Dial --remove ctx":     {"signature", "a.go:Dial"},
		"test":                                      {"test", ""},
		"server status":                             {"", ""},
		"api call code.references {}":               {"", ""},
	} {
		if command, subject, ok := engineCommand(strings.Fields(args)); command != want[0] || subject != want[1] || ok != (want[0] != "") {
			t.Errorf("nyte %s is the command %q of %q (%t), want %q of %q", args, command, subject, ok, want[0], want[1])
		}
	}

	// A stand-in for nyte exits with the code its last argument names.
	dir := t.TempDir()
	nyte, log := filepath.Join(dir, "nyte"), filepath.Join(dir, "ran.jsonl")
	if err := os.WriteFile(nyte, []byte("#!/bin/sh\nfor last; do :; done\necho \"asked $*\"\nexit \"$last\"\n"), 0o700); err != nil {
		t.Fatal(err)
	}
	if seen, err := readRan(log); err != nil || seen != nil {
		t.Fatalf("no log reads as %v (%v), want nothing", seen, err)
	}
	for _, c := range []struct {
		args string
		exit int
	}{
		{"code refs 0", 0},
		{"code refs 4", 4},
		{"code move 5", 5},
		{"code def 2", 2},
		{"code def 1", 1},
		{"code check 3", 3},
		{"test 3", 3},
		{"server status 3", 3},
	} {
		if got := shim(nyte, log, strings.Fields(c.args)); got != c.exit {
			t.Errorf("the shim exited %d for nyte %s, want %d", got, c.args, c.exit)
		}
	}
	seen, err := readRan(log)
	if err != nil || len(seen) != 7 {
		t.Fatalf("the shim logged %v (%v), want the seven commands of the engine", seen, err)
	}
	got := measure(nil, seen)
	want := measures{
		Engine:   map[string]int{"refs": 2, "move": 1, "def": 2, "check": 1, "test": 1},
		Exits:    map[string]int{"refs 0": 1, "refs 4": 1, "move 5": 1, "def 2": 1, "def 1": 1, "check 3": 1, "test 3": 1},
		Uses:     got.Uses,
		Complete: 1, Errors: 2, Partial: 1, Unavailable: 1, Misused: 1, Failed: 1,
	}
	if !reflect.DeepEqual(got, want) {
		t.Errorf("measured %+v, want %+v", got, want)
	}
	if got, want := exitsOf(record{measures: want}), "1 check exit 3, 1 def exit 1, 1 def exit 2, 1 move exit 5, 1 refs exit 0, 1 refs exit 4, 1 test exit 3"; got != want {
		t.Errorf("a trial's line counts %q, want %q", got, want)
	}
}

func TestAUseIsPutBesideItsToolCallAndASearchForTheSameNameAfterACompleteAnswerIsSeen(t *testing.T) {
	t.Parallel()

	calls := []call{
		{Name: "read", Path: "/home/agent/skills/nyte-code/SKILL.md"},
		// The search in the same call was written before the answer was read.
		{Name: "shell", Command: `nyte code refs server/internal/tree/tree.go:Tree.End --all; echo "exit $?"; grep -rn '\.End\b' server --include='*.go'`},
		{Name: "shell", Command: "cd server && nyte code calls store/inbox.go:Dequeue | head -40"},
		{Name: "read", Path: "server/store/inbox.go"},
		{Name: "search", Pattern: `\bDequeue\(`, Path: "server"},
		// A partial answer asks for a search, so one after it confirms nothing.
		{Name: "shell", Command: "nyte code refs client.Dial"},
		{Name: "shell", Command: `rg -n 'client\.Dial\(' server`},
		// A place has no name to search for, and a search for another name is not this one's.
		{Name: "shell", Command: "nyte code impls server/store/store.go:162:6 && nyte code refs Store.Read"},
		{Name: "shell", Command: "rg -n Reader server/store"},
		{Name: "shell", Command: "for f in a.go b.go; do nyte code outline $f; done; nyte code check server/store; nyte test ./store"},
	}
	seen := []ran{
		{Args: []string{"code", "refs", "server/internal/tree/tree.go:Tree.End", "--all"}},
		{Args: []string{"code", "calls", "store/inbox.go:Dequeue"}},
		{Args: []string{"code", "refs", "client.Dial"}, Exit: 4},
		{Args: []string{"code", "impls", "server/store/store.go:162:6"}},
		{Args: []string{"code", "refs", "Store.Read"}},
		// The loop's variable is not what ran, so these match by their command alone.
		{Args: []string{"code", "outline", "a.go"}},
		{Args: []string{"code", "outline", "b.go"}, Exit: 1},
		{Args: []string{"code", "check", "server/store"}, Exit: 3},
		{Args: []string{"test", "./store"}, Exit: 3},
		{Args: []string{"code", "refs", "Lost.InAScript"}},
	}
	want := []use{
		{Command: "refs", Subject: "server/internal/tree/tree.go:Tree.End", Step: 2, Confirmed: "same"},
		{Command: "calls", Subject: "store/inbox.go:Dequeue", Step: 3, Confirmed: "next"},
		{Command: "refs", Subject: "client.Dial", Exit: 4, Step: 6},
		{Command: "impls", Subject: "server/store/store.go:162:6", Step: 8},
		{Command: "refs", Subject: "Store.Read", Step: 8},
		{Command: "outline", Subject: "a.go", Step: 10},
		{Command: "outline", Subject: "b.go", Exit: 1},
		{Command: "check", Subject: "server/store", Exit: 3, Step: 10},
		{Command: "test", Subject: "./store", Exit: 3, Step: 10},
		{Command: "refs", Subject: "Lost.InAScript"},
	}
	m := measure(calls, seen)
	if !reflect.DeepEqual(m.Uses, want) {
		t.Errorf("the uses are\n%+v, want\n%+v", m.Uses, want)
	}
	if m.Confirmed != 2 || !m.SkillRead || m.Complete != 6 || m.Errors != 2 {
		t.Errorf("measured %+v, want two answers confirmed, the skill read, six complete answers and two that found errors", m)
	}
	if got, want := usesOf(record{measures: m}), "refs server/internal/tree/tree.go:Tree.End=0 +search(same), calls store/inbox.go:Dequeue=0 +search(next), refs client.Dial=4, "; !strings.HasPrefix(got, want) {
		t.Errorf("a trial's uses read %q, want %q", got, want)
	}
}

func TestThePairedDifferenceIsTheMeanOverTasksThenOverRepetitions(t *testing.T) {
	t.Parallel()

	steps := func(arm, task string, rep, n int) record {
		return record{Arm: arm, Task: task, Expect: named(t, task).expect, Rep: rep, Steps: n}
	}
	records := []record{
		steps(armNone, "go-refs", 0, 10), steps(armCalled, "go-refs", 0, 4),
		steps(armNone, "ts-key", 0, 6), steps(armCalled, "ts-key", 0, 8),
		steps(armNone, "go-refs", 1, 12), steps(armCalled, "go-refs", 1, 2),
		// A repetition one arm never ran pairs with nothing.
		steps(armNone, "ts-key", 1, 7),
		steps(armCalled, "ts-key", 2, 9),
	}
	stepsOf := metrics[slices.IndexFunc(metrics, func(m metric) bool { return m.name == "steps" })]
	everything := scope{"all", func(record) bool { return true }}
	diffs, count := paired(records, everything, stepsOf)
	if want := []float64{-2, -10}; !slices.Equal(diffs, want) || count != 3 {
		t.Fatalf("the differences are %v over %d pairs, want %v over 3", diffs, count, want)
	}
	if got, want := mean(diffs), -6.0; got != want {
		t.Errorf("the mean is %v, want %v", got, want)
	}
	if got, want := spread(diffs), math.Sqrt(32); math.Abs(got-want) > 1e-9 {
		t.Errorf("the spread is %v, want %v", got, want)
	}
	if !math.IsNaN(spread(diffs[:1])) {
		t.Error("one repetition has a spread")
	}
	// Fewer steps favor an arm: the engine in both pairs of go-refs, none in ts-key's.
	if engine, none := favors(records, everything, stepsOf); engine != 2 || none != 1 {
		t.Errorf("%d pairs favor the engine and %d none, want 2 and 1", engine, none)
	}
	// An arm's value is the mean over tasks in each repetition it ran.
	if got, want := byRep(records, armNone, everything, stepsOf), []float64{8, 9.5}; !slices.Equal(got, want) {
		t.Errorf("the none arm's steps by repetition are %v, want %v", got, want)
	}

	var printed strings.Builder
	summarize(&printed, append(records, record{Arm: armNone, Task: "go-refs", Error: "the server didn't start"}))
	for _, want := range []string{
		"\n: 8 trials, 1 more left out as errors",
		"none    go-refs             2",
		"11.0±1.4",
		"engine minus none",
		"go-refs               2    2",
		// The tasks a language server has nothing to offer have a line of their own.
		"nothing               1    1",
		"-8.0±2.8",
		"the pairs that favor engine:none",
		"all                   3",
		"2:1",
		"the noise floor",
	} {
		if !strings.Contains(printed.String(), want) {
			t.Errorf("the summary lacks %q:\n%s", want, printed.String())
		}
	}
}

func checkout(t *testing.T) bench {
	t.Helper()
	top, err := output(t.Context(), ".", "git", "rev-parse", "--show-toplevel")
	if err != nil {
		t.Fatal(err)
	}
	return bench{repo: strings.TrimSpace(top), nyte: "/usr/bin/false", scratch: t.TempDir(), limit: time.Minute}
}

func named(t *testing.T, name string) task {
	t.Helper()
	return tasks[slices.IndexFunc(tasks, func(task task) bool { return task.name == name })]
}

func TestATrialWhoseServerNeverStartsLeavesNothingBehind(t *testing.T) {
	t.Parallel()

	b := checkout(t)
	r := b.trial(t.Context(), named(t, "go-refs"), "claude-code/sonnet", armNone, 0)
	if !strings.Contains(r.Error, "the server exited before it answered") || r.OK {
		t.Errorf("the trial ended %+v, want the error of a server that exited", r)
	}
	if left, err := os.ReadDir(b.scratch); err != nil || len(left) != 0 {
		t.Errorf("the scratch folder holds %v (%v), want nothing", left, err)
	}
}

func TestWhatATrialsCommandsLeftInTmpByNameIsFoundAndNothingElse(t *testing.T) {
	t.Parallel()

	mine, old, unnamed := "codebench-test-"+t.Name()+".log", "codebench-test-"+t.Name()+".old", "codebench-test-"+t.Name()+".other"
	for _, name := range []string{mine, old, unnamed} {
		if err := os.WriteFile("/tmp/"+name, nil, 0o600); err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() { _ = os.Remove("/tmp/" + name) })
	}
	calls := []call{
		{Name: "shell", Command: "sh scripts/vt.sh go vet ./... > /tmp/" + mine + " 2>&1; tail -5 /tmp/" + mine + "; cat /tmp/" + old + " /tmp/codebench-test-gone.log"},
		{Name: "read", Path: "/var/tmp/" + unnamed},
	}
	if got, want := strays(calls, map[string]bool{old: true}), []string{"/tmp/" + mine}; !slices.Equal(got, want) {
		t.Errorf("the strays are %v, want %v: not what was there before, not what no call names, not what is gone", got, want)
	}
}

func TestACopyHasTheDeclarationOutOfGitsSightAndWithoutThisBenchmark(t *testing.T) {
	t.Parallel()

	b := checkout(t)
	blob, err := output(t.Context(), b.repo, "git", "rev-parse", "--verify", "--quiet", "HEAD:"+declarationPath)
	if err != nil {
		t.Skip("the repository's HEAD has no " + declarationPath)
	}
	blob = strings.TrimSpace(blob)
	// go-tagged has a setup commit, which must stay the last one and hold no declaration.
	if err := makeCopy(t.Context(), b.repo, named(t, "go-tagged"), blob, b.copyDir()); err != nil {
		t.Fatal(err)
	}
	written, err := os.ReadFile(filepath.Join(b.copyDir(), declarationPath))
	if err != nil || !strings.Contains(string(written), `"providers"`) || !strings.Contains(string(written), "scripts/vt.sh") {
		t.Errorf("the copy's declaration reads %.80q (%v), want the repository's, which starts gopls under scripts/vt.sh", written, err)
	}
	for _, needs := range []string{"server/scripts/vt.sh", "ghostty-vt.json", "node_modules/.bin"} {
		if _, err := os.Stat(filepath.Join(b.copyDir(), needs)); err != nil {
			t.Errorf("the copy lacks %s, which the declaration refers to: %v", needs, err)
		}
	}
	if _, err := os.Stat(filepath.Join(b.copyDir(), "server", "bench", "code")); err == nil {
		t.Error("the copy holds this benchmark, whose source says what the arms are")
	}
	if seen, err := benchGit(t.Context(), b.copyDir(), "status", "--porcelain"); err != nil || seen != "" {
		t.Errorf("git sees %q in a new copy (%v), want nothing", seen, err)
	}
	if patch, err := patchOf(t.Context(), b.copyDir(), "HEAD"); err != nil || patch != "" {
		t.Errorf("an untouched copy's patch is %q (%v), want none", patch, err)
	}
	if subject, err := benchGit(t.Context(), b.copyDir(), "log", "-1", "--format=%s"); err != nil || strings.TrimSpace(subject) != named(t, "go-tagged").message {
		t.Errorf("the copy's last commit is %q (%v), want the task's setup", subject, err)
	}
}

func TestARunIsWholeRepetitionsWithTheFirstArmTurningAndTakesUpWhereItStopped(t *testing.T) {
	t.Parallel()

	picked := []task{named(t, "go-refs"), named(t, "ts-key"), named(t, "go-local")}
	slots := plan(picked, []string{"large", "small"}, []string{armNone, armCalled}, 3)
	if len(slots) != 36 {
		t.Fatalf("the plan has %d trials, want 3 tasks, 2 models, 2 arms and 3 repetitions", len(slots))
	}
	first := map[string]int{}
	for i, s := range slots {
		if s.rep != i/12 {
			t.Fatalf("trial %d is of repetition %d: a repetition must be whole before the next", i, s.rep)
		}
		if i%2 == 0 {
			first[s.arm]++
			if next := slots[i+1]; next.task != s.task || next.agent != s.agent || next.rep != s.rep || next.arm == s.arm {
				t.Errorf("trial %d %+v is followed by %+v, want the same task and model in the other arm", i, s, next)
			}
		}
	}
	if first[armNone] != 9 || first[armCalled] != 9 {
		t.Errorf("the arms go first %v times, want each as often as the other", first)
	}

	ran := func(s slot, variant, build, problem string) record {
		return record{Variant: variant, Build: build, Declared: "d1", Rep: s.rep, Task: s.task, Agent: s.agent, Arm: s.arm, Error: problem}
	}
	earlier := []record{ran(slots[0], "final", "b1", ""), ran(slots[1], "final", "b1", "the provider refused the run"), ran(slots[2], "other", "b0", "")}
	have, err := recorded(earlier, "final", "b1", "d1")
	if err != nil || len(have) != 1 || !have[slots[0]] {
		t.Errorf("the variant has %v recorded (%v), want its one trial that ran: not the one that failed as a trial, not another variant's", have, err)
	}
	if _, err := recorded(earlier, "final", "b2", "d1"); err == nil {
		t.Error("a variant recorded with another build of nyte is taken up")
	}
	if _, err := recorded(earlier, "final", "b1", "d2"); err == nil {
		t.Error("a variant recorded with another declaration is taken up")
	}
}

func TestARecordIsWrittenWhenTheCutGoesThroughACharacter(t *testing.T) {
	t.Parallel()
	path := filepath.Join(t.TempDir(), "records.jsonl")
	// The last 2000 bytes start at the second byte of a three-byte character.
	kept := strings.Repeat("a", 1998)
	if err := appendRecord(path, record{Calls: []call{{Output: ending("before …" + kept)}}}); err != nil {
		t.Fatal(err)
	}
	records, err := readRecords(path)
	if err != nil {
		t.Fatal(err)
	}
	if got := records[0].Calls[0].Output; got != kept {
		t.Errorf("the record holds %d bytes that start %q, want the %d after the cut character", len(got), got[:min(8, len(got))], len(kept))
	}
}

func TestANoneTrialThatRanNyteCodeIsFlagged(t *testing.T) {
	t.Parallel()

	ranIt := measure(nil, []ran{{Args: []string{"code", "refs", "Tree.End"}}})
	var printed strings.Builder
	summarize(&printed, []record{
		{Arm: armNone, Task: "go-refs", measures: ranIt},
		{Arm: armNone, Task: "ts-key"},
		{Arm: armCalled, Task: "go-refs", measures: ranIt, Setting: true, Listed: true},
	})
	if got := strings.Count(printed.String(), "CONTAMINATED"); got != 1 || !strings.Contains(printed.String(), "CONTAMINATED: the none arm's go-refs, rep 0, was told of the engine (false), read the skill (false) or ran the engine: 1 refs exit 0") {
		t.Errorf("the summary flags %d trials, want only the none arm's go-refs:\n%s", got, printed.String())
	}
}

func TestARecordIsJudgedAgainFromWhatItHolds(t *testing.T) {
	t.Parallel()

	b := checkout(t)
	asked := named(t, "go-impls")
	r := record{
		Arm: armNone, Task: asked.name, Kind: question, Pin: asked.pin, Ended: "completed", Answer: strings.Join(asked.truth, "\n"),
		Calls: []call{{Name: "shell", Command: "rg -n 'queries\\(\\)' server/store"}, {Name: "read"}},
		Ran:   []ran{{Args: []string{"code", "refs", "Reader"}, Exit: 4}},
	}
	got, err := b.rescore(t.Context(), r)
	if err != nil || !got.OK || got.Found != 4 || got.Searches != 1 || got.Reads != 1 || got.Steps != 2 || got.Partial != 1 || got.Engine["refs"] != 1 {
		t.Errorf("the truth rescored as %+v (%v), want it to pass with its calls counted", got, err)
	}
	r.Answer = asked.truth[0]
	if got, err := b.rescore(t.Context(), r); err != nil || got.OK || len(got.Missed) != 3 {
		t.Errorf("one place of four rescored as %+v (%v), want it to fail", got, err)
	}
	r.Answer, r.Ended = strings.Join(asked.truth, "\n"), "timeout"
	if got, err := b.rescore(t.Context(), r); err != nil || got.OK {
		t.Errorf("a trial that ran out of time rescored as %+v (%v), want it to fail", got, err)
	}

	if _, err := os.Stat(filepath.Join(b.repo, "node_modules", ".bin", "tsc")); err != nil {
		t.Skip("the repository has no node_modules, which a TypeScript task's copy links to")
	}
	moved := named(t, "ts-move")
	r = record{Arm: armNone, Task: moved.name, Kind: change, Pin: moved.pin, Ended: "completed"}
	if got, err := b.rescore(t.Context(), r); err != nil || got.OK || got.Broken {
		t.Errorf("no patch rescored as %+v (%v), want a failure that builds", got, err)
	}
	r.Patch = string(fixture(moved.solution))
	if got, err := b.rescore(t.Context(), r); err != nil || !got.OK {
		t.Errorf("the reference solution rescored as %+v (%v), want it to pass", got, err)
	}
	r.Patch = strings.ReplaceAll(r.Patch, `+import { toolInput } from "./input.ts";`, `+import { toolInput } from "./inputs.ts";`)
	if got, err := b.rescore(t.Context(), r); err != nil || got.OK || !got.Broken {
		t.Errorf("a patch with a wrong import rescored as %+v (%v), want a broken build", got, err)
	}
	// A task of the hard tier is judged at its own pin, and its decoy, which
	// type-checks on a Mac, is a broken build.
	twin := named(t, "go-platform")
	r = record{Arm: armCalled, Task: twin.name, Kind: change, Pin: twin.pin, Ended: "completed", Patch: string(fixture(twin.decoy))}
	r.Expect = helps
	if got, err := b.rescore(t.Context(), r); err != nil || got.OK || !got.Broken || !strings.Contains(got.Detail, "on linux") || got.Expect != twin.expect || got.Tier != tierHard {
		t.Errorf("the decoy rescored as %+v (%v), want a build broken on linux, with the task's tier and what it expects now", got, err)
	}
	r.Pin = named(t, "go-refs").pin
	if got, err := b.rescore(t.Context(), r); err != nil || got.Detail != "" {
		t.Errorf("a record of another pin rescored as %+v (%v), want it left as it was", got, err)
	}
	if left, err := os.ReadDir(b.scratch); err != nil || len(left) != 0 {
		t.Errorf("the scratch folder holds %v (%v), want nothing", left, err)
	}
}
