//go:build codebench

package main

import (
	"errors"
	"fmt"
	"maps"
	"slices"
	"strconv"
)

// pairUp joins the none arm of one run with the engine arm of a later one under
// one name, so that a summary compares them. The none arm isn't told of the
// engine, so its trials hold for another text of the section and the skill, and
// for nothing else that differs. What else a record says of its conditions has
// to be the same in both, or no pair is made. That the two builds of nyte differ
// in that text alone is for git to say, and MERGED.md has the command.
func pairUp(first, second []record, variant string) ([]record, error) {
	kept := func(records []record, engine bool) []record {
		var of []record
		for _, r := range records {
			if (r.Arm != armNone) == engine && r.Error == "" && r.Swe != nil {
				r.Variant = variant
				of = append(of, r)
			}
		}
		return of
	}
	none, engine := kept(first, false), kept(second, true)
	var failed error
	for _, e := range engine {
		at := slices.IndexFunc(none, func(n record) bool { return n.Task == e.Task && n.Agent == e.Agent && n.Rep == e.Rep })
		if at < 0 {
			failed = errors.Join(failed, fmt.Errorf("%s %s rep %d: the none arm has no trial", e.Task, e.Agent, e.Rep+1))
			continue
		}
		n := none[at]
		for _, same := range []struct {
			what         string
			none, engine string
		}{
			{"harness version", n.Swe.Version, e.Swe.Version},
			{"models", fmt.Sprint(slices.Sorted(maps.Keys(n.Swe.Models))), fmt.Sprint(slices.Sorted(maps.Keys(e.Swe.Models)))},
			{"effort", n.Swe.Effort, e.Swe.Effort},
			{"base", n.Pin, e.Pin},
			{"declaration", n.Declared, e.Declared},
			{"tests that must turn", strconv.Itoa(n.Swe.Must), strconv.Itoa(e.Swe.Must)},
			{"grading", strconv.FormatBool(n.Swe.Gradings > 0), strconv.FormatBool(e.Swe.Gradings > 0)},
		} {
			if same.none != same.engine || same.none == "" && same.what != "declaration" {
				failed = errors.Join(failed, fmt.Errorf("%s %s rep %d: the %s is %q without the engine and %q with it", e.Task, e.Agent, e.Rep+1, same.what, same.none, same.engine))
			}
		}
	}
	if failed != nil {
		return nil, failed
	}
	return append(none, engine...), nil
}
