//go:build codebench

package main

import (
	"cmp"
	"encoding/csv"
	"fmt"
	"io"
	"math"
	"math/rand/v2"
	"slices"
	"strconv"
	"strings"
)

// A point is one model at one effort in one arm: a point of a chart of score
// against cost, and with the other models of its arm a line of it.
type point struct {
	variant, arm, model, effort, build, skill, section string
}

// resamples is how often the tasks are drawn again for an interval.
const resamples = 10_000

// export writes a row for each point: how many trials and tasks, the score and
// the cost of a trial, each with the interval that 95 of 100 draws of the same
// number of tasks fall in, and what a chart may take in their place. A task
// counts once, by the mean of its trials. The records a summary leaves out are
// left out here.
func export(w io.Writer, records []record) error {
	points := map[point]map[string][]record{}
	for _, r := range records {
		if r.Swe == nil || r.Error != "" || r.leaked() || r.Arm == armNone && (r.engineCalls() > 0 || r.Listed || r.SkillRead) {
			continue
		}
		p := point{variant: r.Variant, arm: r.Arm, effort: r.Swe.Effort, build: r.Build, skill: r.Skill[:min(12, len(r.Skill))], section: r.Swe.Section[:min(12, len(r.Swe.Section))]}
		p.model, _, _ = strings.Cut(r.Agent[strings.LastIndex(r.Agent, "/")+1:], "@")
		if names := namesOf([]record{r}); len(names) == 1 {
			p.model = names[0]
		}
		if points[p] == nil {
			points[p] = map[string][]record{}
		}
		points[p][r.Task] = append(points[p][r.Task], r)
	}
	var order []point
	for p := range points {
		order = append(order, p)
	}
	mean := func(p point, of func(record) float64) []float64 {
		var tasks []float64
		for _, rows := range points[p] {
			sum := 0.0
			for _, r := range rows {
				sum += of(r)
			}
			tasks = append(tasks, sum/float64(len(rows)))
		}
		slices.Sort(tasks)
		return tasks
	}
	pass := func(r record) float64 {
		if r.OK {
			return 1
		}
		return 0
	}
	cost := func(r record) float64 { return r.Tokens.Cost }
	slices.SortFunc(order, func(a, b point) int {
		return cmp.Or(cmp.Compare(a.variant, b.variant), -cmp.Compare(a.arm, b.arm), cmp.Compare(average(mean(a, cost)), average(mean(b, cost))), cmp.Compare(a.model, b.model))
	})
	out := csv.NewWriter(w)
	if err := out.Write([]string{"variant", "arm", "model", "effort", "tasks", "trials", "score", "score_low", "score_high", "cost_usd", "cost_low", "cost_high", "tests_turned", "tokens", "seconds", "engine_trials", "engine_calls", "new_lint", "files_outside", "build", "skill", "section"}); err != nil {
		return err
	}
	number := func(v float64) string { return strconv.FormatFloat(v, 'f', 4, 64) }
	for _, p := range order {
		trials, used := 0, 0
		for _, rows := range points[p] {
			trials += len(rows)
			for _, r := range rows {
				if r.engineCalls() > 0 {
					used++
				}
			}
		}
		scores, costs := mean(p, pass), mean(p, cost)
		scoreLow, scoreHigh := interval(scores)
		costLow, costHigh := interval(costs)
		row := []string{
			p.variant, p.arm, p.model, p.effort, strconv.Itoa(len(points[p])), strconv.Itoa(trials),
			number(average(scores)), number(scoreLow), number(scoreHigh), number(average(costs)), number(costLow), number(costHigh),
			number(average(mean(p, func(r record) float64 {
				if r.Swe.Must == 0 {
					return float64(r.Swe.Passed) / math.Max(1, float64(r.Swe.Packages))
				}
				return float64(r.Swe.Turned) / float64(r.Swe.Must)
			}))),
			number(average(mean(p, func(r record) float64 { return float64(r.Tokens.all()) }))),
			number(average(mean(p, func(r record) float64 { return r.Seconds }))),
			strconv.Itoa(used),
			number(average(mean(p, func(r record) float64 { return float64(r.engineCalls()) }))),
			number(average(mean(p, func(r record) float64 {
				if r.Swe.Lint == nil {
					return 0
				}
				return float64(r.Swe.Lint.New)
			}))),
			number(average(mean(p, func(r record) float64 { return float64(len(r.Swe.Reach.Outside)) }))),
			p.build, p.skill, p.section,
		}
		if err := out.Write(row); err != nil {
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
