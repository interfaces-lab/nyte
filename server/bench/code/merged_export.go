//go:build codebench

package main

import (
	"cmp"
	"encoding/csv"
	"fmt"
	"io"
	"maps"
	"math"
	"math/rand/v2"
	"slices"
	"strconv"
	"strings"
)

// A point is one model at one effort in one arm: a point of a chart of score
// against cost, and with the other models of its arm a line of it.
type point struct {
	variant, arm, harness, model, effort, build, skill, section string
}

// resamples is how often the tasks are drawn again for an interval.
const resamples = 10_000

// A row is a point's numbers over its tasks, each task once by the mean of its
// trials, and low and high the interval that 95 of 100 draws of the same number
// of tasks fall in.
type row struct {
	point
	trials                     [][]record
	score, scoreLow, scoreHigh float64
	// Cost is the list price the bench computed, for every harness alike.
	cost, costLow, costHigh float64
}

// over is a measure's mean over the tasks, and not a number when a trial lacks it.
func (r row) over(of func(record) float64) float64 { return average(byTask(r.trials, of)) }

func byTask(trials [][]record, of func(record) float64) []float64 {
	var tasks []float64
	for _, rows := range trials {
		sum := 0.0
		for _, r := range rows {
			sum += of(r)
		}
		tasks = append(tasks, sum/float64(len(rows)))
	}
	slices.Sort(tasks)
	return tasks
}

func passed(r record) float64 {
	if r.OK {
		return 1
	}
	return 0
}

// passedSecond is passed by the task's second grade, where it has one.
func passedSecond(r record) float64 {
	if r.Swe.Second == nil {
		return passed(r)
	}
	if r.Swe.Second.OK {
		return 1
	}
	return 0
}

// rowsOf gives each point of the records, none before engine and then the
// cheapest first. The records a summary leaves out are left out here.
func rowsOf(records []record) []row {
	points := map[point]map[string][]record{}
	for _, r := range records {
		if r.Swe == nil || r.Error != "" || r.leaked() || r.Arm == armNone && (r.engineCalls() > 0 || r.Setting || r.SkillRead) {
			continue
		}
		p := point{variant: r.Variant, arm: r.Arm, harness: harnessOf(r.Agent), effort: r.Swe.Effort, build: r.Build, skill: r.Skill[:min(12, len(r.Skill))], section: r.Swe.Section[:min(12, len(r.Swe.Section))]}
		p.model, _, _ = strings.Cut(r.Agent[strings.LastIndex(r.Agent, "/")+1:], "@")
		if names := namesOf([]record{r}); len(names) == 1 {
			p.model = names[0]
		}
		if points[p] == nil {
			points[p] = map[string][]record{}
		}
		points[p][r.Task] = append(points[p][r.Task], r)
	}
	var all []row
	for p, tasks := range points {
		one := row{point: p}
		for _, name := range slices.Sorted(maps.Keys(tasks)) {
			one.trials = append(one.trials, tasks[name])
		}
		scores, costs := byTask(one.trials, passed), byTask(one.trials, func(r record) float64 { return r.Swe.Computed })
		one.score, one.cost = average(scores), average(costs)
		one.scoreLow, one.scoreHigh = interval(scores)
		one.costLow, one.costHigh = interval(costs)
		all = append(all, one)
	}
	slices.SortFunc(all, func(a, b row) int {
		return cmp.Or(cmp.Compare(a.variant, b.variant), byArm(a.arm, b.arm), cmp.Compare(a.cost, b.cost), cmp.Compare(a.model, b.model))
	})
	return all
}

// export writes a row for each point: how many trials and tasks, the score and
// the cost of a trial with their intervals, and what a chart may take in their
// place. The two kinds of cost have a column each, and a harness that reports
// none has none.
func export(w io.Writer, records []record) error {
	out := csv.NewWriter(w)
	if err := out.Write([]string{"variant", "arm", "harness", "model", "effort", "tasks", "trials", "score", "score_low", "score_high", "score_second", "list_price_usd", "list_price_low", "list_price_high", "reported_usd", "tests_turned", "tokens", "seconds", "engine_trials", "skill_opened", "engine_calls", "new_lint", "files_outside", "build", "skill", "section", "first_asked", "last_asked"}); err != nil {
		return err
	}
	number := func(v float64) string {
		if math.IsNaN(v) {
			return ""
		}
		return strconv.FormatFloat(v, 'f', 4, 64)
	}
	for _, p := range rowsOf(records) {
		trials, used, opened := 0, 0, 0
		first, last, _ := strings.Cut(daysOf(slices.Concat(p.trials...)), " to ")
		for _, rows := range p.trials {
			trials += len(rows)
			for _, r := range rows {
				if r.engineCalls() > 0 {
					used++
				}
				if r.SkillRead {
					opened++
				}
			}
		}
		line := []string{
			p.variant, p.arm, p.harness, p.model, p.effort, strconv.Itoa(len(p.trials)), strconv.Itoa(trials),
			number(p.score), number(p.scoreLow), number(p.scoreHigh), number(p.over(passedSecond)), number(p.cost), number(p.costLow), number(p.costHigh),
			number(p.over(func(r record) float64 { return given(r.Tokens.Cost) })),
			number(p.over(func(r record) float64 {
				if r.Swe.Must == 0 {
					return float64(r.Swe.Passed) / math.Max(1, float64(r.Swe.Packages))
				}
				return float64(r.Swe.Turned) / float64(r.Swe.Must)
			})),
			number(p.over(func(r record) float64 { return float64(r.Tokens.all()) })),
			number(p.over(func(r record) float64 { return r.Seconds })),
			strconv.Itoa(used), strconv.Itoa(opened),
			number(p.over(func(r record) float64 { return float64(r.engineCalls()) })),
			number(p.over(func(r record) float64 {
				if r.Swe.Lint == nil {
					return 0
				}
				return float64(r.Swe.Lint.New)
			})),
			number(p.over(func(r record) float64 { return float64(len(r.Swe.Reach.Outside)) })),
			p.build, p.skill, p.section, first, last,
		}
		if err := out.Write(line); err != nil {
			return err
		}
	}
	out.Flush()
	if err := out.Error(); err != nil {
		return fmt.Errorf("export: %w", err)
	}
	return nil
}

func average(values []float64) float64 {
	if len(values) == 0 {
		return math.NaN()
	}
	return mean(values)
}

// interval draws the tasks again, with the same draws every time it is asked,
// and gives the middle 95 of 100 means. It says how much the choice of tasks
// moves the number, and nothing of how a model varies on one task.
func interval(tasks []float64) (low, high float64) {
	draw := rand.New(rand.NewPCG(1, uint64(len(tasks)))) //nolint:gosec // The draws are to be the same each time.
	means := make([]float64, resamples)
	for i := range means {
		sum := 0.0
		for range tasks {
			sum += tasks[draw.IntN(len(tasks))]
		}
		means[i] = sum / float64(len(tasks))
	}
	slices.Sort(means)
	return means[resamples/40], means[resamples-1-resamples/40]
}
