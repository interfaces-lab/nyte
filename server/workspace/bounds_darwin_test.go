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
	blameLimit   = 8 << 20
	contentLimit = 32 << 20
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

func TestTheEditorOpensAndSavesChangesToALargeTextFile(t *testing.T) {
	t.Parallel()

	server := nytetest.New(t).Owner()
	folder := realTempDir(t)
	doc := params{"folder": folder, "path": "notes.txt"}
	text := strings.Repeat("x", 9<<20)
	server.Call("files.write", with(doc, params{"text": text})).AssertOK()

	opened := server.First("documents.open", doc).Decode[workspace.Opened]("")
	if opened.Text != text {
		t.Fatalf("opened %d bytes, want all %d", len(opened.Text), len(text))
	}

	edit := params{"range": wholeLines(0, 0), "text": "added\n"}
	server.Call("documents.change", with(doc, params{"version": opened.Version, "changes": []params{edit}})).AssertOK()
	server.Call("documents.save", doc).AssertOK()
	if saved := server.Call("files.read", doc).Decode[workspace.Content](""); saved.Text != "added\n"+text {
		t.Errorf("files.read returned %d bytes, want the new line and the original text", len(saved.Text))
	}

	if err := os.Truncate(filepath.Join(folder, "notes.txt"), contentLimit+1); err != nil {
		t.Fatal(err)
	}
	server.First("files.follow", doc).JSON().Equals("limit", contentLimit).Missing("text").Missing("version")
}

func TestADocumentHoldsUpTo32MBAndARefusedChangeChangesNothing(t *testing.T) {
	t.Parallel()

	folder := realTempDir(t)
	server := nytetest.New(t).Owner()
	doc := params{"folder": folder, "path": "notes.txt"}
	change := func(version int, edit params) *nytetest.Result {
		return server.Call("documents.change", with(doc, params{"version": version, "changes": []params{edit}}))
	}

	version := server.Call("documents.read", doc).Decode[int]("version")
	text := strings.Repeat("x", contentLimit+1)
	change(version, params{"text": text}).AssertCode(api.CodeBadRequest)
	server.Call("documents.read", doc).JSON().Equals("version", version).Equals("text", "")

	full := change(version, params{"text": text[:contentLimit]}).Decode[int]("version")
	change(full, params{"range": wholeLines(0, 0), "text": "x"}).AssertCode(api.CodeBadRequest)
	server.Call("documents.save", doc).AssertOK()
	if saved, err := os.ReadFile(filepath.Join(folder, "notes.txt")); err != nil || string(saved) != text[:contentLimit] {
		t.Errorf("after a refused insertion, saved %d bytes (%v), want the unchanged %d bytes", len(saved), err, contentLimit)
	}
}

func TestAMergeTooLargeToHoldLeavesTheDocumentInConflict(t *testing.T) {
	t.Parallel()

	folder := realTempDir(t)
	server := nytetest.New(t).Owner()
	events, doc, write := opensDocument(t, server, folder, "big.txt", "base\n")
	server.Call("documents.change", with(doc, params{"version": 1, "changes": []params{{"text": "ours\n"}}})).AssertOK()

	theirs := strings.Repeat("x", contentLimit)
	write(theirs)
	untilDocument(events, func(now workspace.Opened) bool { return now.Conflict })

	server.Call("documents.reload", with(doc, params{"merge": true})).AssertCode(api.CodeBadRequest)
	server.Call("documents.save", doc).AssertCode(api.CodeConflict)

	if onDisk, err := os.ReadFile(filepath.Join(folder, "big.txt")); err != nil || string(onDisk) != theirs {
		t.Errorf("the file on disk holds %d bytes (%v) after the refused merge, want what was written there", len(onDisk), err)
	}
}

func TestGitBlameBoundsItsArgumentsAndOutput(t *testing.T) {
	t.Parallel()

	r := gittest.New(t)
	r.Write("-flag.txt", "dash\n")
	r.Write("dir/sub.txt", "sub\n")
	r.Write("many.txt", strings.Repeat("a\n", 200_000))
	r.Write("huge.txt", strings.Repeat("x", blameLimit+1))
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
