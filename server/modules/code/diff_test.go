package code

import (
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"

	"github.com/interfaces-lab/nyte/server/internal/lines"
	"github.com/interfaces-lab/nyte/server/modules/language"
)

func TestADiffAppliedByGitGivesTheTextItWasMadeFor(t *testing.T) {
	t.Parallel()
	numbered := func(n int, format string) string {
		var lines strings.Builder
		for i := range n {
			fmt.Fprintf(&lines, format+"\n", i)
		}
		return lines.String()
	}
	long := numbered(40, "line %d")
	for name, texts := range map[string][2]string{
		"one line in the middle":       {long, strings.Replace(long, "line 20\n", "line twenty\n", 1)},
		"two changes far apart":        {long, strings.Replace(strings.Replace(long, "line 3\n", "three\n", 1), "line 33\n", "", 1)},
		"two changes close together":   {long, strings.Replace(strings.Replace(long, "line 10\n", "ten\nand more\n", 1), "line 15\n", "fifteen\n", 1)},
		"lines added at the start":     {long, "first\nsecond\n" + long},
		"a last line without its end":  {"a\nb\nc\n", "a\nb\nc\nd"},
		"the end of the last line":     {"a\nb\nc", "a\nb\nc\n"},
		"a last line that changes":     {"a\nb\nc", "a\nb\nd"},
		"everything":                   {"a\nb\n", "c\nd\ne\n"},
		"more lines than are searched": {numbered(lines.Reach+50, "old %d"), numbered(lines.Reach+60, "new %d")},
		"a file that is made":          {"", "new\ntext\n"},
		"a file that is made empty":    {"", ""},
		"a file that is removed":       {"old\ntext\n", ""},
		"a file that is moved":         {"same\ntext\n", "same\ntext\n"},
		"a file that is moved, edited": {long, strings.Replace(long, "line 20\n", "line twenty\n", 1)},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			dir, err := filepath.EvalSymlinks(t.TempDir())
			if err != nil {
				t.Fatal(err)
			}
			file := filepath.Join(dir, "sub", "file.txt")
			made, gone := strings.Contains(name, "made"), strings.Contains(name, "removed")
			change, was := Change{Path: "sub/file.txt"}, file
			if strings.HasPrefix(name, "a file that is moved") {
				change.From, was = "old/file.txt", filepath.Join(dir, "old", "file.txt")
			}
			if err := os.MkdirAll(filepath.Dir(was), 0o755); err != nil {
				t.Fatal(err)
			}
			if !made {
				if err := os.WriteFile(was, []byte(texts[0]), 0o644); err != nil {
					t.Fatal(err)
				}
			}
			filePlan := language.Planned{Before: texts[0], After: texts[1], Made: made, Gone: gone}
			diff := unified(change, filePlan)
			if again := unified(change, filePlan); again != diff {
				t.Errorf("the same texts gave two diffs:\n%s\nand\n%s", diff, again)
			}
			apply := exec.CommandContext(t.Context(), "git", "apply", "-")
			apply.Dir, apply.Stdin = dir, strings.NewReader(diff)
			if out, err := apply.CombinedOutput(); err != nil {
				t.Fatalf("git apply refused the diff: %v\n%s\n%s", err, out, diff)
			}
			got, err := os.ReadFile(file)
			switch {
			case gone && !os.IsNotExist(err):
				t.Errorf("the file is still there (%v) after\n%s", err, diff)
			case !gone && (err != nil || string(got) != texts[1]):
				t.Errorf("git apply gave %q (%v), want %q, from\n%s", got, err, texts[1], diff)
			}
			if _, err := os.Stat(was); was != file && !os.IsNotExist(err) {
				t.Errorf("the file is still where it was moved from (%v) after\n%s", err, diff)
			}
		})
	}
	want := "diff --git a/x.go b/x.go\n--- a/x.go\n+++ b/x.go\n@@ -1,3 +1,3 @@\n a\n-b\n+B\n c\n"
	if got := unified(Change{Path: "x.go"}, language.Planned{Before: "a\nb\nc\n", After: "a\nB\nc\n"}); got != want {
		t.Errorf("the diff is\n%s\nwant\n%s", got, want)
	}
}
