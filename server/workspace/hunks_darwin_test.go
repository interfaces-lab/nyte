package workspace_test

import (
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"testing"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/internal/gittest"
	"github.com/interfaces-lab/nyte/server/internal/nytetest"
	"github.com/interfaces-lab/nyte/server/workspace"
)

// patchOf reads a file's patch between two states as git.patches answers it:
// its id and its hunks.
func patchOf(t *testing.T, server *nytetest.Client, folder, old, against, path string) (string, []string) {
	t.Helper()

	patches := server.Call("git.patches", params{"folder": folder, "old": old, "new": against, "paths": []string{path}}).Decode[[]workspace.Changed]("patches")
	if len(patches) != 1 {
		t.Fatalf("git.patches answered %+v for %s", patches, path)
	}

	var hunks []string

	for line := range strings.Lines(patches[0].Patch) {
		switch {
		case strings.HasPrefix(line, "@@ "):
			hunks = append(hunks, line)
		case len(hunks) > 0:
			hunks[len(hunks)-1] += line
		}
	}

	return patches[0].ID, hunks
}

// numbered is the lines 1 to n, each ended with end, with the lines in changed
// replaced.
func numbered(n int, end string, changed map[int]string) string {
	var text strings.Builder

	for i := 1; i <= n; i++ {
		line, ok := changed[i]
		if !ok {
			line = strconv.Itoa(i)
		}

		text.WriteString(line + end)
	}

	return text.String()
}

func staged(r *gittest.Repo, path string) string {
	return string(r.Git("show", ":"+path))
}

func TestOneOfTwoHunksIsStagedUnstagedAndCommittedAlone(t *testing.T) {
	t.Parallel()

	r := gittest.New(t)
	r.Write("a.txt", numbered(20, "\n", nil))
	r.Commit("first")
	both := numbered(20, "\n", map[int]string{2: "two", 19: "nineteen"})
	r.Write("a.txt", both)

	server := nytetest.New(t).Owner()
	stageFirst := func() {
		id, hunks := patchOf(t, server, r.Dir, "index", "worktree", "a.txt")
		server.Call("git.stage", params{"folder": r.Dir, "paths": []string{"a.txt"}, "hunk": params{"id": id, "text": hunks[0]}}).AssertOK()
	}

	stageFirst()

	first := numbered(20, "\n", map[int]string{2: "two"})
	if got := staged(r, "a.txt"); got != first {
		t.Fatalf("staging the first hunk staged\n%s\nwant\n%s", got, first)
	}

	id, hunks := patchOf(t, server, r.Dir, "HEAD", "index", "a.txt")
	server.Call("git.unstage", params{"folder": r.Dir, "paths": []string{"a.txt"}, "hunk": params{"id": id, "text": hunks[0]}}).AssertOK()

	if got := porcelain(r); got != " M a.txt\n" {
		t.Fatalf("unstaging the hunk left\n%s", got)
	}

	stageFirst()
	server.Call("git.commit", params{"folder": r.Dir, "message": "second"}).AssertOK()

	if got := string(r.Git("show", "HEAD:a.txt")); got != first {
		t.Errorf("the commit has\n%s\nwant only the staged hunk\n%s", got, first)
	}

	if text, err := os.ReadFile(filepath.Join(r.Dir, "a.txt")); err != nil || string(text) != both || porcelain(r) != " M a.txt\n" {
		t.Errorf("after the commit the file holds\n%s\nand git says\n%s\nwant the other hunk unstaged", text, porcelain(r))
	}
}

func TestAHunkOrSomeOfItsLinesAreStagedAsShown(t *testing.T) {
	t.Parallel()

	for _, c := range []struct {
		name                string
		committed, worktree string
		untracked, deleted  bool
		hunk                int
		lines               []int
		want                string
	}{
		{
			name:      "three lines of a ten-line hunk",
			committed: numbered(12, "\n", nil),
			worktree:  numbered(12, "\n", map[int]string{4: "four", 5: "five", 6: "six", 7: "seven", 8: "eight"}),
			lines:     []int{5, 6, 11},
			want:      "1\n2\n3\n4\nsix\n7\n8\n9\n10\n11\n12\n",
		},
		{name: "lines of a new file", worktree: "one\ntwo\nthree\n", untracked: true, lines: []int{1, 3}, want: "one\nthree\n"},
		{name: "a deleted file", committed: "one\ntwo\n", deleted: true},
		{
			name:      "a hunk of a file with CRLF line ends",
			committed: numbered(20, "\r\n", nil),
			worktree:  numbered(20, "\r\n", map[int]string{2: "two", 19: "nineteen"}),
			hunk:      1,
			want:      numbered(20, "\r\n", map[int]string{19: "nineteen"}),
		},
		{name: "the last hunk, with no newline at the end", committed: "a\nb", worktree: "a\nb\nc", want: "a\nb\nc"},
		{name: "lines of the last hunk, with no newline at the end", committed: "a\nb\nc", worktree: "a\nB\nc\nd", lines: []int{2, 5}, want: "a\nB\nc"},
	} {
		t.Run(c.name, func(t *testing.T) {
			t.Parallel()

			r := gittest.New(t)
			r.Write("keep.txt", "keep\n")

			if !c.untracked {
				r.Write("f.txt", c.committed)
			}

			r.Commit("first")

			if c.deleted {
				if err := os.Remove(filepath.Join(r.Dir, "f.txt")); err != nil {
					t.Fatal(err)
				}
			} else {
				r.Write("f.txt", c.worktree)
			}

			server := nytetest.New(t).Owner()
			id, hunks := patchOf(t, server, r.Dir, "index", "worktree", "f.txt")
			hunk := params{"id": id, "text": hunks[c.hunk]}

			if c.lines != nil {
				hunk["lines"] = c.lines
			}

			server.Call("git.stage", params{"folder": r.Dir, "paths": []string{"f.txt"}, "hunk": hunk}).AssertOK()

			if c.deleted {
				if got := porcelain(r); got != "D  f.txt\n" {
					t.Errorf("staging the deletion left\n%s", got)
				}

				return
			}

			if got := staged(r, "f.txt"); got != c.want {
				t.Errorf("git stages\n%q\nwant\n%q", got, c.want)
			}

			if text, err := os.ReadFile(filepath.Join(r.Dir, "f.txt")); err != nil || string(text) != c.worktree {
				t.Errorf("the file holds %q (%v), want it as it was", text, err)
			}
		})
	}
}

func TestAHunkOfAFileThatChangedSinceChangesNothing(t *testing.T) {
	t.Parallel()

	r := gittest.New(t)
	r.Write("a.txt", numbered(10, "\n", nil))
	r.Commit("first")
	r.Write("a.txt", numbered(10, "\n", map[int]string{2: "two"}))

	server := nytetest.New(t).Owner()

	for _, change := range []struct {
		name, method, text string
	}{
		{"the file was written", "git.stage", numbered(10, "\n", map[int]string{2: "two", 9: "nine"})},
		{"the file was written", "git.discard", numbered(10, "\n", map[int]string{2: "two", 8: "eight"})},
		{"the index changed", "git.stage", ""},
	} {
		id, hunks := patchOf(t, server, r.Dir, "index", "worktree", "a.txt")
		text, err := os.ReadFile(filepath.Join(r.Dir, "a.txt"))
		if err != nil {
			t.Fatal(err)
		}

		if change.text == "" {
			r.Git("add", "a.txt")
		} else {
			text = []byte(change.text)
			r.Write("a.txt", change.text)
		}

		before := porcelain(r) + staged(r, "a.txt")
		refused := server.Call(change.method, params{"folder": r.Dir, "paths": []string{"a.txt"}, "hunk": params{"id": id, "text": hunks[0]}}).AssertCode(api.CodeConflict).Err()

		if refused == nil || !strings.Contains(refused.Message, "changed since") {
			t.Errorf("%s after %s answered %v, want a conflict that says the file changed", change.method, change.name, refused)
		}

		if now, err := os.ReadFile(filepath.Join(r.Dir, "a.txt")); err != nil || porcelain(r)+staged(r, "a.txt") != before || string(now) != string(text) {
			t.Errorf("the refused %s after %s changed the file or the index", change.method, change.name)
		}
	}
}

func TestDiscardingAHunkKeepsTheRestAndTrashesANewFile(t *testing.T) {
	t.Parallel()

	r := gittest.New(t)
	r.Write("a.txt", numbered(20, "\n", nil))
	r.Commit("first")
	r.Write("a.txt", numbered(20, "\n", map[int]string{2: "two", 15: "fifteen", 16: "sixteen"}))
	loose := nytetest.NewID("loose")
	r.Write(loose, "loose\n")

	server := nytetest.New(t).Owner()
	discard := func(path string, hunk int, lines []int) {
		id, hunks := patchOf(t, server, r.Dir, "index", "worktree", path)
		in := params{"id": id, "text": hunks[hunk]}

		if lines != nil {
			in["lines"] = lines
		}

		server.Call("git.discard", params{"folder": r.Dir, "paths": []string{path}, "hunk": in}).AssertOK()
	}

	discard("a.txt", 0, nil)
	// The second hunk is -15 -16 +fifteen +sixteen between three lines on each side.
	discard("a.txt", 0, []int{4, 6})

	if text, err := os.ReadFile(filepath.Join(r.Dir, "a.txt")); err != nil || string(text) != numbered(20, "\n", map[int]string{16: "sixteen"}) {
		t.Errorf("after discarding a hunk and a line the file holds\n%s", text)
	}

	discard(loose, 0, nil)

	if kept, err := os.ReadFile(filepath.Join(os.Getenv("HOME"), "trash", loose)); err != nil || string(kept) != "loose\n" || porcelain(r) != " M a.txt\n" {
		t.Errorf("the discarded new file in the Trash holds %q (%v), and git says\n%s", kept, err, porcelain(r))
	}
}

func TestTakingALineBesideALastLineWithoutALineBreakIsRefused(t *testing.T) {
	t.Parallel()

	r := gittest.New(t)
	r.Write("f.txt", "a\nb\nc\n")
	r.Commit("first")
	r.Write("f.txt", "a\nb")
	server := nytetest.New(t).Owner()

	// The hunk is @@, " a", "-b", "-c", "+b" and the marker: discarding only
	// the removal of c would write "bc".
	id, hunks := patchOf(t, server, r.Dir, "index", "worktree", "f.txt")
	server.Call("git.discard", params{"folder": r.Dir, "paths": []string{"f.txt"}, "hunk": params{"id": id, "text": hunks[0], "lines": []int{3}}}).AssertCode(api.CodeBadRequest)
	if got, _ := os.ReadFile(filepath.Join(r.Dir, "f.txt")); string(got) != "a\nb" {
		t.Errorf("f.txt holds %q, want it as it was", got)
	}
}

func TestAHunkOfAFileThatIsNotUTF8IsRefused(t *testing.T) {
	t.Parallel()

	r := gittest.New(t)
	r.Write("f.txt", "a\ncaf\xe9\nc\n")
	r.Commit("first")
	r.Write("f.txt", "a\nc\n")
	server := nytetest.New(t).Owner()

	id, hunks := patchOf(t, server, r.Dir, "index", "worktree", "f.txt")
	server.Call("git.discard", params{"folder": r.Dir, "paths": []string{"f.txt"}, "hunk": params{"id": id, "text": hunks[0]}}).AssertCode(api.CodeBadRequest)
	if got, _ := os.ReadFile(filepath.Join(r.Dir, "f.txt")); string(got) != "a\nc\n" {
		t.Errorf("f.txt holds %q, want it as it was", got)
	}
}
