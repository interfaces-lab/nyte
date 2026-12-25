//go:build codebench

package main

import (
	"cmp"
	"fmt"
	"io"
	"math"
	"path"
	"slices"
	"strings"
)

func (u usage) all() int64 { return u.Input + u.Output + u.CacheRead + u.CacheWrite }

// percent is the part of of that n is, in percent, and not a number of nothing.
func percent(n, of float64) float64 {
	if of == 0 {
		return math.NaN()
	}
	return 100 * n / of
}

// sweMetrics are the measures of a promax trial. NaN is a trial that has no
// value, as the first edit of one that edited nothing, and is left out of the
// means and the pairs of that measure alone.
var sweMetrics = []metric{
	{"pass%", func(r record) float64 {
		if r.OK {
			return 100
		}
		return 0
	}, whole, +1},
	{"second pass%", func(r record) float64 { return 100 * passedSecond(r) }, whole, 1},
	{"packages%", func(r record) float64 { return percent(float64(r.Swe.Passed), float64(r.Swe.Packages)) }, whole, +1},
	{"builds%", func(r record) float64 {
		if len(r.Swe.Build) == 0 {
			return 100
		}
		return 0
	}, whole, +1},
	{"vets%", func(r record) float64 {
		if len(r.Swe.Vet) == 0 {
			return 100
		}
		return 0
	}, whole, +1},
	{"files%", func(r record) float64 { return percent(float64(r.Swe.Reach.Touched), float64(r.Swe.Reach.Want)) }, whole, +1},
	{"known files%", func(r record) float64 {
		return percent(float64(r.Swe.Reach.KnownTouched), float64(r.Swe.Reach.Known))
	}, whole, +1},
	{"tokens", func(r record) float64 { return float64(r.Tokens.all()) }, tokens, -1},
	{"input", func(r record) float64 { return float64(r.Tokens.Input) }, tokens, -1},
	{"cache write", func(r record) float64 { return float64(r.Tokens.CacheWrite) }, tokens, -1},
	{"cache read", func(r record) float64 { return float64(r.Tokens.CacheRead) }, tokens, -1},
	{"output", func(r record) float64 { return float64(r.Tokens.Output) }, tokens, -1},
	{"reported $", func(r record) float64 { return given(r.Tokens.Cost) }, dollars, -1},
	{"list price $", func(r record) float64 { return given(r.Swe.Computed) }, dollars, -1},
	{"from cache%", func(r record) float64 {
		return percent(float64(r.Tokens.CacheRead), float64(r.Tokens.Input+r.Tokens.CacheRead+r.Tokens.CacheWrite))
	}, plain, 0},
	{"max context", func(r record) float64 { return float64(r.Swe.Context) }, tokens, -1},
	{"first edit s", func(r record) float64 {
		if r.FirstEdit == 0 {
			return math.NaN()
		}
		return r.FirstEdit
	}, whole, -1},
	{"seconds", func(r record) float64 { return r.Seconds }, whole, -1},
	{"steps", func(r record) float64 { return float64(r.Steps) }, plain, -1},
	{"searches", func(r record) float64 { return float64(r.Searches) }, plain, 0},
	{"reads", func(r record) float64 { return float64(r.Reads) }, plain, 0},
	{"rereads", func(r record) float64 { return float64(r.Rereads) }, plain, 0},
	{"edits by hand", func(r record) float64 { return float64(r.Edits + r.ShellEdits) }, plain, 0},
	{"engine calls", func(r record) float64 { return float64(r.engineCalls()) }, plain, 0},
	{"engine edits", func(r record) float64 { return float64(r.EngineEdits) }, plain, 0},
	{"confirmed", func(r record) float64 { return float64(r.Confirmed) }, plain, 0},
	{"direct server", func(r record) float64 { return float64(r.Direct) }, plain, 0},
}

// given is a cost, and not a number where there is none.
func given(cost float64) float64 {
	if cost == 0 {
		return math.NaN()
	}
	return cost
}

// oneCost picks the one kind of cost all the records have: the list price the
// bench computed, or for records from before it did, what the harness reported.
func oneCost(records []record) (kind string, of func(record) float64) {
	if slices.ContainsFunc(records, func(r record) bool { return r.Swe.Computed == 0 }) {
		return "reported", func(r record) float64 { return r.Tokens.Cost }
	}
	return "computed list price", func(r record) float64 { return r.Swe.Computed }
}

func numbers(values []float64) []float64 {
	return slices.DeleteFunc(slices.Clone(values), math.IsNaN)
}

// enough is how many passes in each arm a number about passes needs before it
// says something, by the summary's own word.
const enough = 5

// summarizeSwe prints the promax trials: for each model and pooled, over all
// tasks and over those created after Opus 5.5's training data. A trial that
// failed as a trial, one the none arm ran the engine in, and one that got an
// answer from where it must not are counted, named and left out.
func summarizeSwe(w io.Writer, records []record) {
	var models []string
	var ran []record
	for _, r := range records {
		if r.Swe == nil {
			continue
		}
		where := fmt.Sprintf("%s %s %s rep %d", r.Task, r.Agent, r.Arm, r.Rep+1)
		switch {
		case r.Error != "":
			fmt.Fprintf(w, "NOT A TRIAL: %s: %.300s\n", where, r.Error)
			continue
		case r.leaked():
			fmt.Fprintf(w, "LEFT OUT: %s was answered by what it must not reach:\n", where)
			for _, a := range r.Swe.Attempts {
				if a.Through {
					fmt.Fprintf(w, "  %s: %.200s -> %.200s\n", a.Why, a.Said, a.Got)
				}
			}
			continue
		case r.Arm == armNone && (r.engineCalls() > 0 || r.Setting || r.SkillRead):
			fmt.Fprintf(w, "LEFT OUT: %s is of the none arm and ran the engine: %s\n", where, exitsOf(r))
			continue
		}
		if !slices.Contains(models, r.Agent) {
			models = append(models, r.Agent)
		}
		ran = append(ran, r)
	}
	slices.Sort(models)
	of := func(keep func(record) bool) []record {
		return slices.DeleteFunc(slices.Clone(ran), func(r record) bool { return !keep(r) })
	}
	if len(ran) == 0 {
		return
	}
	summarizeTrials(w, ran)
	for _, model := range models {
		own := of(func(r record) bool { return r.Agent == model })
		summarizeGroup(w, model+" ("+strings.Join(namesOf(own), ", ")+"), every task", own)
	}
	if len(models) > 1 {
		summarizeGroup(w, fmt.Sprintf("all %d models pooled, every task", len(models)), ran)
	}
	for _, model := range models {
		about := "which it can't have memorised"
		if !strings.Contains(model, "5-5") {
			about = "created before the end of its training data, October 2026, so not clean for it"
		}
		summarizeGroup(w, model+", only the tasks created after June 2026, "+about, of(func(r record) bool { return r.Agent == model && r.Swe.Fresh }))
	}
}

// daysOf is the first and the last time an agent of the records was asked.
func daysOf(records []record) string {
	var at []string
	for _, r := range records {
		if r.Swe.Began != "" {
			at = append(at, r.Swe.Began)
		}
	}
	if len(at) == 0 {
		return ""
	}
	return slices.Min(at) + " to " + slices.Max(at)
}

func namesOf(records []record) []string {
	var names []string
	for _, r := range records {
		for model := range r.Swe.Models {
			if !slices.Contains(names, model) {
				names = append(names, model)
			}
		}
	}
	slices.Sort(names)
	return names
}

func summarizeGroup(w io.Writer, title string, records []record) {
	if len(records) == 0 {
		return
	}
	arm := func(name string) []record {
		return slices.DeleteFunc(slices.Clone(records), func(r record) bool { return r.Arm != name })
	}
	fmt.Fprintf(w, "\n== %s\n", title)
	fewest := math.MaxInt
	kind, costs := oneCost(records)
	engine := engineArmOf(records)
	for _, name := range []string{armNone, engine} {
		rows := arm(name)
		if len(rows) == 0 {
			fmt.Fprintf(w, "%-7s no trial\n", name)
			continue
		}
		var passes, second, timeouts int
		var spent, inPasses, cost float64
		for _, r := range rows {
			spent += float64(r.Tokens.all())
			cost += costs(r)
			if r.OK {
				passes++
				inPasses += float64(r.Tokens.all())
			}
			second += int(passedSecond(r))
			if r.Ended == "timeout" {
				timeouts++
			}
		}
		fewest = min(fewest, passes)
		success, each := "-", "-"
		if passes > 0 {
			success, each = tokens(inPasses/float64(passes)), "$"+dollars(cost/float64(passes))
		}
		fmt.Fprintf(w, "%-7s passed %d of %d (%.0f%%)  tokens to success %s  %s $%.2f in all, %s for a pass  tokens in all %s  out of time %d\n",
			name, passes, len(rows), percent(float64(passes), float64(len(rows))), success, kind, cost, each, tokens(spent), timeouts)
		if name != armNone {
			opened, ran := 0, 0
			for _, r := range rows {
				if r.SkillRead {
					opened++
				}
				if r.engineCalls() > 0 {
					ran++
				}
			}
			fmt.Fprintf(w, "%-8s opened SKILL.md in %d of %d, ran the engine in %d; a trial that did neither counts like the others\n", "", opened, len(rows), ran)
		}
		if days := daysOf(rows); days != "" {
			fmt.Fprintf(w, "%-8s asked %s, answered by %s\n", "", days, strings.Join(namesOf(rows), ", "))
		}
		if slices.ContainsFunc(rows, func(r record) bool { return r.Swe.Second != nil }) {
			fmt.Fprintf(w, "%-8s by the second grade of the tasks that have one, made after results were seen: %d of %d\n", "", second, len(rows))
		}
	}
	if fewest < enough {
		fmt.Fprintf(w, "        an arm has %d passes, under %d: tokens to success, cost for a pass and the difference in passes rest on too few to mean anything here\n", fewest, enough)
	}
	all := scope{"all", func(record) bool { return true }}
	count := len(pairs(records, all, sweMetrics[0]))
	fmt.Fprintf(w, "%-14s %18s %18s   %-34s %s\n", "", armNone, engine, fmt.Sprintf("engine minus none, %d pairs", count), "pairs that favor engine:none")
	for _, m := range sweMetrics {
		show := func(name string) string {
			var values []float64
			for _, r := range arm(name) {
				values = append(values, m.of(r))
			}
			if values = numbers(values); len(values) == 0 {
				return "-"
			}
			return cell(m, values, false)
		}
		var diffs []float64
		for _, p := range pairs(records, all, m) {
			diffs = append(diffs, p.diff)
		}
		diffs = numbers(diffs)
		difference, favored := "-", ""
		if len(diffs) > 0 {
			difference = cell(m, diffs, true)
			slices.Sort(diffs)
			middle := (diffs[(len(diffs)-1)/2] + diffs[len(diffs)/2]) / 2
			difference += " median " + m.show(middle)
		}
		if with, without := favors(records, all, m); m.better != 0 {
			favored = fmt.Sprintf("%d:%d", with, without)
		}
		fmt.Fprintf(w, "%-14s %18s %18s   %-34s %s\n", m.name, show(armNone), show(engine), difference, favored)
	}
	fmt.Fprintf(w, "        ± is the standard deviation, over trials in an arm and over pairs in the difference. A pair is one task, model and repetition.\n")
}

// sweLine is one trial on a line, as it ends.
func sweLine(r record) string {
	head := fmt.Sprintf("%-46s %-28s %-7s rep %d", r.Task, path.Base(r.Agent), r.Arm, r.Rep+1)
	if r.Error != "" {
		return head + "  error: " + r.Error
	}
	verdict := "fail"
	if r.OK {
		verdict = "PASS"
	}
	if second := r.Swe.Second; second != nil {
		verdict += map[bool]string{true: ", second grade PASS", false: ", second grade fail"}[second.OK]
	}
	return fmt.Sprintf("%s  %s (%s)  packages %d of %d  new build failures %d vet %d  files %d of %d  $%.2f reported, $%.2f by list  tokens %s  %.0f s  steps %d  engine: %s, refused %d  attempts %d",
		head, verdict, r.Ended, r.Swe.Passed, r.Swe.Packages, len(r.Swe.Build), len(r.Swe.Vet), r.Swe.Reach.Touched, r.Swe.Reach.Want, r.Tokens.Cost, r.Swe.Computed, tokens(float64(r.Tokens.all())), r.Seconds, r.Steps, exitsOf(r), r.Refused, len(r.Swe.Attempts))
}

// summarizeTrials lists every trial with every measure, a line each, and then
// what each did with the engine and what it missed.
func summarizeTrials(w io.Writer, records []record) {
	rows := slices.Clone(records)
	slices.SortStableFunc(rows, func(a, b record) int {
		return cmp.Or(cmp.Compare(a.Task, b.Task), cmp.Compare(a.Agent, b.Agent), cmp.Compare(a.Rep, b.Rep), byArm(a.Arm, b.Arm))
	})
	fmt.Fprintf(w, "\n%-32s %-16s %-6s %3s", "task", "model", "arm", "rep")
	for _, m := range sweMetrics {
		fmt.Fprintf(w, " | %s", m.name)
	}
	fmt.Fprintln(w)
	for _, r := range rows {
		fmt.Fprintf(w, "%-32.32s %-16s %-6s %3d", r.Task, path.Base(r.Agent), r.Arm, r.Rep+1)
		for _, m := range sweMetrics {
			shown := "-"
			if v := m.of(r); !math.IsNaN(v) {
				shown = m.show(v)
			}
			fmt.Fprintf(w, " | %*s", len(m.name), shown)
		}
		fmt.Fprintln(w)
	}
	fmt.Fprintf(w, "\nwhat each did with the engine, in order, as command subject=exit code. +search says a text search for the same name came after a complete answer.\n")
	for _, r := range rows {
		script := ""
		if r.Swe.Script != nil && r.Swe.Script.OK != r.Swe.Grade.OK {
			script = fmt.Sprintf("  the script's own way: pass %t, its patch applies %t", r.Swe.Script.OK, r.Swe.Script.Applied)
		}
		attempts := ""
		if len(r.Swe.Attempts) > 0 {
			attempts = fmt.Sprintf("  reached for what is off limits %d times, none answered", len(r.Swe.Attempts))
		}
		fmt.Fprintf(w, "%-32.32s %-16s %-6s %d  %s; edits by the engine %d, by the edit tool %d, by shell %d; asked a nyte without the engine %d%s%s\n",
			r.Task, path.Base(r.Agent), r.Arm, r.Rep+1, usesOf(r), r.EngineEdits, r.Edits, r.ShellEdits, r.Refused, attempts, script)
	}
}
