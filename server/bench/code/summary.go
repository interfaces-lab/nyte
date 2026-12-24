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
}

func tokens(v float64) string {
	if math.Abs(v) >= 10_000 {
		return fmt.Sprintf("%.0fk", v/1000)
	}
	return fmt.Sprintf("%.1fk", v/1000)
}

func plain(v float64) string { return fmt.Sprintf("%.1f", v) }

var metrics = []metric{
	{"ok%", func(r record) float64 {
		if r.OK {
			return 100
		}
		return 0
	}, func(v float64) string { return fmt.Sprintf("%.0f", v) }},
	// in is what the model read that no cache held, cached what a cache did.
	{"in", func(r record) float64 { return float64(r.Tokens.Input + r.Tokens.CacheWrite) }, tokens},
	{"cached", func(r record) float64 { return float64(r.Tokens.CacheRead) }, tokens},
	{"out", func(r record) float64 { return float64(r.Tokens.Output) }, tokens},
	{"cost$", func(r record) float64 { return r.Tokens.Cost }, func(v float64) string { return fmt.Sprintf("%.2f", v) }},
	{"steps", func(r record) float64 { return float64(r.Steps) }, plain},
	{"search", func(r record) float64 { return float64(r.Searches) }, plain},
	{"read", func(r record) float64 { return float64(r.Reads) }, plain},
	{"engine", func(r record) float64 { return float64(r.engineCalls()) }, plain},
	// direct is the language servers reached without nyte code, in either arm.
	{"direct", func(r record) float64 { return float64(r.Direct) }, plain},
	{"secs", func(r record) float64 { return r.Seconds }, func(v float64) string { return fmt.Sprintf("%.0f", v) }},
}

// A scope is the trials a summary line covers: one task, one language or all.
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

// paired is engine minus none for one metric over a scope: for every
// repetition, the mean of the difference over the tasks both arms ran, so a
// task counts once however long it is. It also says how many pairs there were.
func paired(records []record, in scope, m metric) (byRep []float64, pairs int) {
	type key struct {
		task string
		rep  int
	}
	arms := map[key]map[string]float64{}
	for _, r := range records {
		if !in.has(r) {
			continue
		}
		k := key{r.Task, r.Rep}
		if arms[k] == nil {
			arms[k] = map[string]float64{}
		}
		arms[k][r.Arm] = m.of(r)
	}
	reps := map[int][]float64{}
	for k, by := range arms {
		none, ran := by[armNone]
		engine, both := by[armEngine]
		if ran && both {
			reps[k.rep] = append(reps[k.rep], engine-none)
			pairs++
		}
	}
	for _, rep := range slices.Sorted(maps.Keys(reps)) {
		byRep = append(byRep, mean(reps[rep]))
	}
	return byRep, pairs
}

// summarize prints, for each variant and agent, every arm's means by task,
// by language and overall, then the paired difference between the arms.
// Trials that failed as trials are counted and left out.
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
		fmt.Fprintf(w, "\n%s %s: %d trials, %d more left out as errors\n", g.agent, g.variant, len(ran), errored)
		fmt.Fprintf(w, "%-7s %-11s %3s", "arm", "scope", "n")
		for _, m := range metrics {
			fmt.Fprintf(w, " %7s", m.name)
		}
		fmt.Fprintf(w, " %5s %5s %11s %5s %6s\n", "prec", "rec", "0/4/5/2/1", "skill", "broken")
		for _, arm := range []string{armNone, armEngine} {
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
				fmt.Fprintf(w, "%-7s %-11s %3d", arm, in.name, len(rows))
				for _, m := range metrics {
					values := make([]float64, len(rows))
					for i, r := range rows {
						values[i] = m.of(r)
					}
					fmt.Fprintf(w, " %7s", m.show(mean(values)))
				}
				// exits are the nyte code commands that exited 0, 4, 5, 2 and 1:
				// complete, partial, unavailable, misused and failed.
				var exits [5]int
				said, want, found, skill, broken := 0, 0, 0, 0, 0
				for _, r := range rows {
					said, want, found = said+r.Said, want+r.Want, found+r.Found
					for i, n := range []int{r.Complete, r.Partial, r.Unavailable, r.Misused, r.Failed} {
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
				fmt.Fprintf(w, " %5s %5s %11s %5d %6d\n", ratio(said), ratio(want), fmt.Sprintf("%d/%d/%d/%d/%d", exits[0], exits[1], exits[2], exits[3], exits[4]), skill, broken)
			}
		}

		// The none arm has nyte code on its PATH and is never told. A trial that
		// ran it anyway is not a trial without the engine.
		for _, r := range ran {
			if r.Arm == armNone && (r.engineCalls() > 0 || r.Listed || r.SkillRead) {
				fmt.Fprintf(w, "CONTAMINATED: the none arm's %s, rep %d, had the skill listed (%t), read it (%t) or ran nyte code: %s\n", r.Task, r.Rep, r.Listed, r.SkillRead, exitsOf(r))
			}
		}

		header := false
		for _, in := range scopes() {
			var line strings.Builder
			reps, pairs := 0, 0
			for _, m := range metrics {
				var byRep []float64
				byRep, pairs = paired(ran, in, m)
				if reps = len(byRep); reps == 0 {
					break
				}
				cell := signed(m, mean(byRep))
				if reps > 1 {
					cell += " ±" + m.show(spread(byRep))
				}
				fmt.Fprintf(&line, " %14s", cell)
			}
			if reps == 0 {
				continue
			}
			if !header {
				header = true
				fmt.Fprintf(w, "\nengine minus none, paired by task and repetition: the mean, and ± its standard deviation over the repetitions\n%-11s %5s %4s", "scope", "pairs", "reps")
				for _, m := range metrics {
					fmt.Fprintf(w, " %14s", m.name)
				}
				fmt.Fprintln(w)
			}
			fmt.Fprintf(w, "%-11s %5d %4d%s\n", in.name, pairs, reps, line.String())
		}
	}
}

func signed(m metric, v float64) string {
	if v > 0 {
		return "+" + m.show(v)
	}
	return m.show(v)
}

// exitsOf lists a trial's nyte code commands by subcommand and exit code.
func exitsOf(r record) string {
	if len(r.Exits) == 0 {
		return "none"
	}
	var listed []string
	for _, key := range slices.Sorted(maps.Keys(r.Exits)) {
		sub, code, _ := strings.Cut(key, " ")
		listed = append(listed, fmt.Sprintf("%d %s exit %s", r.Exits[key], sub, code))
	}
	return strings.Join(listed, ", ")
}

// line is one trial as it is printed when it ends.
func line(r record) string {
	if r.Error != "" {
		return fmt.Sprintf("%-7s %-11s rep %d  error: %s", r.Arm, r.Task, r.Rep, r.Error)
	}
	passed := "fail"
	if r.OK {
		passed = "pass"
	}
	judged := fmt.Sprintf("broken %t", r.Broken)
	if r.Kind == question {
		judged = fmt.Sprintf("found %d of %d, %d extra", r.Found, r.Want, r.Said-r.Found)
	}
	return fmt.Sprintf("%-7s %-11s rep %d  %s (%s; %s)  in %s cached %s out %s $%.2f  steps %d search %d read %d edit %d direct %d  nyte code: %s  %.0fs  code.skill=%t listed=%t read=%t skill=%.12s",
		r.Arm, r.Task, r.Rep, passed, r.Ended, judged,
		tokens(float64(r.Tokens.Input+r.Tokens.CacheWrite)), tokens(float64(r.Tokens.CacheRead)), tokens(float64(r.Tokens.Output)), r.Tokens.Cost,
		r.Steps, r.Searches, r.Reads, r.Edits, r.Direct, exitsOf(r), r.Seconds, r.Setting, r.Listed, r.SkillRead, r.Skill)
}
