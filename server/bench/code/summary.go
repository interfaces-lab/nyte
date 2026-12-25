//go:build codebench

package main

import (
	"fmt"
	"io"
	"maps"
	"math"
	"slices"
	"strings"
)

// A metric is one number of a trial that the summaries average.
type metric struct {
	name string
	of   func(r record) float64
	show func(v float64) string
	// better is +1 when more is better, -1 when less is, and 0 when the number
	// says what an arm did and not how well.
	better int
}

func tokens(v float64) string {
	if math.Abs(v) >= 10_000 {
		return fmt.Sprintf("%.0fk", v/1000)
	}
	return fmt.Sprintf("%.1fk", v/1000)
}

func plain(v float64) string   { return fmt.Sprintf("%.1f", v) }
func whole(v float64) string   { return fmt.Sprintf("%.0f", v) }
func dollars(v float64) string { return fmt.Sprintf("%.2f", v) }

var metrics = []metric{
	{"ok%", func(r record) float64 {
		if r.OK {
			return 100
		}
		return 0
	}, whole, +1},
	// in is what the model read that no cache held, cached what a cache did.
	{"in", func(r record) float64 { return float64(r.Tokens.Input + r.Tokens.CacheWrite) }, tokens, -1},
	{"cached", func(r record) float64 { return float64(r.Tokens.CacheRead) }, tokens, -1},
	{"out", func(r record) float64 { return float64(r.Tokens.Output) }, tokens, -1},
	{"cost$", func(r record) float64 { return r.Tokens.Cost }, dollars, -1},
	{"steps", func(r record) float64 { return float64(r.Steps) }, plain, -1},
	{"secs", func(r record) float64 { return r.Seconds }, whole, -1},
	{"search", func(r record) float64 { return float64(r.Searches) }, plain, 0},
	{"read", func(r record) float64 { return float64(r.Reads) }, plain, 0},
	{"engine", func(r record) float64 { return float64(r.engineCalls()) }, plain, 0},
	// confirm is the complete answers a text search for the same name followed.
	{"confirm", func(r record) float64 { return float64(r.Confirmed) }, plain, 0},
	// direct is the language servers reached without nyte code, in either arm.
	{"direct", func(r record) float64 { return float64(r.Direct) }, plain, 0},
}

// A scope is the trials a summary line covers: one task, one language, one
// tier, the tasks of one expectation, or all.
type scope struct {
	name string
	has  func(r record) bool
}

func scopes() []scope {
	var all []scope
	for _, t := range tasks {
		all = append(all, scope{t.name, func(r record) bool { return r.Task == t.name }})
	}
	for _, lang := range []string{"go", "ts"} {
		all = append(all, scope{lang, func(r record) bool { return r.Lang == lang }})
	}
	for _, tier := range []string{tierBase, tierHard} {
		all = append(all, scope{tier, func(r record) bool { return r.Tier == tier }})
	}
	for _, expect := range []string{helps, even, nothing, cannot} {
		all = append(all, scope{expect, func(r record) bool { return r.Expect == expect }})
	}
	return append(all, scope{"all", func(record) bool { return true }})
}

func mean(values []float64) float64 {
	sum := 0.0
	for _, v := range values {
		sum += v
	}
	return sum / float64(len(values))
}

// spread is the sample standard deviation, and NaN for fewer than two values.
func spread(values []float64) float64 {
	if len(values) < 2 {
		return math.NaN()
	}
	m, sum := mean(values), 0.0
	for _, v := range values {
		sum += (v - m) * (v - m)
	}
	return math.Sqrt(sum / float64(len(values)-1))
}

// byRep is one arm's value of a metric over a scope in each repetition it
// ran: the mean over the scope's tasks, so a task counts once however many
// tasks the scope has. For one task it is that task's value in each
// repetition, and its spread is the task's own.
func byRep(records []record, arm string, in scope, m metric) []float64 {
	reps := map[int][]float64{}
	for _, r := range records {
		if r.Arm == arm && in.has(r) {
			reps[r.Rep] = append(reps[r.Rep], m.of(r))
		}
	}
	var values []float64
	for _, rep := range slices.Sorted(maps.Keys(reps)) {
		values = append(values, mean(reps[rep]))
	}
	return values
}

// A pair is one task in one repetition that both arms ran, as the engine
// arm's value of a metric less the none arm's.
type pair struct {
	rep  int
	diff float64
}

func pairs(records []record, in scope, m metric) []pair {
	type key struct {
		task, agent string
		rep         int
	}
	arms := map[key]map[string]float64{}
	for _, r := range records {
		if !in.has(r) {
			continue
		}
		k := key{r.Task, r.Agent, r.Rep}
		if arms[k] == nil {
			arms[k] = map[string]float64{}
		}
		arms[k][r.Arm] = m.of(r)
	}
	var found []pair
	for k, by := range arms {
		none, ran := by[armNone]
		for arm, engine := range by {
			if arm != armNone && ran {
				found = append(found, pair{k.rep, engine - none})
			}
		}
	}
	return found
}

// paired is engine minus none for one metric over a scope: for every
// repetition, the mean of the difference over the tasks both arms ran. It
// also says how many pairs there were.
func paired(records []record, in scope, m metric) (diffs []float64, count int) {
	reps := map[int][]float64{}
	found := pairs(records, in, m)
	for _, p := range found {
		reps[p.rep] = append(reps[p.rep], p.diff)
	}
	for _, rep := range slices.Sorted(maps.Keys(reps)) {
		diffs = append(diffs, mean(reps[rep]))
	}
	return diffs, len(found)
}

// favors counts the pairs of a scope in which the engine arm did better by a
// metric, and those in which the none arm did. The rest tied.
func favors(records []record, in scope, m metric) (engine, none int) {
	for _, p := range pairs(records, in, m) {
		switch better := p.diff * float64(m.better); {
		case better > 0:
			engine++
		case better < 0:
			none++
		}
	}
	return engine, none
}

// cell is a mean over repetitions, with ± their spread when there are several.
func cell(m metric, values []float64, signed bool) string {
	shown := m.show(mean(values))
	if signed && mean(values) > 0 {
		shown = "+" + shown
	}
	if len(values) > 1 {
		shown += "±" + m.show(spread(values))
	}
	return shown
}

// summarize prints, for each variant and model: every arm's means by task, by
// language, by tier, by what the engine was expected to do, and overall; the
// difference between the arms, paired, with how many pairs favor each; and
// what each trial did with the engine. Trials that failed as trials are
// counted and left out.
func summarize(w io.Writer, records []record) {
	type group struct{ variant, agent string }
	var groups []group
	for _, r := range records {
		if g := (group{r.Variant, r.Agent}); !slices.Contains(groups, g) {
			groups = append(groups, g)
		}
	}
	for _, g := range groups {
		var ran []record
		errored := 0
		for _, r := range records {
			switch {
			case r.Variant != g.variant || r.Agent != g.agent:
			case r.Error != "":
				errored++
			default:
				ran = append(ran, r)
			}
		}
		var models []string
		for _, r := range ran {
			if r.Model != "" && !slices.Contains(models, r.Model) {
				models = append(models, r.Model)
			}
		}
		title := g.agent
		if len(models) > 0 {
			title += " (" + strings.Join(models, ", ") + ")"
		}
		if g.variant != "" {
			title += " " + g.variant
		}
		fmt.Fprintf(w, "\n%s: %d trials, %d more left out as errors\n", title, len(ran), errored)
		summarizeArms(w, ran)

		// The none arm has nyte code on its PATH and is never told. A trial that
		// ran it anyway is not a trial without the engine.
		for _, r := range ran {
			if r.Arm == armNone && (r.engineCalls() > 0 || r.Setting || r.SkillRead) {
				fmt.Fprintf(w, "CONTAMINATED: the none arm's %s, rep %d, was told of the engine (%t), read the skill (%t) or ran the engine: %s\n", r.Task, r.Rep, r.Setting, r.SkillRead, exitsOf(r))
			}
		}
		summarizePairs(w, ran)
		summarizeUses(w, ran)
	}
}

func summarizeArms(w io.Writer, ran []record) {
	fmt.Fprintf(w, "\neach arm: the mean over repetitions, ± the standard deviation over them. A scope of several tasks is averaged over its tasks first.\n")
	fmt.Fprintf(w, "%-7s %-17s %3s", "arm", "scope", "n")
	for _, m := range metrics {
		fmt.Fprintf(w, " %11s", m.name)
	}
	fmt.Fprintf(w, " %5s %5s %12s %5s %6s\n", "prec", "rec", "0/3/4/5/2/1", "skill", "broken")
	for _, arm := range []string{armNone, engineArmOf(ran)} {
		for _, in := range scopes() {
			var rows []record
			for _, r := range ran {
				if r.Arm == arm && in.has(r) {
					rows = append(rows, r)
				}
			}
			if len(rows) == 0 {
				continue
			}
			fmt.Fprintf(w, "%-7s %-17s %3d", arm, in.name, len(rows))
			for _, m := range metrics {
				fmt.Fprintf(w, " %11s", cell(m, byRep(ran, arm, in, m), false))
			}
			// exits are the engine's commands that exited 0, 3, 4, 5, 2 and 1:
			// complete, errors found, partial, unavailable, misused and failed.
			var exits [6]int
			said, want, found, skill, broken := 0, 0, 0, 0, 0
			for _, r := range rows {
				said, want, found = said+r.Said, want+r.Want, found+r.Found
				for i, n := range []int{r.Complete, r.Errors, r.Partial, r.Unavailable, r.Misused, r.Failed} {
					exits[i] += n
				}
				if r.SkillRead {
					skill++
				}
				if r.Broken {
					broken++
				}
			}
			// Precision and recall are over every place the scope's answers named.
			ratio := func(of int) string {
				if want == 0 {
					return "-"
				}
				return fmt.Sprintf("%.2f", float64(found)/math.Max(float64(of), 1))
			}
			fmt.Fprintf(w, " %5s %5s %12s %5d %6d\n", ratio(said), ratio(want), fmt.Sprintf("%d/%d/%d/%d/%d/%d", exits[0], exits[1], exits[2], exits[3], exits[4], exits[5]), skill, broken)
		}
	}
}

func summarizePairs(w io.Writer, ran []record) {
	var differences, wins strings.Builder
	for _, in := range scopes() {
		diffs, count := paired(ran, in, metrics[0])
		if count == 0 {
			continue
		}
		fmt.Fprintf(&differences, "%-17s %5d %4d", in.name, count, len(diffs))
		fmt.Fprintf(&wins, "%-17s %5d", in.name, count)
		for _, m := range metrics {
			diffs, _ := paired(ran, in, m)
			fmt.Fprintf(&differences, " %13s", cell(m, diffs, true))
			if m.better != 0 {
				engine, none := favors(ran, in, m)
				fmt.Fprintf(&wins, " %7s", fmt.Sprintf("%d:%d", engine, none))
			}
		}
		differences.WriteByte('\n')
		wins.WriteByte('\n')
	}
	if differences.Len() == 0 {
		return
	}
	fmt.Fprintf(w, "\nengine minus none, paired by task and repetition: the mean over repetitions, ± the standard deviation over them\n%-17s %5s %4s", "scope", "pairs", "reps")
	for _, m := range metrics {
		fmt.Fprintf(w, " %13s", m.name)
	}
	fmt.Fprintf(w, "\n%s", differences.String())
	fmt.Fprintf(w, "\nthe pairs that favor engine:none, by more passes for ok%% and by less for the rest. A pair that ties favors neither.\n%-17s %5s", "scope", "pairs")
	for _, m := range metrics {
		if m.better != 0 {
			fmt.Fprintf(w, " %7s", m.name)
		}
	}
	fmt.Fprintf(w, "\n%s", wins.String())
	fmt.Fprintf(w, "\nthe noise floor: a language server has nothing to offer the tasks under nothing, so their difference is what the engine arm pays for being told of the engine, and their ± is what a difference in another scope has to clear before it means anything.\n")
}

// summarizeUses prints what each trial did with the engine, for every trial
// of the engine arm and every other trial that has something to say.
func summarizeUses(w io.Writer, ran []record) {
	header := false
	for _, r := range ran {
		if r.Arm == armNone && r.engineCalls() == 0 && r.Direct == 0 && !r.SkillRead {
			continue
		}
		if !header {
			header = true
			fmt.Fprintf(w, "\nwhat each trial did with the engine: its commands in order, each as command subject=exit code (0 complete, 3 errors found, 4 partial, 5 unavailable, 2 misused, 1 failed). +search says a text search for the same name came after a complete answer, in the same call (same) or one of the next two (next). direct counts the language servers reached without nyte.\n")
		}
		passed := "fail"
		if r.OK {
			passed = "pass"
		}
		fmt.Fprintf(w, "%-7s %-17s rep %d  %s  skill read %-3s direct %d  %s\n", r.Arm, r.Task, r.Rep, passed, yes(r.SkillRead), r.Direct, usesOf(r))
	}
}

func yes(said bool) string {
	if said {
		return "yes"
	}
	return "no"
}

// usesOf lists a trial's commands of the engine in order.
func usesOf(r record) string {
	if len(r.Uses) == 0 {
		return "no command"
	}
	var listed []string
	for _, u := range r.Uses {
		shown := u.Command
		if u.Subject != "" {
			shown += " " + u.Subject
		}
		shown += fmt.Sprintf("=%d", u.Exit)
		if u.Confirmed != "" {
			shown += " +search(" + u.Confirmed + ")"
		}
		listed = append(listed, shown)
	}
	return strings.Join(listed, ", ")
}

// exitsOf counts a trial's commands of the engine by command and exit code.
func exitsOf(r record) string {
	if len(r.Exits) == 0 {
		return "none"
	}
	var listed []string
	for _, key := range slices.Sorted(maps.Keys(r.Exits)) {
		command, code, _ := strings.Cut(key, " ")
		listed = append(listed, fmt.Sprintf("%d %s exit %s", r.Exits[key], command, code))
	}
	return strings.Join(listed, ", ")
}

// line is one trial as it is printed when it ends.
func line(r record) string {
	if r.Error != "" {
		return fmt.Sprintf("%-18s %-7s %-17s rep %d  error: %s", r.Agent, r.Arm, r.Task, r.Rep, r.Error)
	}
	passed := "fail"
	if r.OK {
		passed = "pass"
	}
	judged := fmt.Sprintf("broken %t", r.Broken)
	if r.Kind == question {
		judged = fmt.Sprintf("found %d of %d, %d extra", r.Found, r.Want, r.Said-r.Found)
	}
	return fmt.Sprintf("%-18s %-7s %-17s rep %d  %s (%s; %s)  in %s cached %s out %s $%.2f  steps %d search %d read %d edit %d direct %d  engine: %s  %.0fs  trusted=%t code.skill=%t listed=%t read=%t skill=%.12s",
		r.Agent, r.Arm, r.Task, r.Rep, passed, r.Ended, judged,
		tokens(float64(r.Tokens.Input+r.Tokens.CacheWrite)), tokens(float64(r.Tokens.CacheRead)), tokens(float64(r.Tokens.Output)), r.Tokens.Cost,
		r.Steps, r.Searches, r.Reads, r.Edits, r.Direct, exitsOf(r), r.Seconds, r.Trusted, r.Setting, r.Listed, r.SkillRead, r.Skill)
}
