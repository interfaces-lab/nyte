package workspace_test

import (
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/internal/gittest"
	"github.com/interfaces-lab/nyte/server/internal/nytetest"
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

	server := nytetest.New(t).Owner()

	got := server.Call("git.file", params{"folder": r.Dir, "old": "HEAD", "new": "worktree", "path": "big.txt"}).Decode[struct {
		Old *workspace.Side `json:"old"`
		New *workspace.Side `json:"new"`
	}]("")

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
	server := nytetest.New(t).Owner()
	doc := params{"folder": folder, "path": "notes.txt"}
	change := func(version int, edit params) params {
		return params{"folder": folder, "path": "notes.txt", "version": version, "changes": []params{edit}}
	}

	opened := server.Call("documents.read", doc).Decode[workspace.Revision]("")

	server.Call("documents.change", change(opened.Version, params{"text": strings.Repeat("x", contentLimit+1)})).AssertCode(api.CodeBadRequest)

	if now := server.Call("documents.read", doc).Decode[workspace.Revision](""); now.Version != opened.Version || now.Text != "" {
		t.Errorf("after a refused change the document is at version %d with %d bytes, want version %d and empty", now.Version, len(now.Text), opened.Version)
	}

	full := server.Call("documents.change", change(opened.Version, params{"text": strings.Repeat("x", contentLimit)})).Decode[workspace.Revision]("")

	server.Call("documents.change", change(full.Version, params{"range": params{"start": params{"line": 0, "character": 0}, "end": params{"line": 0, "character": 0}}, "text": "x"})).AssertCode(api.CodeBadRequest)
}

func TestAMergeTooLargeToHoldLeavesTheDocumentInConflict(t *testing.T) {
	t.Parallel()

	folder := realTempDir(t)
	big := filepath.Join(folder, "big.txt")

	if err := os.WriteFile(big, []byte("base\n"), 0o600); err != nil {
		t.Fatal(err)
	}

	server := nytetest.New(t).Owner()
	doc := params{"folder": folder, "path": "big.txt"}
	opened := server.Call("documents.read", doc).Decode[workspace.Revision]("")

	server.Call("documents.change", params{"folder": folder, "path": "big.txt", "version": opened.Version, "changes": []params{{"text": "base\n" + strings.Repeat("ours\n", 1<<20)}}}).AssertOK()

	theirs := "base\n" + strings.Repeat("theirs\n", 700_000)

	if err := os.WriteFile(big, []byte(theirs), 0o600); err != nil {
		t.Fatal(err)
	}

	server.Call("documents.reload", params{"folder": folder, "path": "big.txt", "merge": true}).AssertCode(api.CodeBadRequest)

	server.Call("documents.save", doc).AssertCode(api.CodeConflict)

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

	server := nytetest.New(t).Owner()

	for what, bad := range map[string]string{
		"empty":         "",
		"absolute":      filepath.Join(r.Dir, "-flag.txt"),
		"parent escape": "../secret.txt",
		"nul byte":      "a\x00b",
		"oversized":     strings.Repeat("a", 4097),
		"symlink dir":   "escape/secret.txt",
	} {
		t.Log(what)
		server.Call("git.blame", params{"folder": r.Dir, "path": bad}).AssertCode(api.CodeBadRequest)
	}

	for what, missing := range map[string]string{
		"missing flag-like path": "--porcelain",
		"missing file":           "does-not-exist.txt",
		"directory":              "dir",
		"dot":                    ".",
		"nested ..":              "sub/../-flag.txt",
	} {
		t.Log(what)
		server.Call("git.blame", params{"folder": r.Dir, "path": missing}).AssertCode(api.CodeNotFound)
	}

	blamed := server.Call("git.blame", params{"folder": r.Dir, "path": "-flag.txt"}).Decode[struct {
		Ranges  []workspace.Range  `json:"ranges"`
		Commits []workspace.Commit `json:"commits"`
	}]("")
	if len(blamed.Ranges) != 1 || blamed.Ranges[0].Start != 1 || blamed.Ranges[0].Count != 1 || len(blamed.Commits) != 1 {
		t.Errorf("git.blame on -flag.txt returned %+v, want 1 range and 1 commit", blamed)
	}

	for what, file := range map[string]string{
		"file larger than limit":      "huge.txt",
		"blame output over the limit": "many.txt",
	} {
		t.Log(what)
		server.Call("git.blame", params{"folder": r.Dir, "path": file}).AssertCode(api.CodeBadRequest)
	}
}
