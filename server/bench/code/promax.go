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
)

var (
	suite     = flag.String("suite", suiteNyte, "the tasks: nyte, the 27 written for this repository, or promax, 18 Go tasks of SWE-Bench ProMax, whose defaults of -scratch, -agent, -reps, -timeout and -out are its own")
	prepare   = flag.Bool("prepare", false, "promax: download the dataset, the base commits and the modules they need. Nothing after it reaches a network but the model's")
	rehearse  = flag.Bool("dry", false, "promax: run both arms of each task with a scripted model in the model's place, compare what each was told, and ask the engine in each repository")
	expects   = flag.String("expect", "claude-code/claude-opus-5-5=claude-opus-5-5,claude-code/opus=claude-opus-5-6", "promax: the model that must answer each agent. A run stops at the first answer by another, or at another effort than the agent's")
	firstOnly = flag.Int("trials", 0, "promax: stop once this many trials of the plan are recorded, for a look before the rest; 0 runs all")
)

// promaxDefaults are the suite's own defaults of the flags both suites have.
var promaxDefaults = map[string]string{
	"scratch": "~/nyte-scratch/promax",
	// medium is Claude Code's default for both. Unless told, it would take the
	// effort the owner set for one of them.
	"agent":   "claude-code/claude-opus-5-5@medium,claude-code/opus@medium",
	"reps":    "2",
	"timeout": "60m",
	"variant": "promax",
}

// promaxRun is the suite promax: the bench's trial on tasks of other projects.
func promaxRun(ctx context.Context) error {
	given := map[string]bool{}
	flag.Visit(func(f *flag.Flag) { given[f.Name] = true })
	for name, value := range promaxDefaults {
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
	home, err := os.UserHomeDir()
	if err != nil {
		return err
	}
	b := bench{variant: *variant, limit: *deadline, scratch: strings.Replace(*scratch, "~", home, 1)}
	if b.scratch, err = filepath.Abs(b.scratch); err != nil {
		return err
	}
	if err := os.MkdirAll(b.privateDir(), 0o700); err != nil {
		return err
	}
	data := filepath.Join(b.privateDir(), "data")
	if *prepare {
		if err := download(ctx, data); err != nil {
			return err
		}
	}
	all, err := loadInstances(data)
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
	}
	if *rehearse {
		return b.dry(ctx, picked, proven, models, expected)
	}
	return b.promaxTrials(ctx, picked, proven, models, order, expected, find)
}

// promaxTrials runs what the records lack of the plan.
func (b bench) promaxTrials(ctx context.Context, picked []instance, proven map[string]proof, models, order []string, expected map[string]string, find func(string) instance) error {
	records, err := readRecords(*out)
	if err != nil && !errors.Is(err, os.ErrNotExist) {
		return err
	}
	have, err := recorded(records, b.variant, b.build, "")
	if err != nil {
		return err
	}
	var named []task
	for _, in := range picked {
		named = append(named, in.task())
	}
	slots := plan(named, models, order, *reps)
	first := map[slot]bool{}
	for i, s := range slots {
		first[s] = i%len(order) == 0
	}
	whole := len(slots)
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
		records = append(records, r)
		fmt.Printf("%s  %s\n", time.Now().Format(time.TimeOnly), sweLine(r))
		return appendRecord(*out, r)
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
