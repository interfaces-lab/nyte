package workspace

import (
	"context"
	"encoding/json/jsontext"
	"encoding/json/v2"
	"errors"
	"fmt"
	"log/slog"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"
	"unicode/utf16"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/client"
	"github.com/interfaces-lab/nyte/server/connections"
	"github.com/interfaces-lab/nyte/server/gittest"
)

type diffsEnvelope struct {
	Files []FileDiff `json:"files"`
}

func serveDiffs(t *testing.T) (*client.Client, *Workspace) {
	t.Helper()

	dataDir, err := filepath.EvalSymlinks(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}

	sockets, err := os.MkdirTemp("/tmp", "nd-") //nolint:usetesting // t.TempDir is too long for a Unix socket path.
	if err != nil {
		t.Fatal(err)
	}

	t.Cleanup(func() { _ = os.RemoveAll(sockets) })

	w := New(Options{Dir: dataDir})
	methods := slices.Concat(w.Methods(), w.DiffMethods())
	log := slog.New(slog.NewTextHandler(t.Output(), &slog.HandlerOptions{Level: slog.LevelWarn}))
	socket := filepath.Join(sockets, "o")
	serving, stopServing := context.WithCancel(context.Background())
	served := make(chan error, 1)

	go func() {
		served <- connections.Serve(serving, api.NewRegistry(methods...), log, connections.Socket{Path: socket, Admit: connections.Owner})
	}()

	t.Cleanup(func() {
		stopServing()

		if stopErr := errors.Join(<-served, w.Close()); stopErr != nil {
			t.Errorf("server stopped with %v", stopErr)
		}
	})

	deadline := time.Now().Add(10 * time.Second)

	for {
		c, dialErr := client.Dial(t.Context(), socket)
		if dialErr == nil {
			t.Cleanup(func() { _ = c.Close() })

			return c, w
		}

		if time.Now().After(deadline) {
			t.Fatalf("server never listened on %s: %v", socket, dialErr)
		}

		time.Sleep(time.Millisecond)
	}
}

func callGitDiffs(t *testing.T, c *client.Client, input map[string]any) diffsEnvelope {
	t.Helper()

	var got diffsEnvelope
	if err := c.Call(t.Context(), "git.diffs", input, &got); err != nil {
		t.Fatalf("git.diffs %v: %v", input, err)
	}

	return got
}

func callGitDiffsRaw(t *testing.T, c *client.Client, input map[string]any) jsontext.Value {
	t.Helper()

	var raw jsontext.Value
	if err := c.Call(t.Context(), "git.diffs", input, &raw); err != nil {
		t.Fatalf("git.diffs %v: %v", input, err)
	}

	return raw
}

func findFileDiff(t *testing.T, files []FileDiff, path string) FileDiff {
	t.Helper()

	idx := slices.IndexFunc(files, func(f FileDiff) bool { return f.Path == path })
	if idx < 0 {
		t.Fatalf("path %q not found in %d files", path, len(files))
	}

	return files[idx]
}

func utf16Count(s string) int {
	return len(utf16.Encode([]rune(s)))
}

func makeNumberedGoFile() (oldText, newText string) {
	var oldLines, newLines []string

	oldLines = append(oldLines, "package sample\n", "\n", "func first() string {\n")
	for i := 4; i <= 20; i++ {
		oldLines = append(oldLines, fmt.Sprintf("\t// line %d\n", i))
	}

	oldLines = append(oldLines, "\treturn \"ok\"\n", "}\n")

	newLines = slices.Clone(oldLines)
	// Replace line 5 (0-based index 4) with two lines including emoji + accented UTF-8.
	newLines = slices.Replace(newLines, 4, 5, "\t// updated 👋 café\n", "\t// extra line\n")
	// Delete old line 17 (now at 0-based index 17 because +1 line earlier).
	newLines = slices.Delete(newLines, 17, 18)

	return strings.Join(oldLines, ""), strings.Join(newLines, "")
}

func TestGitDiffsMultiHunkAndEncoding(t *testing.T) {
	t.Parallel()

	c, _ := serveDiffs(t)
	repo := gittest.New(t)
	oldText, newText := makeNumberedGoFile()

	repo.Write("sample.go", oldText)
	repo.Commit("base")
	repo.Write("sample.go", newText)

	raw := callGitDiffsRaw(t, c, map[string]any{
		"folder": repo.Dir,
		"old":    "HEAD",
		"new":    "worktree",
	})

	var res diffsEnvelope
	if err := json.Unmarshal(raw, &res); err != nil {
		t.Fatalf("unmarshal response: %v", err)
	}

	if len(res.Files) != 1 {
		t.Fatalf("got %d files, want 1", len(res.Files))
	}

	file := res.Files[0]
	if file.Path != "sample.go" || file.Status != "modified" || file.Added != 2 || file.Removed != 2 {
		t.Fatalf("unexpected FileDiff metadata: %+v", file)
	}

	diff := file.Diff
	if diff == nil {
		t.Fatal("expected non-nil DiffMetadata")
	}

	if diff.Name != "sample.go" || diff.PrevName != "" || diff.Type != DiffChange || !diff.IsPartial {
		t.Fatalf("unexpected DiffMetadata header: %+v", diff)
	}

	if diff.CacheKey != file.ID || diff.PrevObjectID == "" || diff.NewObjectID == "" || diff.Mode != "100644" {
		t.Fatalf("unexpected object metadata: cacheKey=%q id=%q prev=%q new=%q mode=%q", diff.CacheKey, file.ID, diff.PrevObjectID, diff.NewObjectID, diff.Mode)
	}

	// Compare hunk headers against real git diff.
	gitOut := string(repo.Git("diff", "--no-color", "-U3", "--inter-hunk-context=0", "HEAD", "--", "sample.go"))

	var gitHunkLines []string
	for line := range strings.Lines(gitOut) {
		if strings.HasPrefix(line, "@@ ") {
			gitHunkLines = append(gitHunkLines, line)
		}
	}

	if len(diff.Hunks) != 2 || len(gitHunkLines) != 2 {
		t.Fatalf("got %d hunks (git=%d), want 2", len(diff.Hunks), len(gitHunkLines))
	}

	h0, h1 := diff.Hunks[0], diff.Hunks[1]

	if h0.HunkSpecs != gitHunkLines[0] || h1.HunkSpecs != gitHunkLines[1] {
		t.Fatalf("hunkSpecs mismatch:\ngot:  %q, %q\nwant: %q, %q", h0.HunkSpecs, h1.HunkSpecs, gitHunkLines[0], gitHunkLines[1])
	}

	if h0.HunkContext != "package sample" || h1.HunkContext != "func first() string {" {
		t.Fatalf("unexpected hunkContext: %q, %q", h0.HunkContext, h1.HunkContext)
	}

	// Hunk 0: @@ -2,7 +2,8 @@ func first() string {
	// Lines 2..8 old (7 lines: 3 ctx, 1 del, 3 ctx), lines 2..9 new (8 lines: 3 ctx, 2 add, 3 ctx).
	if h0.DeletionStart != 2 || h0.DeletionCount != 7 || h0.DeletionLines != 1 || h0.DeletionLineIndex != 0 {
		t.Fatalf("unexpected h0 deletion geometry: %+v", h0)
	}

	if h0.AdditionStart != 2 || h0.AdditionCount != 8 || h0.AdditionLines != 2 || h0.AdditionLineIndex != 0 {
		t.Fatalf("unexpected h0 addition geometry: %+v", h0)
	}

	if h0.CollapsedBefore != 1 || h0.SplitLineStart != 1 || h0.SplitLineCount != 8 || h0.UnifiedLineStart != 1 || h0.UnifiedLineCount != 9 {
		t.Fatalf("unexpected h0 layout: %+v", h0)
	}

	// Hunk 1: @@ -14,7 +15,6 @@ func first() string {
	// Collapsed between new line 9 (end=9) and new line 15 (startBoundary=14) => 5 lines.
	if h1.DeletionStart != 14 || h1.DeletionCount != 7 || h1.DeletionLines != 1 || h1.DeletionLineIndex != 7 {
		t.Fatalf("unexpected h1 deletion geometry: %+v", h1)
	}

	if h1.AdditionStart != 15 || h1.AdditionCount != 6 || h1.AdditionLines != 0 || h1.AdditionLineIndex != 8 {
		t.Fatalf("unexpected h1 addition geometry: %+v", h1)
	}

	if h1.CollapsedBefore != 5 || h1.SplitLineStart != 14 || h1.SplitLineCount != 7 || h1.UnifiedLineStart != 15 || h1.UnifiedLineCount != 7 {
		t.Fatalf("unexpected h1 layout: %+v", h1)
	}

	if diff.SplitLineCount != 21 || diff.UnifiedLineCount != 22 {
		t.Fatalf("unexpected file line counts: split=%d unified=%d", diff.SplitLineCount, diff.UnifiedLineCount)
	}

	// Verify hunk 1 content blocks: context(3), change(del=1, add=0), context(3).
	if len(h1.HunkContent) != 3 {
		t.Fatalf("got %d h1 content blocks, want 3: %+v", len(h1.HunkContent), h1.HunkContent)
	}

	c0, c1, c2 := h1.HunkContent[0], h1.HunkContent[1], h1.HunkContent[2]
	if c0.Type != HunkContentContext || c0.Lines == nil || *c0.Lines != 3 || c0.Deletions != nil || c0.Additions != nil {
		t.Fatalf("unexpected context block: %+v", c0)
	}

	if c1.Type != HunkContentChange || c1.Lines != nil || c1.Deletions == nil || *c1.Deletions != 1 || c1.Additions == nil || *c1.Additions != 0 {
		t.Fatalf("unexpected pure-deletion change block: %+v", c1)
	}

	if c2.Type != HunkContentContext || c2.Lines == nil || *c2.Lines != 3 {
		t.Fatalf("unexpected trailing context block: %+v", c2)
	}

	// Verify raw JSON serializes `"additions":0` for change block and omits `"lines"`.
	if !strings.Contains(string(raw), `"additions":0`) {
		t.Fatalf("expected raw JSON to serialize explicit additions:0, got:\n%s", raw)
	}

	// Verify UTF-16 character counts match JS string.length (👋 = 2 UTF-16 code units, é = 1).
	wantDelChars := utf16Count(strings.Join(diff.DeletionLines, ""))
	wantAddChars := utf16Count(strings.Join(diff.AdditionLines, ""))

	if diff.DeletionCharacterCount != wantDelChars || diff.AdditionCharacterCount != wantAddChars {
		t.Fatalf("UTF-16 char count mismatch: got del=%d add=%d, want del=%d add=%d",
			diff.DeletionCharacterCount, diff.AdditionCharacterCount, wantDelChars, wantAddChars)
	}

	// Confirm the emoji line is present and differs from byte length.
	joinedAdd := strings.Join(diff.AdditionLines, "")
	if !strings.Contains(joinedAdd, "👋 café") || len(joinedAdd) == diff.AdditionCharacterCount {
		t.Fatalf("expected multi-byte emoji UTF-16 count (%d) to differ from UTF-8 byte len (%d)", diff.AdditionCharacterCount, len(joinedAdd))
	}
}

func TestGitDiffsFileTypesAndPaths(t *testing.T) {
	t.Parallel()

	c, _ := serveDiffs(t)
	repo := gittest.New(t)

	repo.Write("delete-me.txt", "bye\n")
	repo.Write("pure-old.txt", "same 1\nsame 2\nsame 3\n")
	repo.Write("mod-old.txt", "a\nb\nc\nd\ne\n")
	repo.Commit("base")

	// Staged new file.
	repo.Write("staged-new.txt", "fresh\n")
	repo.Git("add", "staged-new.txt")

	staged := callGitDiffs(t, c, map[string]any{
		"folder": repo.Dir,
		"old":    "HEAD",
		"new":    "index",
	})
	stagedFile := findFileDiff(t, staged.Files, "staged-new.txt")
	if stagedFile.Diff == nil || stagedFile.Diff.Type != DiffNew || stagedFile.Diff.Name != "staged-new.txt" || stagedFile.Diff.PrevName != "" {
		t.Fatalf("unexpected staged new file diff: %+v", stagedFile)
	}

	// Delete, pure rename, modified rename, and untracked file with space + unicode.
	if err := os.Remove(filepath.Join(repo.Dir, "delete-me.txt")); err != nil {
		t.Fatal(err)
	}

	repo.Git("mv", "pure-old.txt", "pure-new.txt")
	repo.Git("mv", "mod-old.txt", "mod-new.txt")
	repo.Write("mod-new.txt", "a\nb\nc\nd\nchanged\n")
	repo.Write("untracked café.txt", "hello world\n")

	res := callGitDiffs(t, c, map[string]any{
		"folder": repo.Dir,
		"old":    "HEAD",
		"new":    "worktree",
	})

	deleted := findFileDiff(t, res.Files, "delete-me.txt")
	if deleted.Status != "deleted" || deleted.Diff == nil || deleted.Diff.Type != DiffDeleted || deleted.Diff.Name != "delete-me.txt" || deleted.Diff.PrevName != "" {
		t.Fatalf("unexpected deleted diff: %+v", deleted)
	}

	pureRename := findFileDiff(t, res.Files, "pure-new.txt")
	if pureRename.Status != "renamed" || pureRename.From != "pure-old.txt" || pureRename.Diff == nil {
		t.Fatalf("unexpected pure rename file: %+v", pureRename)
	}

	if pureRename.Diff.Type != DiffRenamePure || pureRename.Diff.Name != "pure-new.txt" || pureRename.Diff.PrevName != "pure-old.txt" || len(pureRename.Diff.Hunks) != 0 {
		t.Fatalf("unexpected pure rename diff: %+v", pureRename.Diff)
	}

	modRename := findFileDiff(t, res.Files, "mod-new.txt")
	if modRename.Status != "renamed" || modRename.From != "mod-old.txt" || modRename.Diff == nil {
		t.Fatalf("unexpected modified rename file: %+v", modRename)
	}

	if modRename.Diff.Type != DiffRenameChanged || modRename.Diff.Name != "mod-new.txt" || modRename.Diff.PrevName != "mod-old.txt" || len(modRename.Diff.Hunks) != 1 {
		t.Fatalf("unexpected modified rename diff: %+v", modRename.Diff)
	}

	untracked := findFileDiff(t, res.Files, "untracked café.txt")
	if !untracked.Untracked || untracked.Status != "added" || untracked.Diff == nil {
		t.Fatalf("unexpected untracked file: %+v", untracked)
	}

	if untracked.Diff.Type != DiffNew || untracked.Diff.Name != "untracked café.txt" || untracked.Diff.PrevName != "" {
		t.Fatalf("unexpected untracked diff: %+v", untracked.Diff)
	}

	if !slices.Equal(untracked.Diff.AdditionLines, []string{"hello world\n"}) || len(untracked.Diff.DeletionLines) != 0 {
		t.Fatalf("unexpected untracked lines: add=%q del=%q", untracked.Diff.AdditionLines, untracked.Diff.DeletionLines)
	}

	// Filtering by old path ("From") matches the renamed file.
	filtered := callGitDiffs(t, c, map[string]any{
		"folder": repo.Dir,
		"old":    "HEAD",
		"new":    "worktree",
		"paths":  []string{"pure-old.txt"},
	})
	if len(filtered.Files) != 1 || filtered.Files[0].Path != "pure-new.txt" {
		t.Fatalf("paths filter by From failed: %+v", filtered.Files)
	}
}

func TestGitDiffsNoEOFNewline(t *testing.T) {
	t.Parallel()

	c, _ := serveDiffs(t)
	repo := gittest.New(t)

	repo.Write("old-only.txt", "alpha")
	repo.Write("new-only.txt", "beta\n")
	repo.Write("both-change.txt", "before")
	repo.Write("both-ctx.txt", "first\ntail")
	repo.Commit("base")

	repo.Write("old-only.txt", "alpha\n")
	repo.Write("new-only.txt", "beta")
	repo.Write("both-change.txt", "after")
	repo.Write("both-ctx.txt", "FIRST\ntail")

	res := callGitDiffs(t, c, map[string]any{
		"folder": repo.Dir,
		"old":    "HEAD",
		"new":    "worktree",
	})

	cases := []struct {
		path     string
		wantDel  bool
		wantAdd  bool
		delLines []string
		addLines []string
	}{
		{
			path:     "old-only.txt",
			wantDel:  true,
			wantAdd:  false,
			delLines: []string{"alpha"},
			addLines: []string{"alpha\n"},
		},
		{
			path:     "new-only.txt",
			wantDel:  false,
			wantAdd:  true,
			delLines: []string{"beta\n"},
			addLines: []string{"beta"},
		},
		{
			path:     "both-change.txt",
			wantDel:  true,
			wantAdd:  true,
			delLines: []string{"before"},
			addLines: []string{"after"},
		},
		{
			path:     "both-ctx.txt",
			wantDel:  true,
			wantAdd:  true,
			delLines: []string{"first\n", "tail"},
			addLines: []string{"FIRST\n", "tail"},
		},
	}

	for _, tc := range cases {
		file := findFileDiff(t, res.Files, tc.path)
		if file.Diff == nil || len(file.Diff.Hunks) != 1 {
			t.Fatalf("%s: expected 1 hunk, got %+v", tc.path, file.Diff)
		}

		h := file.Diff.Hunks[0]
		if h.NoEOFCRDeletions != tc.wantDel || h.NoEOFCRAdditions != tc.wantAdd {
			t.Fatalf("%s: got noEOFCR del=%v add=%v, want del=%v add=%v",
				tc.path, h.NoEOFCRDeletions, h.NoEOFCRAdditions, tc.wantDel, tc.wantAdd)
		}

		if !slices.Equal(file.Diff.DeletionLines, tc.delLines) || !slices.Equal(file.Diff.AdditionLines, tc.addLines) {
			t.Fatalf("%s: lines mismatch: got del=%q add=%q, want del=%q add=%q",
				tc.path, file.Diff.DeletionLines, file.Diff.AdditionLines, tc.delLines, tc.addLines)
		}

		wantDelChars := utf16Count(strings.Join(tc.delLines, ""))
		wantAddChars := utf16Count(strings.Join(tc.addLines, ""))

		if file.Diff.DeletionCharacterCount != wantDelChars || file.Diff.AdditionCharacterCount != wantAddChars {
			t.Fatalf("%s: char counts mismatch: got del=%d add=%d, want del=%d add=%d",
				tc.path, file.Diff.DeletionCharacterCount, file.Diff.AdditionCharacterCount, wantDelChars, wantAddChars)
		}
	}
}

func TestGitDiffsSnapshots(t *testing.T) {
	t.Parallel()

	c, w := serveDiffs(t)
	repo := gittest.New(t)

	repo.Write("keep.txt", "one\ntwo\nthree\n")
	repo.Commit("base")

	before := w.Snapshot(t.Context(), repo.Dir)
	if before == "" {
		t.Fatal("before snapshot returned empty tree hash")
	}

	repo.Write("keep.txt", "one\nTWO\nthree\n")
	repo.Write("added.txt", "brand new\n")

	after := w.Snapshot(t.Context(), repo.Dir)
	if after == "" {
		t.Fatal("after snapshot returned empty tree hash")
	}

	res := callGitDiffs(t, c, map[string]any{
		"folder": repo.Dir,
		"old":    before,
		"new":    after,
	})

	if len(res.Files) != 2 {
		t.Fatalf("got %d files, want 2: %+v", len(res.Files), res.Files)
	}

	added := findFileDiff(t, res.Files, "added.txt")
	if added.Diff == nil || added.Diff.Type != DiffNew || !slices.Equal(added.Diff.AdditionLines, []string{"brand new\n"}) {
		t.Fatalf("unexpected snapshot added diff: %+v", added)
	}

	kept := findFileDiff(t, res.Files, "keep.txt")
	if kept.Diff == nil || kept.Diff.Type != DiffChange || len(kept.Diff.Hunks) != 1 {
		t.Fatalf("unexpected snapshot modified diff: %+v", kept)
	}

	if !slices.Equal(kept.Diff.DeletionLines, []string{"one\n", "two\n", "three\n"}) || !slices.Equal(kept.Diff.AdditionLines, []string{"one\n", "TWO\n", "three\n"}) {
		t.Fatalf("unexpected snapshot lines: del=%q add=%q", kept.Diff.DeletionLines, kept.Diff.AdditionLines)
	}
}

func TestGitDiffsFullMode(t *testing.T) {
	t.Parallel()

	c, _ := serveDiffs(t)
	repo := gittest.New(t)
	oldText, newText := makeNumberedGoFile()

	repo.Write("sample.go", oldText)
	repo.Write("pure-old.txt", "x\ny\n")
	repo.Commit("base")

	repo.Write("sample.go", newText)
	repo.Git("mv", "pure-old.txt", "pure-new.txt")

	res := callGitDiffs(t, c, map[string]any{
		"folder": repo.Dir,
		"old":    "HEAD",
		"new":    "worktree",
		"mode":   "full",
	})

	sample := findFileDiff(t, res.Files, "sample.go")
	if sample.Diff == nil {
		t.Fatal("expected non-nil full diff for sample.go")
	}

	diff := sample.Diff
	if diff.IsPartial {
		t.Fatal("expected isPartial=false in full mode")
	}

	if diff.CacheKey != sample.ID+":full" {
		t.Fatalf("got cacheKey %q, want %q", diff.CacheKey, sample.ID+":full")
	}

	wantDelLines := slices.Collect(strings.Lines(oldText))
	wantAddLines := slices.Collect(strings.Lines(newText))

	if !slices.Equal(diff.DeletionLines, wantDelLines) || !slices.Equal(diff.AdditionLines, wantAddLines) {
		t.Fatalf("full file lines mismatch: got del=%d add=%d, want del=%d add=%d",
			len(diff.DeletionLines), len(diff.AdditionLines), len(wantDelLines), len(wantAddLines))
	}

	if diff.DeletionCharacterCount != utf16Count(oldText) || diff.AdditionCharacterCount != utf16Count(newText) {
		t.Fatalf("full char counts mismatch: got del=%d add=%d, want del=%d add=%d",
			diff.DeletionCharacterCount, diff.AdditionCharacterCount, utf16Count(oldText), utf16Count(newText))
	}

	// Hunk 0 starts at old line 2, new line 2 => 0-based indices 1, 1.
	// Hunk 1 starts at old line 14, new line 15 => 0-based indices 13, 14.
	if len(diff.Hunks) != 2 {
		t.Fatalf("got %d hunks, want 2", len(diff.Hunks))
	}

	if diff.Hunks[0].DeletionLineIndex != 1 || diff.Hunks[0].AdditionLineIndex != 1 {
		t.Fatalf("unexpected full h0 line indices: %+v", diff.Hunks[0])
	}

	if diff.Hunks[1].DeletionLineIndex != 13 || diff.Hunks[1].AdditionLineIndex != 14 {
		t.Fatalf("unexpected full h1 line indices: %+v", diff.Hunks[1])
	}

	// Partial mode ended at new line 20 (split=21, unified=22).
	// Full newText has 22 lines => collapsedAfter = 22 - 20 = 2.
	if diff.SplitLineCount != 23 || diff.UnifiedLineCount != 24 {
		t.Fatalf("full line counts with collapsedAfter mismatch: got split=%d unified=%d, want 23, 24",
			diff.SplitLineCount, diff.UnifiedLineCount)
	}

	// Pure rename in full mode holds full file lines and zero hunks.
	pure := findFileDiff(t, res.Files, "pure-new.txt")
	if pure.Diff == nil || pure.Diff.IsPartial || pure.Diff.Type != DiffRenamePure || len(pure.Diff.Hunks) != 0 {
		t.Fatalf("unexpected pure rename in full mode: %+v", pure.Diff)
	}

	if !slices.Equal(pure.Diff.AdditionLines, []string{"x\n", "y\n"}) || !slices.Equal(pure.Diff.DeletionLines, []string{"x\n", "y\n"}) {
		t.Fatalf("unexpected pure rename lines: add=%q del=%q", pure.Diff.AdditionLines, pure.Diff.DeletionLines)
	}
}

func TestGitDiffsBinaryAndConflicted(t *testing.T) {
	t.Parallel()

	c, _ := serveDiffs(t)
	repo := gittest.New(t)

	repo.Write("conflict.txt", "base\n")
	repo.Write("image.bin", "\x00\x01\x02\x03")
	repo.Commit("base")

	repo.Git("checkout", "-q", "-b", "side")
	repo.Write("conflict.txt", "theirs\n")
	repo.Commit("side")

	repo.Git("checkout", "-q", "main")
	repo.Write("conflict.txt", "ours\n")
	repo.Commit("ours")

	// Trigger a real merge conflict.
	if _, err := repo.Try("merge", "side"); err == nil {
		t.Fatal("expected merge conflict")
	}

	// Modify tracked binary and add untracked binary.
	repo.Write("image.bin", "\x00\x04\x05\x06")
	repo.Write("new.bin", "\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR")

	for _, mode := range []string{"", "full"} {
		input := map[string]any{
			"folder": repo.Dir,
			"old":    "HEAD",
			"new":    "worktree",
		}
		if mode != "" {
			input["mode"] = mode
		}

		res := callGitDiffs(t, c, input)

		trackedBin := findFileDiff(t, res.Files, "image.bin")
		if !trackedBin.Binary || trackedBin.Diff != nil {
			t.Fatalf("mode=%q tracked binary: got binary=%v diff=%+v", mode, trackedBin.Binary, trackedBin.Diff)
		}

		untrackedBin := findFileDiff(t, res.Files, "new.bin")
		if !untrackedBin.Binary || !untrackedBin.Untracked || untrackedBin.Diff != nil {
			t.Fatalf("mode=%q untracked binary: got binary=%v untracked=%v diff=%+v", mode, untrackedBin.Binary, untrackedBin.Untracked, untrackedBin.Diff)
		}

		conflicted := findFileDiff(t, res.Files, "conflict.txt")
		if conflicted.Status != "conflicted" || conflicted.Diff != nil {
			t.Fatalf("mode=%q conflicted: got status=%q diff=%+v", mode, conflicted.Status, conflicted.Diff)
		}
	}
}

func TestGitDiffsEmptyAndSchemaValidation(t *testing.T) {
	t.Parallel()

	c, _ := serveDiffs(t)
	repo := gittest.New(t)
	repo.Write("clean.txt", "unchanged\n")
	repo.Commit("base")

	raw := callGitDiffsRaw(t, c, map[string]any{
		"folder": repo.Dir,
		"old":    "HEAD",
		"new":    "worktree",
	})

	if string(raw) != `{"files":[]}` {
		t.Fatalf("expected non-nil empty files array, got %s", raw)
	}

	err := c.Call(t.Context(), "git.diffs", map[string]any{
		"folder": repo.Dir,
		"old":    "HEAD",
		"new":    "worktree",
		"mode":   "invalid",
	}, nil)

	refusal, ok := errors.AsType[*api.Error](err)
	if !ok || refusal.Code != api.CodeBadRequest {
		t.Fatalf("expected bad_request for invalid mode, got %v", err)
	}
}

func findAllFileDiffs(files []FileDiff, path string) []FileDiff {
	var out []FileDiff
	for _, f := range files {
		if f.Path == path {
			out = append(out, f)
		}
	}

	return out
}

func gitHunkSpecs(repo *gittest.Repo, args ...string) []string {
	out := string(repo.Git(args...))

	var specs []string
	for line := range strings.Lines(out) {
		if strings.HasPrefix(line, "@@ ") {
			specs = append(specs, line)
		}
	}

	return specs
}

func TestGitDiffsTypeChanged(t *testing.T) {
	t.Parallel()

	c, _ := serveDiffs(t)
	repo := gittest.New(t)

	repo.Write("target.txt", "target\n")
	repo.Write("file-to-link", "alpha\nbeta\ngamma\n")
	if err := os.Symlink("old-target.txt", filepath.Join(repo.Dir, "link-to-file")); err != nil {
		t.Fatal(err)
	}

	repo.Commit("base")

	if err := os.Remove(filepath.Join(repo.Dir, "file-to-link")); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink("target.txt", filepath.Join(repo.Dir, "file-to-link")); err != nil {
		t.Fatal(err)
	}

	if err := os.Remove(filepath.Join(repo.Dir, "link-to-file")); err != nil {
		t.Fatal(err)
	}
	repo.Write("link-to-file", "first\nsecond\n")

	wantFileToLinkHunks := gitHunkSpecs(repo, "diff", "--no-color", "-U3", "--inter-hunk-context=0", "HEAD", "--", "file-to-link")
	wantLinkToFileHunks := gitHunkSpecs(repo, "diff", "--no-color", "-U3", "--inter-hunk-context=0", "HEAD", "--", "link-to-file")
	if len(wantFileToLinkHunks) != 2 || len(wantLinkToFileHunks) != 2 {
		t.Fatalf("expected 2 git diff hunks per type_changed file, got %d and %d", len(wantFileToLinkHunks), len(wantLinkToFileHunks))
	}

	for _, mode := range []string{"patch", "full"} {
		res := callGitDiffs(t, c, map[string]any{
			"folder": repo.Dir,
			"old":    "HEAD",
			"new":    "worktree",
			"mode":   mode,
		})

		f2l := findAllFileDiffs(res.Files, "file-to-link")
		if len(f2l) != 2 {
			t.Fatalf("mode=%s file-to-link: got %d entries, want 2: %+v", mode, len(f2l), f2l)
		}

		if f2l[0].ID == f2l[1].ID || !strings.HasSuffix(f2l[0].ID, ":0") || !strings.HasSuffix(f2l[1].ID, ":1") {
			t.Fatalf("mode=%s file-to-link: expected distinct :0/:1 IDs, got %q and %q", mode, f2l[0].ID, f2l[1].ID)
		}

		if f2l[0].Status != "type_changed" || f2l[0].Added != 0 || f2l[0].Removed != 3 || f2l[0].Diff == nil {
			t.Fatalf("mode=%s file-to-link[0]: unexpected entry %+v", mode, f2l[0])
		}

		d0 := f2l[0].Diff
		if d0.Type != DiffDeleted || d0.Mode != "100644" || d0.Name != "file-to-link" || d0.PrevName != "" || d0.CacheKey != f2l[0].ID {
			t.Fatalf("mode=%s file-to-link[0] meta: %+v", mode, d0)
		}

		if len(d0.Hunks) != 1 || d0.Hunks[0].HunkSpecs != wantFileToLinkHunks[0] {
			t.Fatalf("mode=%s file-to-link[0] hunks: got %+v, want spec %q", mode, d0.Hunks, wantFileToLinkHunks[0])
		}

		if !slices.Equal(d0.DeletionLines, []string{"alpha\n", "beta\n", "gamma\n"}) || len(d0.AdditionLines) != 0 {
			t.Fatalf("mode=%s file-to-link[0] lines: del=%q add=%q", mode, d0.DeletionLines, d0.AdditionLines)
		}

		if f2l[1].Status != "type_changed" || f2l[1].Added != 1 || f2l[1].Removed != 0 || f2l[1].Diff == nil {
			t.Fatalf("mode=%s file-to-link[1]: unexpected entry %+v", mode, f2l[1])
		}

		d1 := f2l[1].Diff
		if d1.Type != DiffNew || d1.Mode != "120000" || d1.Name != "file-to-link" || d1.PrevName != "" || d1.CacheKey != f2l[1].ID {
			t.Fatalf("mode=%s file-to-link[1] meta: %+v", mode, d1)
		}

		if len(d1.Hunks) != 1 || d1.Hunks[0].HunkSpecs != wantFileToLinkHunks[1] || !d1.Hunks[0].NoEOFCRAdditions {
			t.Fatalf("mode=%s file-to-link[1] hunks: got %+v, want spec %q", mode, d1.Hunks, wantFileToLinkHunks[1])
		}

		if len(d1.DeletionLines) != 0 || !slices.Equal(d1.AdditionLines, []string{"target.txt"}) {
			t.Fatalf("mode=%s file-to-link[1] lines: del=%q add=%q", mode, d1.DeletionLines, d1.AdditionLines)
		}

		l2f := findAllFileDiffs(res.Files, "link-to-file")
		if len(l2f) != 2 {
			t.Fatalf("mode=%s link-to-file: got %d entries, want 2: %+v", mode, len(l2f), l2f)
		}

		if l2f[0].ID == l2f[1].ID || !strings.HasSuffix(l2f[0].ID, ":0") || !strings.HasSuffix(l2f[1].ID, ":1") {
			t.Fatalf("mode=%s link-to-file: expected distinct :0/:1 IDs, got %q and %q", mode, l2f[0].ID, l2f[1].ID)
		}

		if l2f[0].Status != "type_changed" || l2f[0].Added != 0 || l2f[0].Removed != 1 || l2f[0].Diff == nil {
			t.Fatalf("mode=%s link-to-file[0]: unexpected entry %+v", mode, l2f[0])
		}

		ld0 := l2f[0].Diff
		if ld0.Type != DiffDeleted || ld0.Mode != "120000" || ld0.CacheKey != l2f[0].ID || len(ld0.Hunks) != 1 || ld0.Hunks[0].HunkSpecs != wantLinkToFileHunks[0] || !ld0.Hunks[0].NoEOFCRDeletions {
			t.Fatalf("mode=%s link-to-file[0] meta: %+v", mode, ld0)
		}

		if !slices.Equal(ld0.DeletionLines, []string{"old-target.txt"}) || len(ld0.AdditionLines) != 0 {
			t.Fatalf("mode=%s link-to-file[0] lines: del=%q add=%q", mode, ld0.DeletionLines, ld0.AdditionLines)
		}

		if l2f[1].Status != "type_changed" || l2f[1].Added != 2 || l2f[1].Removed != 0 || l2f[1].Diff == nil {
			t.Fatalf("mode=%s link-to-file[1]: unexpected entry %+v", mode, l2f[1])
		}

		ld1 := l2f[1].Diff
		if ld1.Type != DiffNew || ld1.Mode != "100644" || ld1.CacheKey != l2f[1].ID || len(ld1.Hunks) != 1 || ld1.Hunks[0].HunkSpecs != wantLinkToFileHunks[1] {
			t.Fatalf("mode=%s link-to-file[1] meta: %+v", mode, ld1)
		}

		if len(ld1.DeletionLines) != 0 || !slices.Equal(ld1.AdditionLines, []string{"first\n", "second\n"}) {
			t.Fatalf("mode=%s link-to-file[1] lines: del=%q add=%q", mode, ld1.DeletionLines, ld1.AdditionLines)
		}
	}
}

func TestGitDiffsSimilarityRealignment(t *testing.T) {
	t.Parallel()

	c, _ := serveDiffs(t)
	repo := gittest.New(t)

	repo.Write("add-longer.go", strings.Join([]string{
		"package align",
		"",
		"func compute(value int) int {",
		"\tresult := value * 2",
		"\treturn result + 1 // café",
		"}",
		"",
	}, "\n"))
	repo.Write("del-longer.go", strings.Join([]string{
		"package align",
		"",
		"func compute(value int) int {",
		"\t// removed preamble line one",
		"\t// removed preamble line two",
		"\tresult := value * 2",
		"\treturn result + 1 // café",
		"}",
		"",
	}, "\n"))
	repo.Write("astral.txt", "keep\n👋a\nend\n")
	repo.Commit("base")

	repo.Write("add-longer.go", strings.Join([]string{
		"package align",
		"",
		"func compute(value int) int {",
		"\t// inserted preamble line one",
		"\t// inserted preamble line two",
		"\tresult := value * 3",
		"\treturn result + 2 // café",
		"}",
		"",
	}, "\n"))
	repo.Write("del-longer.go", strings.Join([]string{
		"package align",
		"",
		"func compute(value int) int {",
		"\tresult := value * 3",
		"\treturn result + 2 // café",
		"}",
		"",
	}, "\n"))
	repo.Write("astral.txt", "keep\nxxxx\n👋b\nend\n")

	res := callGitDiffs(t, c, map[string]any{
		"folder": repo.Dir,
		"old":    "HEAD",
		"new":    "worktree",
	})

	addLonger := findFileDiff(t, res.Files, "add-longer.go")
	if addLonger.Diff == nil || len(addLonger.Diff.Hunks) != 1 {
		t.Fatalf("unexpected add-longer diff: %+v", addLonger.Diff)
	}

	var addChanges []HunkContent
	for _, block := range addLonger.Diff.Hunks[0].HunkContent {
		if block.Type == HunkContentChange {
			addChanges = append(addChanges, block)
		}
	}

	if len(addChanges) != 2 {
		t.Fatalf("add-longer: expected 2 realigned change blocks, got %d: %+v", len(addChanges), addChanges)
	}

	if *addChanges[0].Deletions != 0 || *addChanges[0].Additions != 2 || *addChanges[1].Deletions != 2 || *addChanges[1].Additions != 2 {
		t.Fatalf("add-longer: unexpected realigned counts: [0]=(del=%d,add=%d) [1]=(del=%d,add=%d)",
			*addChanges[0].Deletions, *addChanges[0].Additions, *addChanges[1].Deletions, *addChanges[1].Additions)
	}

	if addChanges[1].AdditionLineIndex != addChanges[0].AdditionLineIndex+2 || addChanges[1].DeletionLineIndex != addChanges[0].DeletionLineIndex {
		t.Fatalf("add-longer: unexpected realigned indices: %+v", addChanges)
	}

	delLonger := findFileDiff(t, res.Files, "del-longer.go")
	if delLonger.Diff == nil || len(delLonger.Diff.Hunks) != 1 {
		t.Fatalf("unexpected del-longer diff: %+v", delLonger.Diff)
	}

	var delChanges []HunkContent
	for _, block := range delLonger.Diff.Hunks[0].HunkContent {
		if block.Type == HunkContentChange {
			delChanges = append(delChanges, block)
		}
	}

	if len(delChanges) != 2 {
		t.Fatalf("del-longer: expected 2 realigned change blocks, got %d: %+v", len(delChanges), delChanges)
	}

	if *delChanges[0].Deletions != 2 || *delChanges[0].Additions != 0 || *delChanges[1].Deletions != 2 || *delChanges[1].Additions != 2 {
		t.Fatalf("del-longer: unexpected realigned counts: [0]=(del=%d,add=%d) [1]=(del=%d,add=%d)",
			*delChanges[0].Deletions, *delChanges[0].Additions, *delChanges[1].Deletions, *delChanges[1].Additions)
	}

	if delChanges[1].DeletionLineIndex != delChanges[0].DeletionLineIndex+2 || delChanges[1].AdditionLineIndex != delChanges[0].AdditionLineIndex {
		t.Fatalf("del-longer: unexpected realigned indices: %+v", delChanges)
	}

	// Astral UTF-16 threshold parity with JS: "👋a" vs "👋b" scores 2/3 > 0.5 in UTF-16 code units.
	astral := findFileDiff(t, res.Files, "astral.txt")
	if astral.Diff == nil || len(astral.Diff.Hunks) != 1 {
		t.Fatalf("unexpected astral diff: %+v", astral.Diff)
	}

	var astralChanges []HunkContent
	for _, block := range astral.Diff.Hunks[0].HunkContent {
		if block.Type == HunkContentChange {
			astralChanges = append(astralChanges, block)
		}
	}

	if len(astralChanges) != 2 || *astralChanges[0].Deletions != 0 || *astralChanges[0].Additions != 1 || *astralChanges[1].Deletions != 1 || *astralChanges[1].Additions != 1 {
		t.Fatalf("astral: expected UTF-16 realignment into (0,1)+(1,1), got %+v", astralChanges)
	}
}

func TestGitDiffsIgnoreWhitespace(t *testing.T) {
	t.Parallel()

	c, _ := serveDiffs(t)
	repo := gittest.New(t)

	var baseMixed []string
	baseMixed = append(baseMixed, "package ws\n", "\n", "func f() {\n", "\ta := 1\n")
	for i := range 10 {
		baseMixed = append(baseMixed, fmt.Sprintf("\t// spacer %d\n", i))
	}
	baseMixed = append(baseMixed, "\tb := 2\n", "}\n")

	repo.Write("space-only.go", "package ws\n\nfunc g() {\n\tx := 1\n}\n")
	repo.Write("mixed.go", strings.Join(baseMixed, ""))
	repo.Commit("base")

	modMixed := slices.Clone(baseMixed)
	modMixed[3] = "    a :=   1\n"
	modMixed[len(modMixed)-2] = "\tb := 99\n"

	repo.Write("space-only.go", "package ws\n\nfunc g() {\n    x :=   1\n}\n")
	repo.Write("mixed.go", strings.Join(modMixed, ""))

	withWS := callGitDiffs(t, c, map[string]any{
		"folder": repo.Dir,
		"old":    "HEAD",
		"new":    "worktree",
	})
	if len(withWS.Files) != 2 {
		t.Fatalf("ignore_whitespace=false: got %d files, want 2", len(withWS.Files))
	}

	mixedFull := findFileDiff(t, withWS.Files, "mixed.go")
	if mixedFull.Diff == nil || len(mixedFull.Diff.Hunks) != 2 {
		t.Fatalf("ignore_whitespace=false mixed.go: got %+v", mixedFull.Diff)
	}

	ignoreWS := callGitDiffs(t, c, map[string]any{
		"folder":            repo.Dir,
		"old":               "HEAD",
		"new":               "worktree",
		"ignore_whitespace": true,
	})
	if len(ignoreWS.Files) != 1 || ignoreWS.Files[0].Path != "mixed.go" {
		t.Fatalf("ignore_whitespace=true: expected only mixed.go, got %+v", ignoreWS.Files)
	}

	mixedIgnored := ignoreWS.Files[0]
	wantSpecs := gitHunkSpecs(repo, "diff", "--no-color", "-U3", "--inter-hunk-context=0", "-w", "HEAD", "--", "mixed.go")
	if mixedIgnored.Diff == nil || len(mixedIgnored.Diff.Hunks) != len(wantSpecs) || len(wantSpecs) != 1 {
		t.Fatalf("ignore_whitespace=true mixed.go: got %d hunks, want %d", len(mixedIgnored.Diff.Hunks), len(wantSpecs))
	}

	if mixedIgnored.Diff.Hunks[0].HunkSpecs != wantSpecs[0] {
		t.Fatalf("ignore_whitespace=true hunk spec mismatch: got %q, want %q", mixedIgnored.Diff.Hunks[0].HunkSpecs, wantSpecs[0])
	}

	if mixedIgnored.ID == mixedFull.ID {
		t.Fatalf("expected distinct IDs for ignore_whitespace true vs false, both %q", mixedIgnored.ID)
	}

	withWSAgain := callGitDiffs(t, c, map[string]any{
		"folder": repo.Dir,
		"old":    "HEAD",
		"new":    "worktree",
	})
	if len(withWSAgain.Files) != 2 || len(findFileDiff(t, withWSAgain.Files, "mixed.go").Diff.Hunks) != 2 {
		t.Fatalf("cache leaked ignore_whitespace=true into false call: %+v", withWSAgain.Files)
	}
}

func TestGitDiffsCacheInvalidation(t *testing.T) {
	t.Parallel()

	c, _ := serveDiffs(t)
	repo := gittest.New(t)

	repo.Write("one.txt", "alpha\nbravo\ncharlie\n")
	repo.Write("two.txt", "keep\nold\n")
	repo.Commit("base")

	repo.Write("one.txt", "alpha\nBRAVO\ncharlie\n")
	repo.Write("two.txt", "keep\nnew\n")

	for _, mode := range []string{"patch", "full"} {
		first := callGitDiffs(t, c, map[string]any{
			"folder": repo.Dir,
			"old":    "HEAD",
			"new":    "worktree",
			"mode":   mode,
		})
		oneFirst := findFileDiff(t, first.Files, "one.txt")
		if oneFirst.Diff == nil || !slices.Contains(oneFirst.Diff.AdditionLines, "BRAVO\n") {
			t.Fatalf("mode=%s initial call missing BRAVO: %+v", mode, oneFirst.Diff)
		}
	}

	// Overwrite one.txt with identical byte length ("BRAVO" -> "DELTA") while leaving two.txt untouched.
	repo.Write("one.txt", "alpha\nDELTA\ncharlie\n")

	for _, mode := range []string{"patch", "full"} {
		second := callGitDiffs(t, c, map[string]any{
			"folder": repo.Dir,
			"old":    "HEAD",
			"new":    "worktree",
			"mode":   mode,
		})
		oneSecond := findFileDiff(t, second.Files, "one.txt")
		if oneSecond.Diff == nil || !slices.Contains(oneSecond.Diff.AdditionLines, "DELTA\n") || slices.Contains(oneSecond.Diff.AdditionLines, "BRAVO\n") {
			t.Fatalf("mode=%s stale cache hit after same-length edit: %+v", mode, oneSecond.Diff)
		}

		twoSecond := findFileDiff(t, second.Files, "two.txt")
		if twoSecond.Diff == nil || !slices.Contains(twoSecond.Diff.AdditionLines, "new\n") {
			t.Fatalf("mode=%s untouched cached file corrupted: %+v", mode, twoSecond.Diff)
		}
	}

	// The same length again, with the time set back to what it was, as an
	// edit inside one clock tick would leave it.
	path := filepath.Join(repo.Dir, "one.txt")
	before, err := os.Stat(path)
	if err != nil {
		t.Fatal(err)
	}
	repo.Write("one.txt", "alpha\nECHOS\ncharlie\n")
	if err := os.Chtimes(path, before.ModTime(), before.ModTime()); err != nil {
		t.Fatal(err)
	}
	for _, mode := range []string{"patch", "full"} {
		third := callGitDiffs(t, c, map[string]any{
			"folder": repo.Dir,
			"old":    "HEAD",
			"new":    "worktree",
			"mode":   mode,
		})
		oneThird := findFileDiff(t, third.Files, "one.txt")
		if oneThird.Diff == nil || !slices.Contains(oneThird.Diff.AdditionLines, "ECHOS\n") {
			t.Fatalf("mode=%s stale cache hit after a same-length edit in the same tick: %+v", mode, oneThird.Diff)
		}
	}
}

func makeLargeGoPair(fileIdx, lineCount, hunkCount int) (string, string) {
	oldLines := make([]string, 0, lineCount)
	oldLines = append(oldLines, "package bench\n", "\n")

	for i := 2; i < lineCount; i++ {
		oldLines = append(oldLines, fmt.Sprintf("func handler_%02d_%04d(input string) string { return input }\n", fileIdx, i))
	}

	newLines := slices.Clone(oldLines)
	step := max((lineCount-40)/max(hunkCount, 1), 20)

	for h := hunkCount - 1; h >= 0; h-- {
		at := 20 + h*step
		if at+4 >= len(newLines) {
			continue
		}

		newLines = slices.Replace(
			newLines,
			at,
			at+3,
			fmt.Sprintf("// inserted guard %02d_%02d before updated handlers\n", fileIdx, h),
			fmt.Sprintf("// secondary note %02d_%02d for alignment test\n", fileIdx, h),
			fmt.Sprintf("func handler_%02d_%04d(input string) string { return input + \"!\" }\n", fileIdx, at),
			fmt.Sprintf("func handler_%02d_%04d(input string) string { return input + \"?\" }\n", fileIdx, at+1),
			fmt.Sprintf("func handler_%02d_%04d(input string) string { return input + \".\" }\n", fileIdx, at+2),
		)
	}

	return strings.Join(oldLines, ""), strings.Join(newLines, "")
}

func setupLargeDiffWorkspace(b *testing.B, fileCount, lineCount, hunkCount int) (*Workspace, *gittest.Repo) {
	b.Helper()

	dataDir, err := filepath.EvalSymlinks(b.TempDir())
	if err != nil {
		b.Fatal(err)
	}

	w := New(Options{Dir: dataDir})
	b.Cleanup(func() {
		if closeErr := w.Close(); closeErr != nil {
			b.Errorf("workspace close: %v", closeErr)
		}
	})

	repo := gittest.New(b)
	modified := make([]string, fileCount)

	for i := range fileCount {
		oldText, newText := makeLargeGoPair(i, lineCount, hunkCount)
		name := fmt.Sprintf("file_%02d.go", i)
		repo.Write(name, oldText)
		modified[i] = newText
	}

	repo.Commit("base")

	for i := range fileCount {
		repo.Write(fmt.Sprintf("file_%02d.go", i), modified[i])
	}

	return w, repo
}

func BenchmarkGitDiffsLargePatch(b *testing.B) {
	w, repo := setupLargeDiffWorkspace(b, 20, 500, 5)
	ctx := b.Context()
	params := diffsParams{
		Folder: repo.Dir,
		Old:    "HEAD",
		New:    "worktree",
		Mode:   DiffModePatch,
	}

	warm, err := w.diffs(ctx, api.Owner{}, params)
	if err != nil || len(warm.Files) != 20 {
		b.Fatalf("warmup failed: files=%d err=%v", len(warm.Files), err)
	}

	b.ReportAllocs()
	b.ResetTimer()

	for b.Loop() {
		res, callErr := w.diffs(ctx, api.Owner{}, params)
		if callErr != nil || len(res.Files) != 20 {
			b.Fatalf("diffs failed: files=%d err=%v", len(res.Files), callErr)
		}
	}
}

func BenchmarkGitDiffsLargeFull(b *testing.B) {
	w, repo := setupLargeDiffWorkspace(b, 20, 500, 5)
	ctx := b.Context()
	params := diffsParams{
		Folder: repo.Dir,
		Old:    "HEAD",
		New:    "worktree",
		Mode:   DiffModeFull,
	}

	warm, err := w.diffs(ctx, api.Owner{}, params)
	if err != nil || len(warm.Files) != 20 {
		b.Fatalf("warmup failed: files=%d err=%v", len(warm.Files), err)
	}

	b.ReportAllocs()
	b.ResetTimer()

	for b.Loop() {
		res, callErr := w.diffs(ctx, api.Owner{}, params)
		if callErr != nil || len(res.Files) != 20 {
			b.Fatalf("diffs failed: files=%d err=%v", len(res.Files), callErr)
		}
	}
}

func BenchmarkGitDiffsLargeSnapshotPatch(b *testing.B) {
	w, repo := setupLargeDiffWorkspace(b, 20, 500, 5)
	ctx := b.Context()
	before := strings.TrimSpace(string(repo.Git("rev-parse", "HEAD")))
	after := w.Snapshot(ctx, repo.Dir)
	if after == "" {
		b.Fatal("snapshot returned empty tree hash")
	}

	params := diffsParams{
		Folder: repo.Dir,
		Old:    before,
		New:    after,
		Mode:   DiffModePatch,
	}

	warm, err := w.diffs(ctx, api.Owner{}, params)
	if err != nil || len(warm.Files) != 20 {
		b.Fatalf("warmup failed: files=%d err=%v", len(warm.Files), err)
	}

	b.ReportAllocs()
	b.ResetTimer()

	for b.Loop() {
		res, callErr := w.diffs(ctx, api.Owner{}, params)
		if callErr != nil || len(res.Files) != 20 {
			b.Fatalf("diffs failed: files=%d err=%v", len(res.Files), callErr)
		}
	}
}

func BenchmarkParseFileDiffCold(b *testing.B) {
	repo := gittest.New(b)
	oldText, newText := makeLargeGoPair(0, 1500, 20)
	repo.Write("large.go", oldText)
	repo.Commit("base")
	repo.Write("large.go", newText)

	patch := string(repo.Git("diff", "--no-color", "-U3", "--inter-hunk-context=0", "HEAD", "--", "large.go"))
	file := Changed{
		Path:   "large.go",
		Status: "modified",
		ID:     "bench-cold-id",
		Patch:  patch,
	}

	b.ReportAllocs()
	b.ResetTimer()

	for b.Loop() {
		meta, isBin := parseFileDiff(file, nil)
		if isBin || meta == nil || len(meta.Hunks) == 0 {
			b.Fatalf("unexpected parse result: bin=%v meta=%v", isBin, meta)
		}
	}
}

func TestDiffCacheStaysUnderItsByteBudget(t *testing.T) {
	t.Parallel()

	const budget = 4000
	cache := newLRUCache[int](64, budget, diffBytes)
	diff := func(lines int) []FileDiff {
		return []FileDiff{{Path: "a.go", Diff: &DiffMetadata{
			AdditionLines: slices.Repeat([]string{strings.Repeat("x", 84)}, lines),
			Hunks:         []DiffHunk{{HunkContent: make([]HunkContent, 2)}},
		}}}
	}
	held := func() int {
		sum := 0
		for elem := cache.order.Front(); elem != nil; elem = elem.Next() {
			sum += diffBytes(elem.Value.(*lruEntry[int, []FileDiff]).val)
		}
		return sum
	}

	for i := range 200 {
		cache.put(i%50, diff(1+i%13))
		if cache.bytes > budget || cache.bytes != held() || len(cache.items) != cache.order.Len() {
			t.Fatalf("after put %d the cache counts %d bytes and holds %d in %d entries, budget %d", i, cache.bytes, held(), cache.order.Len(), budget)
		}
		if _, ok := cache.get(i % 50); !ok {
			t.Fatalf("put %d: the value just kept is gone", i)
		}
	}

	kept := cache.order.Len()
	cache.put(1000, diff(100))
	if _, ok := cache.get(1000); ok || cache.order.Len() != kept {
		t.Errorf("a diff bigger than the whole budget was kept or pushed others out: %d entries, want %d", cache.order.Len(), kept)
	}
	if parsedDiffs.budget != diffCacheBudget || immutableChanges.budget != changesCacheBudget {
		t.Errorf("the shared caches have budgets %d and %d, want %d and %d", parsedDiffs.budget, immutableChanges.budget, diffCacheBudget, changesCacheBudget)
	}
}
