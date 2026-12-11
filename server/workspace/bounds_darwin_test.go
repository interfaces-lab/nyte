package workspace_test

import (
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/gittest"
	"github.com/interfaces-lab/nyte/server/workspace"
)

const (
	patchLimit   = 4 << 20
	contentLimit = 8 << 20
)

func TestGitFileReadsALargeCommittedSideOnlyUpToItsLimit(t *testing.T) {
	t.Parallel()

	r := gittest.New(t)
	line := "a line of a file too large to show whole\n"
	r.Write("big.txt", strings.Repeat(line, 2*patchLimit/len(line)))
	r.Commit("big")
	r.Write("big.txt", "small now\n")

	server := start(t, newPlace(t))

	got := call[struct {
		Old *workspace.Side `json:"old"`
		New *workspace.Side `json:"new"`
	}](t, server, "git.file", params{"folder": r.Dir, "old": "HEAD", "new": "worktree", "path": "big.txt"})

	committed := r.Git("cat-file", "blob", "HEAD:big.txt")

	if got.Old == nil || !got.Old.Truncated || got.Old.Text != string(committed[:patchLimit]) {
		t.Errorf("the committed side reads as %d bytes, truncated %t, want git's first %d bytes and truncated", len(got.Old.Text), got.Old != nil && got.Old.Truncated, patchLimit)
	}

	if got.New == nil || got.New.Truncated || got.New.Text != "small now\n" {
		t.Errorf("the work tree's side reads as %+v, want it whole", got.New)
	}
}

func TestADocumentHoldsUpTo8MBAndARefusedChangeChangesNothing(t *testing.T) {
	t.Parallel()

	folder := realTempDir(t)
	server := start(t, newPlace(t))
	doc := params{"folder": folder, "path": "notes.txt"}
	change := func(version int, edit params) params {
		return params{"folder": folder, "path": "notes.txt", "version": version, "changes": []params{edit}}
	}

	opened := call[workspace.Revision](t, server, "documents.read", doc)

	if refusal := refused(t, server, "documents.change", change(opened.Version, params{"text": strings.Repeat("x", contentLimit+1)})); refusal.Code != api.CodeBadRequest {
		t.Errorf("a change past 8 MB is refused as %s, want bad_request", refusal.Code)
	}

	if now := call[workspace.Revision](t, server, "documents.read", doc); now.Version != opened.Version || now.Text != "" {
		t.Errorf("after a refused change the document is at version %d with %d bytes, want version %d and empty", now.Version, len(now.Text), opened.Version)
	}

	full := call[workspace.Revision](t, server, "documents.change", change(opened.Version, params{"text": strings.Repeat("x", contentLimit)}))

	if growing := refused(t, server, "documents.change", change(full.Version, params{"range": params{"start": params{"line": 0, "character": 0}, "end": params{"line": 0, "character": 0}}, "text": "x"})); growing.Code != api.CodeBadRequest {
		t.Errorf("growing a full document is refused as %s, want bad_request", growing.Code)
	}
}

func TestAMergeTooLargeToHoldLeavesTheDocumentInConflict(t *testing.T) {
	t.Parallel()

	folder := realTempDir(t)
	big := filepath.Join(folder, "big.txt")

	if err := os.WriteFile(big, []byte("base\n"), 0o600); err != nil {
		t.Fatal(err)
	}

	server := start(t, newPlace(t))
	doc := params{"folder": folder, "path": "big.txt"}
	opened := call[workspace.Revision](t, server, "documents.read", doc)

	call[workspace.Revision](t, server, "documents.change", params{"folder": folder, "path": "big.txt", "version": opened.Version, "changes": []params{{"text": "base\n" + strings.Repeat("ours\n", 1<<20)}}})

	theirs := "base\n" + strings.Repeat("theirs\n", 700_000)

	if err := os.WriteFile(big, []byte(theirs), 0o600); err != nil {
		t.Fatal(err)
	}

	if refusal := refused(t, server, "documents.reload", params{"folder": folder, "path": "big.txt", "merge": true}); refusal.Code != api.CodeBadRequest {
		t.Fatalf("a merge past 8 MB is refused as %s, want bad_request", refusal.Code)
	}

	if refusal := refused(t, server, "documents.save", doc); refusal.Code != api.CodeConflict {
		t.Errorf("saving after the refused merge is refused as %s, want a conflict: the file changed on disk", refusal.Code)
	}

	if onDisk, err := os.ReadFile(big); err != nil || string(onDisk) != theirs {
		t.Errorf("the file on disk holds %d bytes (%v) after the refused merge, want what was written there", len(onDisk), err)
	}
}

func TestGitBlameBoundsItsArgumentsAndOutput(t *testing.T) {
	t.Parallel()

	r := gittest.New(t)
	r.Write("-flag.txt", "dash\n")
	r.Write("dir/sub.txt", "sub\n")
	r.Write("many.txt", strings.Repeat("a\n", 200_000))
	r.Write("huge.txt", strings.Repeat("x", contentLimit+1))
	r.Commit("initial")

	outside := t.TempDir()
	if err := os.WriteFile(filepath.Join(outside, "secret.txt"), []byte("secret\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(outside, filepath.Join(r.Dir, "escape")); err != nil {
		t.Fatal(err)
	}

	server := start(t, newPlace(t))

	for what, bad := range map[string]string{
		"empty":         "",
		"dot":           ".",
		"absolute":      filepath.Join(r.Dir, "-flag.txt"),
		"parent escape": "../secret.txt",
		"nested ..":     "sub/../-flag.txt",
		"nul byte":      "a\x00b",
		"oversized":     strings.Repeat("a", 4097),
		"symlink dir":   "escape/secret.txt",
	} {
		if refusal := refused(t, server, "git.blame", params{"folder": r.Dir, "path": bad}); refusal.Code != api.CodeBadRequest {
			t.Errorf("git.blame on %s path was refused with %s %q, want bad_request", what, refusal.Code, refusal.Message)
		}
	}

	for what, missing := range map[string]string{
		"missing flag-like path": "--porcelain",
		"missing file":           "does-not-exist.txt",
		"directory":              "dir",
	} {
		if refusal := refused(t, server, "git.blame", params{"folder": r.Dir, "path": missing}); refusal.Code != api.CodeNotFound {
			t.Errorf("git.blame on %s was refused with %s %q, want not_found", what, refusal.Code, refusal.Message)
		}
	}

	blamed := call[struct {
		Ranges  []workspace.Range  `json:"ranges"`
		Commits []workspace.Commit `json:"commits"`
	}](t, server, "git.blame", params{"folder": r.Dir, "path": "-flag.txt"})
	if len(blamed.Ranges) != 1 || blamed.Ranges[0].Start != 1 || blamed.Ranges[0].Count != 1 || len(blamed.Commits) != 1 {
		t.Errorf("git.blame on -flag.txt returned %+v, want 1 range and 1 commit", blamed)
	}

	for what, file := range map[string]string{
		"file larger than limit":      "huge.txt",
		"blame output over the limit": "many.txt",
	} {
		if refusal := refused(t, server, "git.blame", params{"folder": r.Dir, "path": file}); refusal.Code != api.CodeBadRequest {
			t.Errorf("git.blame on %s was refused with %s %q, want bad_request", what, refusal.Code, refusal.Message)
		}
	}
}
