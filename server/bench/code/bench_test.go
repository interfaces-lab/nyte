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

func TestTheTasksAreFiveOfEachLanguageAndNeverNameTheEngine(t *testing.T) {
	t.Parallel()

	langs, names := map[string]int{}, map[string]bool{}
	for _, task := range tasks {
		langs[task.lang]++
		if names[task.name] {
			t.Errorf("two tasks are named %s", task.name)
		}
		names[task.name] = true
		for _, word := range []string{"nyte code", "engine", "language server", "lsp", "gopls", "tsc --lsp"} {
			if strings.Contains(strings.ToLower(task.prompt), word) {
				t.Errorf("the prompt of %s says %q, which only one arm should hear of", task.name, word)
			}
		}
		switch task.kind {
		case question:
			if len(task.truth) == 0 || task.mark == "" || len(slices.Compact(slices.Sorted(slices.Values(task.truth)))) != len(task.truth) {
				t.Errorf("%s needs a truth without repeats and a mark", task.name)
			}
		case change:
			if task.check == nil || len(fixture(task.solution)) == 0 {
				t.Errorf("%s needs a check and a solution", task.name)
			}
		default:
			t.Errorf("%s is a %q", task.name, task.kind)
		}
	}
	if langs["go"] != 5 || langs["ts"] != 5 {
		t.Errorf("the tasks are %v, want five of go and five of ts", langs)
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
		}, measures{Steps: 4, Searches: 2, Reads: 1}},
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

func TestNyteCodeCommandsAreCountedByTheirWordAndExitCodeFromWhatTheShimSaw(t *testing.T) {
	t.Parallel()

	for args, want := range map[string]string{
		"code refs Tree.End":            "refs",
		"--home /h code --json impls X": "impls",
		"code generate test X":          "generate",
		"code":                          "help",
		"code --help":                   "help",
		"server status":                 "",
		"api call code.references {}":   "",
	} {
		if got, ok := subcommand(strings.Fields(args)); got != want || ok != (want != "") {
			t.Errorf("nyte %s is the subcommand %q (%t), want %q", args, got, ok, want)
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
		{"code refs 0", 0},
		{"server status 3", 3},
	} {
		if got := shim(nyte, log, strings.Fields(c.args)); got != c.exit {
			t.Errorf("the shim exited %d for nyte %s, want %d", got, c.args, c.exit)
		}
	}
	seen, err := readRan(log)
	if err != nil || len(seen) != 6 {
		t.Fatalf("the shim logged %v (%v), want the six nyte code commands", seen, err)
	}
	want := measures{
		Engine:   map[string]int{"refs": 3, "move": 1, "def": 2},
		Exits:    map[string]int{"refs 0": 2, "refs 4": 1, "move 5": 1, "def 2": 1, "def 1": 1},
		Complete: 2, Partial: 1, Unavailable: 1, Misused: 1, Failed: 1,
	}
	if got := measure(nil, seen); !reflect.DeepEqual(got, want) {
		t.Errorf("measured %+v, want %+v", got, want)
	}
	if got, want := exitsOf(record{measures: want}), "1 def exit 1, 1 def exit 2, 1 move exit 5, 2 refs exit 0, 1 refs exit 4"; got != want {
		t.Errorf("a trial's line lists %q, want %q", got, want)
	}
}

func TestThePairedDifferenceIsTheMeanOverTasksThenOverRepetitions(t *testing.T) {
	t.Parallel()

	steps := func(arm, task string, rep, n int) record {
		return record{Arm: arm, Task: task, Rep: rep, Steps: n}
	}
	records := []record{
		steps(armNone, "go-refs", 0, 10), steps(armEngine, "go-refs", 0, 4),
		steps(armNone, "ts-key", 0, 6), steps(armEngine, "ts-key", 0, 8),
		steps(armNone, "go-refs", 1, 12), steps(armEngine, "go-refs", 1, 2),
		// A repetition one arm never ran pairs with nothing.
		steps(armNone, "ts-key", 1, 7),
		steps(armEngine, "ts-key", 2, 9),
	}
	stepsOf := metrics[slices.IndexFunc(metrics, func(m metric) bool { return m.name == "steps" })]
	byRep, pairs := paired(records, scope{"all", func(record) bool { return true }}, stepsOf)
	if want := []float64{-2, -10}; !slices.Equal(byRep, want) || pairs != 3 {
		t.Fatalf("the differences are %v over %d pairs, want %v over 3", byRep, pairs, want)
	}
	if got, want := mean(byRep), -6.0; got != want {
		t.Errorf("the mean is %v, want %v", got, want)
	}
	if got, want := spread(byRep), math.Sqrt(32); math.Abs(got-want) > 1e-9 {
		t.Errorf("the spread is %v, want %v", got, want)
	}
	if !math.IsNaN(spread(byRep[:1])) {
		t.Error("one repetition has a spread")
	}

	var printed strings.Builder
	summarize(&printed, append(records, record{Arm: armNone, Task: "go-refs", Error: "the server didn't start"}))
	for _, want := range []string{"8 trials, 1 more left out as errors", "engine minus none", "go-refs         2    2"} {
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
	return bench{repo: strings.TrimSpace(top), nyte: "/usr/bin/false", scratch: t.TempDir(), agent: "claude-code/sonnet", limit: time.Minute}
}

func named(t *testing.T, name string) task {
	t.Helper()
	return tasks[slices.IndexFunc(tasks, func(task task) bool { return task.name == name })]
}

func TestATrialWhoseServerNeverStartsLeavesNothingBehind(t *testing.T) {
	t.Parallel()

	b := checkout(t)
	r := b.trial(t.Context(), named(t, "go-refs"), armNone, 0)
	if !strings.Contains(r.Error, "the server exited before it answered") || r.OK {
		t.Errorf("the trial ended %+v, want the error of a server that exited", r)
	}
	if left, err := os.ReadDir(b.scratch); err != nil || len(left) != 0 {
		t.Errorf("the scratch folder holds %v (%v), want nothing", left, err)
	}
}

func TestANoneTrialThatRanNyteCodeIsFlagged(t *testing.T) {
	t.Parallel()

	ranIt := measure(nil, []ran{{Args: []string{"code", "refs", "Tree.End"}}})
	var printed strings.Builder
	summarize(&printed, []record{
		{Arm: armNone, Task: "go-refs", measures: ranIt},
		{Arm: armNone, Task: "ts-key"},
		{Arm: armEngine, Task: "go-refs", measures: ranIt, Setting: true, Listed: true},
	})
	if got := strings.Count(printed.String(), "CONTAMINATED"); got != 1 || !strings.Contains(printed.String(), "CONTAMINATED: the none arm's go-refs, rep 0, had the skill listed (false), read it (false) or ran nyte code: 1 refs exit 0") {
		t.Errorf("the summary flags %d trials, want only the none arm's go-refs:\n%s", got, printed.String())
	}
}

func TestARecordIsJudgedAgainFromWhatItHolds(t *testing.T) {
	t.Parallel()

	b := checkout(t)
	asked := named(t, "go-impls")
	r := record{
		Arm: armNone, Task: asked.name, Kind: question, Pin: pin, Ended: "completed", Answer: strings.Join(asked.truth, "\n"),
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
	r = record{Arm: armNone, Task: moved.name, Kind: change, Pin: pin, Ended: "completed"}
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
	if left, err := os.ReadDir(b.scratch); err != nil || len(left) != 0 {
		t.Errorf("the scratch folder holds %v (%v), want nothing", left, err)
	}
}
