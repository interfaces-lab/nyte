//go:build codebench

package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"time"
)

const (
	suiteNyte   = "nyte"
	suitePromax = "promax"
	suiteMerged = "merged"
)

var (
	suite     = flag.String("suite", suiteNyte, "the tasks: nyte, the 27 written for this repository, promax, 18 Go tasks of SWE-Bench ProMax, or merged, tasks from recently merged pull requests. The last two have defaults of their own of -scratch, -agent, -reps, -timeout and -out")
	prepare   = flag.Bool("prepare", false, "promax, merged: download the tasks' changes, the base commits, the modules they need and the linters. Nothing after it reaches a network but the model's")
	rehearse  = flag.Bool("dry", false, "promax, merged: run both arms of each task with a scripted model in the model's place, compare what each was told, and ask the engine in each repository")
	probes    = flag.Bool("probe", false, "promax, merged: start the engine in each task's repository as a trial of the engine arm does, and ask it for its status, one show and one refs, with no agent")
	expects   = flag.String("expect", "claude-code/claude-opus-5-5=claude-opus-5-5,claude-code/opus=claude-opus-5-6,claude-code/sonnet=claude-sonnet-5-6,claude-code/haiku=claude-haiku-5-5,codex-cli/gpt-6.3-astra=gpt-6.3-astra,codex-cli/gpt-6-luna=gpt-6-luna", "promax, merged: the model that must answer each agent. A run stops at the first answer by another, or at another effort than the agent's")
	firstOnly = flag.Int("trials", 0, "promax, merged: stop once this many trials of the plan are recorded, for a look before the rest; 0 runs all")
	draft     = flag.String("draft", "", "merged: a task's file that is not in the suite, to prepare, admit and prove as if it were")
	admits    = flag.Bool("admit", false, "merged: print what the hidden tests of each task need that the base lacks and whether the statement says it, and fail on what it doesn't")
	chart     = flag.String("chart", "", "promax, merged: files of records, comma separated, to draw as an SVG: score against the list price of a trial, a line for each arm through its models")
	joins     = flag.String("pair", "", "promax, merged: files of records, comma separated, whose none arm is joined with the engine arm of -with, under the name -variant, into the new file -out; refused where the conditions differ")
	with      = flag.String("with", "", "promax, merged: the files of records whose engine arm -pair joins")
	exports   = flag.String("export", "", "promax, merged: files of records, comma separated, to print as a row for each model, effort and arm: score, cost and their intervals over the tasks")
	week      = flag.Float64("week", 60, "promax, merged: begin no trial once the harness says this much of its plan's weekly window is used, in percent, and stop; 0 doesn't watch it")
	loaded    = flag.Float64("load", 15, "promax, merged: start a trial, and time the engine with -probe, once the machine's load over a minute is under this; 0 doesn't wait")
	spend     = flag.Float64("spend", 250, "promax, merged: begin no trial once the trials recorded cost this much in dollars, by the computed list price, and stop; 0 doesn't watch it")
	beside    = flag.String("beside", "", "promax, merged: the records of lanes that run at the same time in scratch folders of their own, comma separated, whose cost counts to -spend; one that isn't there yet counts nothing")
	idle      = flag.Int("idle", 4, "promax, merged: stop when this many trials of the engine arm have ended and none ran a command of the engine, because the rest would compare two arms that are the same; 0 goes on")
)

// suiteDefaults are the defaults of the flags every suite has, for the suites
// of other projects.
var suiteDefaults = map[string]map[string]string{
	suitePromax: {
		"scratch": "~/nyte-scratch/promax",
		// medium is Claude Code's default for all of these. Unless told, it
		// would take the effort the owner set for one of them.
		"agent":   "claude-code/claude-opus-5-5@medium,claude-code/opus@medium",
		"reps":    "2",
		"timeout": "60m",
		"variant": "promax",
	},
	suiteMerged: {
		"scratch": "~/nyte-scratch/merged",
		"agent":   "claude-code/haiku@medium,claude-code/sonnet@medium,claude-code/opus@medium,codex-cli/gpt-6-luna@medium,codex-cli/gpt-6.3-astra@medium",
		"reps":    "1",
		"timeout": "60m",
		"variant": "merged",
	},
}

// promaxRun is the suites of other projects: the bench's trial on their tasks.
func promaxRun(ctx context.Context) error {
	given := map[string]bool{}
	flag.Visit(func(f *flag.Flag) { given[f.Name] = true })
	for name, value := range suiteDefaults[*suite] {
		if !given[name] {
			if err := flag.Set(name, value); err != nil {
				return err
			}
		}
	}
	if *summary != "" {
		records, err := readRecords(*summary)
		if err != nil {
			return err
		}
		summarizeSwe(os.Stdout, records)
		return nil
	}
	if *joins != "" {
		first, err := readRecords(*joins)
		if err != nil {
			return err
		}
		second, err := readRecords(*with)
		if err != nil {
			return err
		}
		if exists(*out) {
			return fmt.Errorf("%s is there already: name another file with -out", *out)
		}
		joined, err := pairUp(first, second, *variant)
		if err != nil {
			return err
		}
		for _, r := range joined {
			if err := appendRecord(*out, r); err != nil {
				return err
			}
		}
		return nil
	}
	if *exports != "" {
		records, err := readRecords(*exports)
		if err != nil {
			return err
		}
		return export(os.Stdout, records)
	}
	if *chart != "" {
		records, err := readRecords(*chart)
		if err != nil {
			return err
		}
		return draw(os.Stdout, records)
	}
	home, err := os.UserHomeDir()
	if err != nil {
		return err
	}
	b := bench{variant: *variant, limit: *deadline, week: *week, load: *loaded, scratch: strings.Replace(*scratch, "~", home, 1)}
	if b.scratch, err = filepath.Abs(b.scratch); err != nil {
		return err
	}
	if err := os.MkdirAll(b.privateDir(), 0o700); err != nil {
		return err
	}
	all, err := b.instances(ctx)
	if err != nil {
		return err
	}
	picked := all
	if *only != "" {
		names := strings.Split(*only, ",")
		picked = slices.DeleteFunc(slices.Clone(all), func(in instance) bool { return !slices.Contains(names, in.id) })
		if len(picked) != len(names) {
			return fmt.Errorf("-tasks names %d tasks and the suite has %d of them", len(names), len(picked))
		}
	}
	switch {
	case *admits:
		var failed error
		for _, in := range picked {
			failed = errors.Join(failed, b.admit(ctx, os.Stdout, *in.merged))
		}
		return failed
	case *list && *suite == suiteMerged:
		for _, in := range picked {
			fmt.Printf("%s  %s, %s of %s, merged %s\n\n%s\n\n", in.id, in.merged.Kind, in.merged.Language, in.Repo, in.merged.Merged, in.merged.marked())
		}
		return nil
	case *list:
		for _, in := range picked {
			fmt.Printf("%-46s %s  created %s  %2d files  %s\n", in.id, in.version, in.created(), len(filesOf(in.Patch)), in.differs)
		}
		return nil
	case *prepare:
		return b.prepare(ctx, picked)
	case *self:
		return b.proveAll(ctx, picked)
	}

	proven, err := b.readProofs()
	if err != nil {
		return err
	}
	for _, in := range picked {
		if !proven[in.id].OK {
			return fmt.Errorf("%s has no good selfcheck: run -selfcheck first", in.id)
		}
	}
	if *out == "" {
		*out = filepath.Join(b.privateDir(), "results.jsonl")
	}
	find := func(id string) instance {
		return picked[slices.IndexFunc(picked, func(in instance) bool { return in.id == id })]
	}
	if *again != "" {
		return b.regradeAll(ctx, *again, *out, proven, find)
	}
	if *nyte == "" {
		return errors.New("name your build of nyte with -nyte")
	}
	if b.nyte, err = filepath.Abs(*nyte); err != nil {
		return err
	}
	if b.build, err = buildOf(b.nyte); err != nil {
		return err
	}
	expected, err := expectations(*expects)
	if err != nil {
		return err
	}
	order, models := strings.Split(*arms, ","), strings.Split(*agents, ",")
	for _, arm := range order {
		if arm != armNone && arm != armEngine {
			return errors.New("-arms takes none, engine or both")
		}
	}
	for _, agent := range models {
		model, effort, _ := strings.Cut(agent, "@")
		if expected[model] == "" || effort == "" {
			return fmt.Errorf("%s needs a model in -expect that answers it, and how hard it thinks, as claude-code/opus@medium", agent)
		}
		for _, in := range picked {
			if in.merged == nil {
				continue
			}
			if err := in.merged.unseen(expected[model]); err != nil {
				return err
			}
		}
	}
	if *probes {
		var failed error
		for _, in := range picked {
			fmt.Println(in.id)
			if err := b.probe(ctx, in); err != nil {
				failed = errors.Join(failed, fmt.Errorf("%s: %w", in.id, err))
			}
		}
		// The caches stay warm for the trials that come next.
		return errors.Join(failed, removeAll(b.shellDir()))
	}
	if *rehearse {
		return b.dry(ctx, picked, proven, models, order, expected)
	}
	return b.promaxTrials(ctx, all, picked, proven, models, order, expected, find)
}

// instances loads the suite's tasks, and with -prepare fetches what they are
// made of first.
func (b bench) instances(ctx context.Context) ([]instance, error) {
	if *suite == suitePromax {
		data := filepath.Join(b.privateDir(), "data")
		if *prepare {
			if err := download(ctx, data); err != nil {
				return nil, err
			}
		}
		return loadInstances(data)
	}
	tasks, err := loadTasks(*draft)
	if err != nil {
		return nil, err
	}
	if len(tasks) == 0 {
		return nil, errors.New("the suite has no task: name one with -draft")
	}
	if *prepare {
		for _, t := range tasks {
			if err := b.pull(ctx, t); err != nil {
				return nil, err
			}
		}
	}
	return b.loadMerged(tasks)
}

// unused says that the engine arm's trials so far are enough to see that no
// agent calls the engine, and none did.
func unused(records []record, variant string, after int) error {
	ended, called := 0, 0
	for _, r := range records {
		if r.Variant != variant || r.Arm != armEngine || r.Error != "" {
			continue
		}
		ended++
		if r.engineCalls() > 0 {
			called++
		}
	}
	if after == 0 || ended < after || called > 0 {
		return nil
	}
	return fmt.Errorf("stopped: %d trials of the engine arm ended and none ran the engine, so the arms don't differ. -idle 0 goes on from here", ended)
}

// spentWith is overspent of this lane's records and those of the lanes beside it.
func spentWith(records []record, limit float64) error {
	all := slices.Clone(records)
	for _, path := range strings.FieldsFunc(*beside, func(r rune) bool { return r == ',' }) {
		if !exists(path) {
			continue
		}
		others, err := readRecords(path)
		if err != nil {
			return err
		}
		all = append(all, others...)
	}
	return overspent(all, limit)
}

// overspent says that the trials recorded, thrown out ones too, cost as much as
// the run may.
func overspent(records []record, limit float64) error {
	spent := 0.0
	for _, r := range records {
		if r.Swe != nil {
			spent += r.Swe.Computed
		}
	}
	if limit == 0 || spent < limit {
		return nil
	}
	return fmt.Errorf("stopped: the trials cost $%.2f by the computed list price, and the run ends at $%.0f", spent, limit)
}

// promaxTrials runs what the records lack of the plan. The plan is of the whole
// suite, and the tasks picked are taken from it, so which arm goes first is the
// same whether the tasks run together or one after the other.
func (b bench) promaxTrials(ctx context.Context, all, picked []instance, proven map[string]proof, models, order []string, expected map[string]string, find func(string) instance) error {
	records, err := readRecords(*out)
	if err != nil && !errors.Is(err, os.ErrNotExist) {
		return err
	}
	have, err := recorded(records, b.variant, b.build, "")
	if err != nil {
		return err
	}
	var named []task
	for _, in := range all {
		named = append(named, in.task())
	}
	slots := plan(named, models, order, *reps)
	first := map[slot]bool{}
	for i, s := range slots {
		first[s] = i%len(order) == 0
	}
	slots = slices.DeleteFunc(slots, func(s slot) bool {
		return !slices.ContainsFunc(picked, func(in instance) bool { return in.id == s.task })
	})
	whole := len(slots)
	if err := spentWith(records, *spend); err != nil {
		return err
	}
	if *firstOnly > 0 {
		slots = slots[:min(*firstOnly, len(slots))]
	}
	todo := slices.DeleteFunc(slots, func(s slot) bool { return have[s] })
	fmt.Printf("%s  %d trials to run now of a plan of %d, %d recorded before, with the build %s\n", time.Now().Format(time.DateTime), len(todo), whole, len(have), b.build)
	ran := b.each(ctx, todo, func(s slot) record {
		r := b.sweTrial(ctx, find(s.task), proven[s.task], s, expected)
		r.Swe.First = first[s]
		return r
	}, func(r record) error {
		fmt.Printf("%s  %s\n", time.Now().Format(time.TimeOnly), sweLine(r))
		if r.Failure == weekFull {
			// It never began, so there is nothing to keep.
			return nil
		}
		records = append(records, r)
		return errors.Join(appendRecord(*out, r), unused(records, b.variant, *idle), b.weekAfter(r), spentWith(records, *spend))
	})
	summarizeSwe(os.Stdout, records)
	return errors.Join(ran, removeAll(b.warmDir()), removeAll(b.cacheDir()))
}

func (b bench) regradeAll(ctx context.Context, from, to string, proven map[string]proof, find func(string) instance) error {
	old, err := readRecords(from)
	if err != nil {
		return err
	}
	if _, err := os.Stat(to); err == nil {
		return fmt.Errorf("%s is there already: name another file with -out", to)
	}
	var records []record
	for _, r := range old {
		before := r
		if r, err = b.regrade(ctx, find(r.Task), proven[r.Task], r); err != nil {
			return err
		}
		if r.Error == "" {
			fmt.Printf("%s  the same verdict: %t\n", sweLine(r), r.OK == before.OK && r.Swe.Grade.same(before.Swe.Grade))
		}
		records = append(records, r)
		if err := appendRecord(to, r); err != nil {
			return err
		}
	}
	summarizeSwe(os.Stdout, records)
	return removeAll(b.warmDir())
}
