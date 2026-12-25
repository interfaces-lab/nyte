//go:build codebench

package main

import (
	"cmp"
	"errors"
	"fmt"
	"html"
	"io"
	"math"
	"slices"
	"strings"
)

// The chart's size, and the box its points are drawn in.
const (
	chartWide, chartHigh = 920.0, 560.0
	boxLeft, boxTop      = 70.0, 64.0
	boxRight, boxBottom  = 890.0, 480.0
)

// armInk is the colour of an arm's line, and armSaid its name in the legend.
var (
	armInk  = map[string]string{armNone: "#8a8f98", armCalled: "#0b6bcb", armOptional: "#b35900"}
	armSaid = map[string]string{armNone: "without the engine", armCalled: "skill called", armOptional: "engine optional"}
)

// draw writes the score against the list price of a trial as an SVG: a line for
// each arm through its models from the cheapest up, a label at each point, and
// a bar for the score's interval over the tasks. The price is on a logarithmic
// scale, since the models are far apart. It is the one kind of cost that every
// harness has, computed by the bench from the tokens.
func draw(w io.Writer, records []record) error {
	rows := rowsOf(records)
	rows = slices.DeleteFunc(rows, func(r row) bool { return r.cost <= 0 })
	if len(rows) == 0 {
		return errors.New("the records hold no trial with a price to draw")
	}
	low, high := math.Inf(1), 0.0
	trials, tasks := 0, 0
	for _, r := range rows {
		low, high = min(low, r.cost), max(high, r.cost)
		tasks = max(tasks, len(r.trials))
		for _, of := range r.trials {
			trials += len(of)
		}
	}
	low, high = low/1.6, high*1.6
	x := func(cost float64) float64 {
		return boxLeft + (boxRight-boxLeft)*(math.Log(cost)-math.Log(low))/(math.Log(high)-math.Log(low))
	}
	y := func(score float64) float64 { return boxBottom - (boxBottom-boxTop)*score }

	var out strings.Builder
	line := func(format string, args ...any) { fmt.Fprintf(&out, format+"\n", args...) }
	line(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 %.0f %.0f" font-family="-apple-system, system-ui, sans-serif" font-size="12" fill="#1f2328">`, chartWide, chartHigh)
	line(`<rect width="100%%" height="100%%" fill="#fff"/>`)
	line(`<text x="%.0f" y="28" font-size="15" font-weight="600">Tasks solved against cost, %d trials on %d tasks</text>`, boxLeft, trials, tasks)
	for score := 0.0; score <= 1; score += 0.25 {
		line(`<line x1="%.0f" x2="%.0f" y1="%.1f" y2="%.1f" stroke="#e4e7eb"/><text x="%.0f" y="%.1f" text-anchor="end">%.0f%%</text>`, boxLeft, boxRight, y(score), y(score), boxLeft-8, y(score)+4, 100*score)
	}
	for power := math.Floor(math.Log10(low)); power <= math.Ceil(math.Log10(high)); power++ {
		for _, step := range []float64{1, 2, 5} {
			if cost := step * math.Pow(10, power); cost >= low && cost <= high {
				line(`<line x1="%.1f" x2="%.1f" y1="%.0f" y2="%.0f" stroke="#1f2328"/><text x="%.1f" y="%.0f" text-anchor="middle">$%g</text>`, x(cost), x(cost), boxBottom, boxBottom+5, x(cost), boxBottom+20, cost)
			}
		}
	}
	line(`<line x1="%.0f" x2="%.0f" y1="%.0f" y2="%.0f" stroke="#1f2328"/>`, boxLeft, boxRight, boxBottom, boxBottom)
	line(`<text x="%.0f" y="%.0f" text-anchor="middle">List price of a trial, computed from its tokens, logarithmic</text>`, (boxLeft+boxRight)/2, boxBottom+42)
	line(`<text x="%.0f" y="%.0f" fill="#59636e">Bars are the middle 95%% of the score when the tasks are drawn again. A ring is the score with the second grade, made after results were seen.</text>`, boxLeft, boxBottom+64)

	// Two arms of a model often solve as many tasks at nearly one price, so the
	// bars and labels of one are drawn to the left and above, of the other to the
	// right and below.
	side := map[string]float64{armNone: -1, armCalled: 1, armOptional: 1}
	at := boxRight
	for _, arm := range []string{armOptional, armCalled, armNone} {
		of := slices.DeleteFunc(slices.Clone(rows), func(r row) bool { return r.arm != arm })
		if len(of) == 0 {
			continue
		}
		slices.SortFunc(of, func(a, b row) int { return cmp.Compare(a.cost, b.cost) })
		ink := armInk[arm]
		line(`<text x="%.0f" y="28" text-anchor="end" fill="%s" font-weight="600">%s</text>`, at, ink, armSaid[arm])
		at -= 150
		var path []string
		for _, r := range of {
			path = append(path, fmt.Sprintf("%.1f,%.1f", x(r.cost), y(r.score)))
		}
		line(`<polyline points="%s" fill="none" stroke="%s" stroke-width="2"/>`, strings.Join(path, " "), ink)
		for _, r := range of {
			px, py := x(r.cost), y(r.score)
			line(`<line x1="%.1f" x2="%.1f" y1="%.1f" y2="%.1f" stroke="%s" stroke-opacity="0.35" stroke-width="3"/>`, px+2*side[arm], px+2*side[arm], y(r.scoreLow), y(r.scoreHigh), ink)
			line(`<circle cx="%.1f" cy="%.1f" r="4.5" fill="%s"/>`, px, py, ink)
			// The second grade, where it differs, is a ring at the same price.
			if second := r.over(passedSecond); second != r.score {
				line(`<circle cx="%.1f" cy="%.1f" r="4.5" fill="#fff" stroke="%s" stroke-width="1.5"/>`, px, y(second), ink)
			}
			anchor := "start"
			if side[arm] < 0 {
				anchor = "end"
			}
			line(`<text x="%.1f" y="%.1f" text-anchor="%s" fill="%s">%s</text>`, px+9*side[arm], py-6+20*max(0, side[arm]), anchor, ink, html.EscapeString(r.model))
		}
	}
	line(`</svg>`)
	_, err := io.WriteString(w, out.String())
	return err
}
