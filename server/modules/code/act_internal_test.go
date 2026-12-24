package code

import (
	"encoding/json/v2"
	"testing"

	"github.com/interfaces-lab/nyte/server/workspace"
)

func TestACommandsArgumentsTakeWhatTheCallerHasAndLeaveOutTheRest(t *testing.T) {
	t.Parallel()
	template := `[{"Location": "${location}", "NewParams": "${parameters}", "NewResults": "${results}", "ResolveEdits": true, "Notes": ["${note}", "kept"]}, "${absent}", "${word}"]`
	made, err := filled(template, map[string]any{
		"location":   map[string]any{"uri": "file:///a.go"},
		"parameters": []any{2, 0, "verbose bool"},
		"word":       "plain",
	})
	if err != nil {
		t.Fatal(err)
	}
	want := []string{`{"Location":{"uri":"file:///a.go"},"NewParams":[2,0,"verbose bool"],"Notes":["kept"],"ResolveEdits":true}`, `"plain"`}
	if len(made) != len(want) || string(made[0]) != want[0] || string(made[1]) != want[1] {
		t.Errorf("the arguments are %s, want %s", made, want)
	}
	if _, err := filled(`{"not": "a list"}`, nil); err == nil {
		t.Error("arguments that are not a list were taken")
	}
}

func TestTwoTextsAreOneEditForEachRunOfLinesThatDiffer(t *testing.T) {
	t.Parallel()
	for _, c := range []struct{ name, before, after string }{
		{"a line in the middle", "a\nb\nc\n", "a\nB\nc\n"},
		{"two runs", "a\nb\nc\nd\ne\n", "A\nb\nc\nD\nD2\ne\n"},
		{"lines at the end", "a\n", "a\nb\nc\n"},
		{"the last line, which no line break ends", "a\nb", "a\nc\nd"},
		{"a line break at the end", "a\nb", "a\nb\n"},
		{"lines removed from the end", "a\nb\nc", "a\n"},
		{"all of it", "a\nb\n", ""},
		{"a text for none", "", "a\nb\n"},
		{"nothing", "a\n", "a\n"},
		{"wide characters", "a\n𝒷𝒷\nc", "a\nc"},
	} {
		t.Run(c.name, func(t *testing.T) {
			t.Parallel()
			raw, err := json.Marshal(rewritten(c.before, c.after))
			if err != nil {
				t.Fatal(err)
			}
			var edits []struct {
				Range   workspace.Span `json:"range"`
				NewText string         `json:"newText"`
			}
			if err := json.Unmarshal(raw, &edits); err != nil {
				t.Fatal(err)
			}
			// Applied last first, as LSP applies edits that do not overlap.
			sequence := make([]workspace.Edit, len(edits))
			for i, edit := range edits {
				sequence[len(edits)-1-i] = workspace.Edit{Range: &edit.Range, Text: edit.NewText}
			}
			got, err := workspace.Spliced("text", c.before, sequence)
			if err != nil || got != c.after {
				t.Errorf("the edits %s turn %q into %q (%v), want %q", raw, c.before, got, err, c.after)
			}
			if (c.before == c.after) != (len(edits) == 0) {
				t.Errorf("the edits are %s", raw)
			}
		})
	}
}

func TestAReasonNamesTheFolderOwnFilesAsAnAnswerDoes(t *testing.T) {
	t.Parallel()
	q := &query{folder: "/work/repo", roots: []string{"/work/repo", "/private/work/repo"}}
	for said, want := range map[string]string{
		"gopls: loading packages: /work/repo/vetme/vet.go:23:2: declared and not used: x": "gopls: loading packages: vetme/vet.go:23:2: declared and not used: x",
		"no package metadata for file file:///work/repo/lib/a%20b.go":                     "no package metadata for file lib/a%20b.go",
		"exited 2: open '/private/work/repo/out/report.json': no such file":               "exited 2: open 'out/report.json': no such file",
		// A path that only has the folder's inside it is another file, and
		// one outside the folder stays as it is.
		"cannot read /backup/work/repo/a.go":  "cannot read /backup/work/repo/a.go",
		"cannot read /work/repository/a.go":   "cannot read /work/repository/a.go",
		"/work/repo/a.go and /work/repo/b.go": "a.go and b.go",
	} {
		if got := q.relativeIn(said); got != want {
			t.Errorf("%q is written %q, want %q", said, got, want)
		}
	}
}

func TestByteOffsetLandsOnRuneBoundaries(t *testing.T) {
	t.Parallel()
	for _, c := range []struct {
		line string
		col  int
		want int
	}{
		{"abc", 0, 0},
		{"abc", 2, 2},
		{"abc", 9, 3},
		{"界.F(", 2, 4},
		{"😀 f(x)", 3, 5},
	} {
		if got := byteOffset(c.line, c.col); got != c.want {
			t.Errorf("byteOffset(%q, %d) = %d, want %d", c.line, c.col, got, c.want)
		}
	}
}
