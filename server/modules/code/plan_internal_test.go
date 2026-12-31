package code

import (
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"github.com/interfaces-lab/nyte/server/modules/language"
	"github.com/interfaces-lab/nyte/server/workspace"
)

func TestAPlanIsNamedByTheEditsItPlans(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	q := (&Code{}).ask(t.Context(), dir)
	long := strings.Repeat("line\n", 20)
	planned := func(edit func(files []language.Planned)) plan {
		files := []language.Planned{
			{File: filepath.Join(dir, "a.ts"), Before: "import b\n" + long, After: "import lib/b\n" + long, Spans: make([]workspace.Span, 1)},
			{File: filepath.Join(dir, "lib", "c.ts"), From: filepath.Join(dir, "c.ts")},
		}
		edit(files)
		return q.buildPlan(nil, files)
	}
	same := planned(func([]language.Planned) {})
	for _, tc := range []struct {
		name string
		edit func(files []language.Planned)
		want bool
	}{
		{"the same edits", func([]language.Planned) {}, true},
		{"a text after that differs", func(files []language.Planned) { files[0].After += "more\n" }, false},
		{"a text before that differs far from what the edit changes", func(files []language.Planned) {
			files[0].Before, files[0].After = files[0].Before+"more\n", files[0].After+"more\n"
		}, false},
		{"a file moved from elsewhere", func(files []language.Planned) { files[1].From = filepath.Join(dir, "d.ts") }, false},
	} {
		if got := planned(tc.edit).id; (got == same.id) != tc.want {
			t.Errorf("a plan with %s is named %s, and the first %s: want the same name %v", tc.name, got, same.id, tc.want)
		}
	}

	if slices.ContainsFunc(same.changes, func(change Change) bool { return change.Diff != "" }) {
		t.Errorf("a plan's rows are %+v before anything asks for a diff, want none with one", same.changes)
	}
	rows, _, err := carried(same, planParams{Plan: true}, Answer{State: Complete}, nil)
	if err != nil || len(rows) != 2 || rows[0].Diff != unified(rows[0], same.planned[0]) || rows[1].Diff != "diff --git a/c.ts b/lib/c.ts\nrename from c.ts\nrename to lib/c.ts\n" {
		t.Errorf("with plan the rows are %+v (%v), want each with its diff", rows, err)
	}
}
