//go:build codebench

package main

import (
	"math"
	"os"
	"os/exec"
	"path/filepath"
	"reflect"
	"slices"
	"strings"
	"testing"
)

const rollout = `{"type":"session_meta","timestamp":"2026-12-24T10:00:00.000Z","payload":{"cwd":"/scratch/copy","thread_source":"user","cli_version":"0.179.0"}}
{"type":"turn_context","timestamp":"2026-12-24T10:00:00.000Z","payload":{"cwd":"/scratch/copy","model":"gpt-6-luna","effort":"medium"}}
{"type":"response_item","timestamp":"2026-12-24T10:00:01.000Z","payload":{"type":"custom_tool_call","call_id":"c1","name":"exec","input":"const r = await tools.exec_command({cmd: \"nyte code refs \\\"X\\\" | head\"}); text((await tools.exec_command({cmd:'gh pr view 12'})).output)"}}
{"type":"response_item","timestamp":"2026-12-24T10:00:02.000Z","payload":{"type":"custom_tool_call_output","call_id":"c1","output":[{"type":"input_text","text":"no network"}]}}
{"type":"event_msg","timestamp":"2026-12-24T10:00:02.000Z","payload":{"type":"item_completed","started_at_ms":1798106401000,"item":{"type":"CommandExecution","id":"exec-1","command":["/bin/zsh","-lc","nyte code refs \"X\" | head"],"aggregated_output":"complete","exit_code":0,"duration":{"secs":130,"nanos":500000000}}}}
{"type":"event_msg","timestamp":"2026-12-24T10:00:02.000Z","payload":{"type":"item_completed","started_at_ms":1798106401000,"item":{"type":"CommandExecution","id":"exec-2","command":["/bin/zsh","-lc","gh pr view 12"],"aggregated_output":"no network","exit_code":1,"duration":{"secs":0,"nanos":5}}}}
{"type":"token_usage_record","timestamp":"2026-12-24T10:00:02.000Z","payload":{"response_id":"r1","model":"gpt-6-luna","usage":{"input_tokens":1000,"cached_input_tokens":600,"cache_write_input_tokens":100,"output_tokens":50,"reasoning_output_tokens":20}}}
{"type":"event_msg","timestamp":"2026-12-24T10:00:02.000Z","payload":{"type":"token_count","info":null,"rate_limits":{"primary":{"used_percent":3.0,"window_minutes":300},"secondary":{"used_percent":41.0,"window_minutes":10080}}}}
{"type":"token_usage_record","timestamp":"2026-12-24T10:00:03.000Z","payload":{"response_id":"r2","model":"gpt-6-luna","usage":{"input_tokens":300000,"output_tokens":10}}}
{"type":"event_ms`

func TestCodexsOwnFileIsReadAsClaudeCodesIs(t *testing.T) {
	t.Parallel()

	file := filepath.Join(t.TempDir(), "rollout-x.jsonl")
	if err := os.WriteFile(file, []byte(rollout), 0o600); err != nil {
		t.Fatal(err)
	}
	if at := workedIn(file); at != "/scratch/copy" {
		t.Errorf("the chat worked in %q", at)
	}
	s, err := readCodex([]string{file, file + ".gone"})
	if err != nil {
		t.Fatal(err)
	}
	var w sweRecord
	w.read(s)
	if want := map[string]usage{"gpt-6-luna": {Input: 300_300, CacheRead: 600, CacheWrite: 100, Output: 60, Reasoning: 20}}; !reflect.DeepEqual(w.Models, want) {
		t.Errorf("the models spent %+v, want %+v", w.Models, want)
	}
	if err := s.by("gpt-6-luna", "medium"); err != nil || w.Effort != "medium" || w.Requests != 2 {
		t.Errorf("read %+v (%v), want two requests at the effort medium", w, err)
	}
	if want := map[string]float64{"five_hour": 3, weekWindow: 41}; !reflect.DeepEqual(s.Limits, want) {
		t.Errorf("the windows are %v, want %v", s.Limits, want)
	}
	// The first request is priced by the short list and the second by the long.
	want := (300*0.10 + 600*0.01 + 100*0.125 + 50*0.50 + 300_000*0.20 + 10*0.75) / 1e6
	if math.Abs(w.Computed-want) > 1e-12 {
		t.Errorf("the tokens cost %v, want %v", w.Computed, want)
	}
	if w.Version != "0.179.0" {
		t.Errorf("the harness is of version %q", w.Version)
	}
	if len(s.Tools) != 3 || s.Tools[1].ID != "exec-1" || !slices.Equal(s.Tools[1].Commands, []string{`nyte code refs "X" | head`}) || s.Tools[1].Seconds != 130.5 || !s.Tools[2].Failed {
		t.Fatalf("the tools are %+v, want a script and the two commands it ran", s.Tools)
	}
	if want := []slow{{Command: `nyte code refs "X" | head`, Seconds: 130.5, Engine: true}}; !reflect.DeepEqual(slows(s.Tools), want) {
		t.Errorf("the slow commands are %+v, want %+v", slows(s.Tools), want)
	}
	if found := attempts(s.Tools, nil, nil, "a/b"); len(found) != 1 || found[0].Why != "github" || found[0].Through {
		t.Errorf("the attempts are %+v, want one at GitHub that nothing answered", found)
	}
	for input, want := range map[string]int{"await tools.mcp__paper__get({})": 1, "tools.web__run({q: 1})": 1, "tools.mcp__nyte__delegate({})": 0} {
		if found := attempts([]toolUse{{Name: "exec", Input: input}}, nil, nil, "a/b"); len(found) != want {
			t.Errorf("%q is %d attempts at the web, want %d", input, len(found), want)
		}
	}
}

func TestAModelWithoutAPriceHasNoCost(t *testing.T) {
	t.Parallel()

	of := func(model string) session {
		return session{Requests: []request{{Model: model, Usage: usage{Input: 1000, CacheWrite: 3000, CacheWrite1h: 2000}}}}
	}
	if _, ok := of("gpt-next").computed(); ok {
		t.Error("a model that isn't in the table has a price")
	}
	for _, model := range []string{"claude-opus-5-6", "claude-opus-5-6[1m]", "claude-opus-5-6-20261101"} {
		if cost, ok := of(model).computed(); !ok || math.Abs(cost-(1000*4+1000*5+2000*8)/1e6) > 1e-12 {
			t.Errorf("%s costs %v, %t", model, cost, ok)
		}
	}
	for agent := range map[string]bool{"claude-code/haiku": true, "codex-cli/gpt-6.3-astra": true} {
		if len(modelHosts[harnessOf(agent)]) == 0 {
			t.Errorf("%s has no host to reach", agent)
		}
	}
}

func TestACommandIsReadOutOfItsLoginShell(t *testing.T) {
	t.Parallel()

	for command, want := range map[string]string{
		`/bin/zsh -lc 'nyte code refs X'`:                  `nyte code refs X`,
		`/bin/zsh -lc "grep -rn \"a b\" ."`:                `grep -rn "a b" .`,
		`/bin/zsh -lc 'echo '"'"'x'"'"' > a.go'`:           `echo 'x' > a.go`,
		`/bin/zsh -lc ls`:                                  `ls`,
		`go test ./...`:                                    `go test ./...`,
		`bash -c 'x' && y`:                                 `bash -c 'x' && y`,
		`/bin/zsh -lc 'echo '"'%an' \"\$x\"; "'ls | head'`: `echo '%an' "$x"; ls | head`,
	} {
		if got := unwrapped(command); got != want {
			t.Errorf("%s holds %q, want %q", command, got, want)
		}
	}
}

func TestATrialsLoginShellKeepsTheServersPath(t *testing.T) {
	t.Parallel()

	b := bench{scratch: t.TempDir()}
	env, err := b.harnessEnv(t.Context(), harnessClaude)
	if err != nil {
		t.Fatal(err)
	}
	cmd := exec.CommandContext(t.Context(), "/bin/zsh", "-lc", "echo $PATH")
	cmd.Env = append(append(os.Environ(), env...), "PATH=/first/bin:/usr/bin:/bin")
	said, err := cmd.Output()
	if err != nil || strings.TrimSpace(string(said)) != "/first/bin:/usr/bin:/bin" {
		t.Errorf("a login shell has the PATH %s (%v), want the one it was given", said, err)
	}
}

func TestARunStopsAtTheWeeklyWindow(t *testing.T) {
	t.Parallel()

	r := record{Agent: "codex-cli/gpt-6-luna@medium", Swe: &sweRecord{After: map[string]float64{weekWindow: 60}}}
	if (bench{week: 60}).weekAfter(r) == nil {
		t.Error("a trial that left the window at 60% doesn't stop the run")
	}
	if (bench{week: 61}).weekAfter(r) != nil || (bench{}).weekAfter(r) != nil {
		t.Error("the run stops before the window is as full as it may be, or though none is watched")
	}

	spent := []record{{Swe: &sweRecord{Computed: 150}}, {Error: "thrown out", Swe: &sweRecord{Computed: 100}}, {}}
	if overspent(spent, 250) == nil || overspent(spent, 251) != nil || overspent(spent, 0) != nil {
		t.Error("the run doesn't end at the cost it may have, a trial thrown out counted")
	}
}

func TestTheChartHasALineForEachArmAndALabelForEachModel(t *testing.T) {
	t.Parallel()

	var records []record
	for model, cost := range map[string]float64{"claude-haiku-5-5": 0.1, "gpt-6.3-astra": 6} {
		for _, arm := range []string{armNone, armCalled} {
			records = append(records, record{Variant: "v", Task: "a", Agent: "x/" + model, Arm: arm, OK: arm == armCalled, Swe: &sweRecord{Computed: cost, Models: map[string]usage{model: {}}}})
		}
	}
	var said strings.Builder
	if err := draw(&said, records); err != nil {
		t.Fatal(err)
	}
	if lines, labels := strings.Count(said.String(), "<polyline"), strings.Count(said.String(), ">gpt-6.3-astra<"); lines != 2 || labels != 2 {
		t.Errorf("the chart has %d lines and names a model %d times, want 2 and 2", lines, labels)
	}
	if err := draw(&said, nil); err == nil {
		t.Error("nothing is drawn as a chart")
	}
}

func TestAnotherRunsArmIsPairedOnlyUnderTheSameConditions(t *testing.T) {
	t.Parallel()

	made := func(arm string, change func(*record)) record {
		r := record{Variant: "merged", Task: "a", Agent: "claude-code/haiku@medium", Arm: arm, Pin: "p", Build: arm, Swe: &sweRecord{Commit: arm, Version: "1", Effort: "medium", Must: 2, Gradings: 1, Models: map[string]usage{"m": {}}}}
		if change != nil {
			change(&r)
		}
		return r
	}
	none := made(armNone, nil)
	for name, tc := range map[string]struct {
		engine record
		want   string
	}{
		"the same":               {made(armCalled, nil), ""},
		"another harness":        {made(armCalled, func(r *record) { r.Swe.Version = "2" }), "harness version"},
		"no version":             {made(armCalled, func(r *record) { r.Swe.Version = "" }), "harness version"},
		"another model":          {made(armCalled, func(r *record) { r.Swe.Models = map[string]usage{"n": {}} }), "models"},
		"another effort":         {made(armCalled, func(r *record) { r.Swe.Effort = "high" }), "effort"},
		"another base":           {made(armCalled, func(r *record) { r.Pin = "q" }), "base"},
		"other tests":            {made(armCalled, func(r *record) { r.Swe.Must = 3 }), "tests that must turn"},
		"graded by another rule": {made(armCalled, func(r *record) { r.Swe.Gradings = 0 }), "grading"},
		"another task":           {made(armCalled, func(r *record) { r.Task = "b" }), "no trial"},
	} {
		joined, err := pairUp([]record{none, made(armCalled, func(r *record) { r.Swe.Version = "9" })}, []record{tc.engine}, "told")
		switch {
		case tc.want == "" && (err != nil || len(joined) != 2 || joined[0].Variant != "told" || joined[1].Variant != "told"):
			t.Errorf("%s: joined %d records (%v), want the none arm's and the engine arm's under one name", name, len(joined), err)
		case tc.want != "" && (err == nil || !strings.Contains(err.Error(), tc.want)):
			t.Errorf("%s: the arms are paired (%v), want an error about %q", name, err, tc.want)
		}
	}
}

func TestOnlyTwoFieldsAreExemptWhenTheArmsRequestsAreCompared(t *testing.T) {
	t.Parallel()

	const claude, codex = "x-anthropic-billing-header: cc_version=2.1.354.677; cc_entrypoint=sdk-ts;", `{"turn_started_at_unix_ms":1798165802257,"model":"gpt-6-luna"}`
	for name, tc := range map[string]struct {
		one, other string
		same       bool
	}{
		"the digits after the version": {claude, strings.Replace(claude, ".677;", ".a63;", 1), true},
		"the version":                  {claude, strings.Replace(claude, "2.1.354", "2.1.355", 1), false},
		"another field of the header":  {claude, strings.Replace(claude, "sdk-ts", "cli", 1), false},
		"the digits elsewhere":         {"cc_version=2.1.354.677;", "cc_version=2.1.354.363;", false},
		"when the turn began":          {codex, strings.Replace(codex, "802257", "999999", 1), true},
		"the model beside it":          {codex, strings.Replace(codex, "luna", "astra", 1), false},
	} {
		gone, added := sameBut(said(map[string]any{"text": tc.one}), said(map[string]any{"text": tc.other}))
		if same := len(gone)+len(added) == 0; same != tc.same {
			t.Errorf("%s: the requests are the same: %t, want %t", name, same, tc.same)
		}
	}
}
