package moves_test

import (
	"bytes"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"maps"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"
	"uuid"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/chats"
	"github.com/interfaces-lab/nyte/server/connections"
	"github.com/interfaces-lab/nyte/server/internal/gittest"
	"github.com/interfaces-lab/nyte/server/internal/nytetest"
	"github.com/interfaces-lab/nyte/server/internal/nytetest/enginetest"
	"github.com/interfaces-lab/nyte/server/workspace"
)

type params = nytetest.Params

func TestMain(m *testing.M) {
	home, err := os.MkdirTemp("", "nyte-moves-home-")
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
	for name, value := range map[string]string{
		"HOME": home, "XDG_CONFIG_HOME": filepath.Join(home, ".config"),
		"GIT_CONFIG_NOSYSTEM": "1", "GIT_CONFIG_GLOBAL": os.DevNull,
		"GIT_AUTHOR_NAME": "Ada", "GIT_AUTHOR_EMAIL": "ada@example.com", "GIT_COMMITTER_NAME": "Ada", "GIT_COMMITTER_EMAIL": "ada@example.com",
	} {
		if err := os.Setenv(name, value); err != nil {
			fmt.Fprintln(os.Stderr, err)
			os.Exit(1)
		}
	}
	code := m.Run()
	_ = os.RemoveAll(home)
	os.Exit(code)
}

// mac is a server and a clone of the repository both macs share.
type mac struct {
	*nytetest.App
	t    *testing.T
	repo *gittest.Repo
	http *http.Client
}

const lines = "one\ntwo\nthree\nfour\nfive\nsix\nseven\neight\nnine\n"

func macs(t *testing.T) (here, there *mac) {
	t.Helper()
	seed := gittest.New(t)
	seed.Write("app/main.txt", lines)
	seed.Write("app/other.txt", lines)
	seed.Write("gone.txt", "gone\n")
	seed.Write("old.txt", "a file with a name\nthat changes\n")
	seed.Write("run.sh", "#!/bin/sh\n")
	seed.Write(".gitignore", "*.log\n")
	seed.Commit("first")
	shared := filepath.Join(t.TempDir(), "shared.git")
	seed.Git("clone", "-q", "--bare", seed.Dir, shared)
	start := func() *mac {
		app := nytetest.New(t)
		client := connections.Client(app.Owner().Socket())
		t.Cleanup(client.CloseIdleConnections)
		m := &mac{App: app, t: t, repo: clone(t, shared), http: client}
		m.Owner().Call("workspaces.add", params{"id": nytetest.NewID("workspace"), "path": m.repo.Dir}).AssertOK()
		return m
	}
	return start(), start()
}

func clone(t *testing.T, from string) *gittest.Repo {
	t.Helper()
	dir, err := filepath.EvalSymlinks(t.TempDir())
	must(t, err)
	repo := gittest.At(t, dir)
	repo.Git("clone", "-q", from, dir)
	return repo
}

// trust has the owner trust the repository, whose remote is a folder: git
// fetches from one only in a folder that is trusted.
func (m *mac) trust() {
	m.t.Helper()
	m.Owner().Call("workspace.trust", params{"folder": m.repo.Dir, "trusted": true}).AssertOK()
}

type packed struct {
	Bytes   int64            `json:"bytes"`
	Tip     string           `json:"tip"`
	Branch  string           `json:"branch"`
	Remote  string           `json:"remote"`
	Files   int              `json:"files"`
	Commits int              `json:"commits"`
	Left    []workspace.Left `json:"left"`
}

type opened struct {
	Folder string `json:"folder"`
	Branch string `json:"branch"`
	Chat   bool   `json:"chat"`
}

type landed struct {
	Branch string `json:"branch"`
	Files  int    `json:"files"`
	Mixed  bool   `json:"mixed"`
}

type applied struct {
	Kind  string   `json:"kind"`
	Files []string `json:"files"`
}

func (m *mac) request(method, id string, body io.Reader) (int, []byte) {
	m.t.Helper()
	req, err := http.NewRequestWithContext(m.t.Context(), method, "http://nyte/api/moves?"+url.Values{"id": {id}}.Encode(), body)
	must(m.t, err)
	res, err := m.http.Do(req)
	must(m.t, err)
	defer res.Body.Close()
	answer, err := io.ReadAll(res.Body)
	must(m.t, err)
	return res.StatusCode, answer
}

// send packs a folder and relays the package, its size untold as a proxy has it.
func (m *mac) send(to *mac, folder string, more params) (string, packed) {
	m.t.Helper()
	id := uuid.New().String()
	asked := params{"id": id, "folder": folder}
	maps.Copy(asked, more)
	answer := m.Owner().Call("moves.pack", asked).Decode[packed]("")
	status, body := m.request(http.MethodGet, id, nil)
	if status != http.StatusOK || int64(len(body)) != answer.Bytes {
		m.t.Fatalf("the package of %d bytes answered %d with %d", answer.Bytes, status, len(body))
	}
	if status, said := to.request(http.MethodPut, id, io.MultiReader(bytes.NewReader(body))); status != http.StatusNoContent {
		m.t.Fatalf("the upload answered %d %s", status, said)
	}
	return id, answer
}

func (m *mac) open(id string, more params) opened {
	m.t.Helper()
	asked := params{"id": id, "folder": m.repo.Dir, "chat": nytetest.NewID("chat")}
	maps.Copy(asked, more)
	return m.Owner().Call("moves.open", asked).Decode[opened]("")
}

func (m *mac) land(id string) landed {
	m.t.Helper()
	return m.Owner().Call("moves.land", params{"id": id, "folder": m.repo.Dir}).Decode[landed]("")
}

func (m *mac) apply(id string) applied {
	m.t.Helper()
	return m.Owner().Call("moves.apply", params{"id": id, "folder": m.repo.Dir}).Decode[applied]("")
}

func git(repo *gittest.Repo, args ...string) string {
	return strings.TrimRight(string(repo.Git(args...)), "\n")
}

// state is all that a move may not change: status, the index and the refs.
func state(t *testing.T, repo *gittest.Repo) string {
	t.Helper()
	index, err := os.ReadFile(filepath.Join(repo.Dir, ".git", "index"))
	must(t, err)
	return fmt.Sprintf("%s\n%x\n%s\n%s", git(repo, "status", "--porcelain=v2", "--branch"), index, git(repo, "for-each-ref"), git(repo, "worktree", "list"))
}

func read(t *testing.T, parts ...string) string {
	t.Helper()
	text, err := os.ReadFile(filepath.Join(parts...))
	must(t, err)
	return string(text)
}

func must(t *testing.T, err error) {
	t.Helper()
	if err != nil {
		t.Fatal(err)
	}
}

func TestWorkOpensOnAnotherMachineAsItWas(t *testing.T) {
	t.Parallel()
	here, there := macs(t)
	repo := here.repo
	repo.Git("switch", "-q", "-c", "topic")
	repo.Write("committed.txt", "not pushed\n")
	repo.Commit("not pushed")

	repo.Write("app/main.txt", strings.Replace(lines, "one", "staged", 1))
	repo.Git("add", "app/main.txt")
	repo.Write("app/main.txt", strings.Replace(strings.Replace(lines, "one", "staged", 1), "nine", "not staged", 1))
	repo.Write("app/other.txt", "only in the work tree\n")
	repo.Write("staged.txt", "new and staged\n")
	repo.Git("add", "staged.txt")
	repo.Git("mv", "old.txt", "new.txt")
	repo.Git("rm", "-q", "--cached", "gone.txt")
	repo.Write("untracked file.txt", "untracked\n")
	repo.Write("déjà/binary", "\x00\x01\xff\n")
	repo.Write("intended.txt", "marked with add -N\n")
	repo.Git("add", "-N", "intended.txt")
	repo.Write("build.log", "ignored\n")
	must(t, os.Remove(filepath.Join(repo.Dir, ".gitignore")))
	repo.Write(".gitignore", "*.log\n")
	must(t, os.Chmod(filepath.Join(repo.Dir, "run.sh"), 0o755))
	must(t, os.Symlink("run.sh", filepath.Join(repo.Dir, "link")))

	whole := func() string { return state(t, repo) + git(repo, "count-objects", "-v") }
	before := whole()
	id, sent := here.send(there, repo.Dir, nil)
	if after := whole(); after != before {
		t.Errorf("packing changed the repository from\n%s\nto\n%s", before, after)
	}
	if sent.Files != 10 || sent.Tip != git(repo, "rev-parse", "HEAD") || sent.Branch != "topic" || sent.Commits != 1 || len(sent.Left) != 0 || sent.Remote != git(repo, "remote", "get-url", "origin") {
		t.Errorf("the package answered %+v", sent)
	}

	chat := nytetest.NewID("chat")
	got := there.open(id, params{"chat": chat})
	if want := "nyte/" + chat[len(chat)-8:]; got.Branch != want || got.Chat || !strings.Contains(got.Folder, chat) {
		t.Errorf("the package opened as %+v, want the branch %s and no chat", got, want)
	}
	tree := gittest.At(t, got.Folder)
	for _, asked := range [][]string{{"status", "--porcelain"}, {"diff", "--cached", "--binary"}, {"diff", "--binary"}, {"ls-files", "--stage"}, {"rev-parse", "HEAD"}, {"rev-parse", "HEAD^{tree}"}} {
		if a, b := git(repo, asked...), git(tree, asked...); a != b {
			t.Errorf("git %v says\n%s\nwhere the work was, and\n%s\nwhere it opened", asked, a, b)
		}
	}
	if on := git(tree, "branch", "--show-current"); on != got.Branch {
		t.Errorf("the work tree is on %q, want %q", on, got.Branch)
	}
	for _, name := range []string{"untracked file.txt", "déjà/binary", "link", "run.sh"} {
		if a, b := read(t, repo.Dir, name), read(t, got.Folder, name); a != b {
			t.Errorf("%s reads %q, want %q", name, b, a)
		}
	}
	if _, err := os.Stat(filepath.Join(got.Folder, "build.log")); err == nil {
		t.Error("an ignored file went along")
	}
	if refs := git(there.repo, "for-each-ref", "refs/nyte"); refs != "" {
		t.Errorf("the package left the refs\n%s", refs)
	}

	if again := there.open(id, params{"chat": chat}); again != got {
		t.Errorf("sent again, it answered %+v, want %+v", again, got)
	}
	there.Owner().Call("chats.create", params{"id": chat, "folder": got.Folder}).AssertOK()
}

func TestTheAnswerKeepsTheSubfolder(t *testing.T) {
	t.Parallel()
	here, there := macs(t)
	here.repo.Write("app/main.txt", "changed\n")

	id, _ := here.send(there, filepath.Join(here.repo.Dir, "app"), nil)
	got := there.open(id, params{"branch": "mine"})
	if filepath.Base(got.Folder) != "app" || got.Branch != "mine" || read(t, got.Folder, "main.txt") != "changed\n" {
		t.Errorf("the package opened as %+v", got)
	}
	back, _ := there.send(here, got.Folder, nil)
	here.Owner().Call("moves.land", params{"id": back, "folder": here.repo.Dir}).AssertCode(api.CodeConflict)
}

// away sends the uncommitted change B from here and has it open there.
func away(t *testing.T) (here, there *mac, tree *gittest.Repo, chat string) {
	t.Helper()
	chat = nytetest.NewID("chat")
	here, there = macs(t)
	here.repo.Write("app/main.txt", strings.Replace(lines, "one", "B", 1))
	here.repo.Write("app/other.txt", strings.Replace(lines, "one", "B staged", 1))
	here.repo.Git("add", "app/other.txt")
	here.repo.Write("b.txt", "B\n")
	id, _ := here.send(there, here.repo.Dir, nil)
	return here, there, gittest.At(t, there.open(id, params{"chat": chat}).Folder), chat
}

func TestWhatChangedThereComesBackWithoutWhatWentAlong(t *testing.T) {
	t.Parallel()
	here, there, tree, chat := away(t)
	there.Owner().Call("chats.create", params{"id": chat, "folder": tree.Dir, "title": "Make A"}).AssertOK()

	tree.Write("app/main.txt", strings.Replace(strings.Replace(lines, "one", "B", 1), "nine", "A", 1))
	tree.Write("a/new.sh", "#!/bin/sh\n")
	must(t, os.Chmod(filepath.Join(tree.Dir, "a", "new.sh"), 0o755))
	tree.Write("a/binary", "\x00A\xff")
	tree.Git("mv", "old.txt", "new.txt")
	must(t, os.Remove(filepath.Join(tree.Dir, "gone.txt")))

	repo := here.repo
	repo.Write("app/main.txt", strings.Replace(strings.Replace(lines, "one", "newer B", 1), "two", "B too", 1))
	repo.Write("b.txt", "newer B\n")

	before := git(repo, "status", "--porcelain=v2", "--branch")
	id, sent := there.send(here, tree.Dir, nil)
	if sent.Commits != 0 {
		t.Errorf("the way back counts %d commits, want none", sent.Commits)
	}
	got := here.land(id)
	if got != (landed{Branch: "nyte/from-" + id[len(id)-8:], Files: 6}) {
		t.Errorf("it landed as %+v", got)
	}
	if again := here.land(id); again != got {
		t.Errorf("sent again, it landed as %+v, want %+v", again, got)
	}
	show := func(path string) string { return string(repo.Git("show", got.Branch+":"+path)) }
	if show("app/main.txt") != strings.Replace(lines, "nine", "A", 1) || show("app/other.txt") != lines || show("a/binary") != "\x00A\xff" {
		t.Errorf("the branch has\n%s\nand\n%s", show("app/main.txt"), show("app/other.txt"))
	}
	if names := git(repo, "ls-tree", "-r", "--name-only", got.Branch); names != ".gitignore\na/binary\na/new.sh\napp/main.txt\napp/other.txt\nnew.txt\nrun.sh" {
		t.Errorf("the branch has the files\n%s", names)
	}
	if mode := git(repo, "ls-tree", got.Branch, "a/new.sh"); !strings.HasPrefix(mode, "100755") {
		t.Errorf("a/new.sh came back as %s", mode)
	}
	if on := git(repo, "log", "--format=%s by %an <%ae>", "-2", got.Branch); on != "Make A by Ada <ada@example.com>\nfirst by Ada <ada@example.com>" {
		t.Errorf("the branch has the commits\n%s", on)
	}
	if now := git(repo, "status", "--porcelain=v2", "--branch"); now != before {
		t.Errorf("landing changed the status to\n%s\nfrom\n%s", now, before)
	}

	index := read(t, repo.Dir, ".git", "index")
	want := applied{Kind: "applied", Files: []string{"a/binary", "a/new.sh", "app/main.txt", "gone.txt", "new.txt", "old.txt"}}
	for range 2 {
		if put := here.apply(id); put.Kind != want.Kind || !slices.Equal(put.Files, want.Files) {
			t.Errorf("it applied as %+v, want %+v", put, want)
		}
		if main := read(t, repo.Dir, "app/main.txt"); main != strings.NewReplacer("one", "newer B", "two", "B too", "nine", "A").Replace(lines) {
			t.Errorf("app/main.txt reads\n%s", main)
		}
	}
	if read(t, repo.Dir, "b.txt") != "newer B\n" || read(t, repo.Dir, "a/binary") != "\x00A\xff" || read(t, repo.Dir, ".git", "index") != index {
		t.Error("the newer B or the index changed")
	}
	if info, err := os.Stat(filepath.Join(repo.Dir, "a", "new.sh")); err != nil || info.Mode()&0o111 == 0 {
		t.Errorf("a/new.sh is %v, %v", info, err)
	}
	for _, gone := range []string{"gone.txt", "old.txt"} {
		if _, err := os.Stat(filepath.Join(repo.Dir, gone)); err == nil {
			t.Errorf("%s is still there", gone)
		}
	}
}

func TestAChangeOnTheSameLinesIsMixedAndAppliesOnlyWhereTheyAreAsTheyWent(t *testing.T) {
	t.Parallel()
	here, there, tree, _ := away(t)
	repo := here.repo
	tree.Write("app/main.txt", strings.Replace(lines, "one", "A on B", 1))
	tree.Write("a.txt", "A\n")
	tree.Commit("A and B")
	id, sent := there.send(here, tree.Dir, nil)
	if sent.Commits != 1 {
		t.Errorf("the way back counts %d commits, want 1", sent.Commits)
	}

	got := here.land(id)
	if !got.Mixed || got.Files != 2 {
		t.Errorf("it landed as %+v, want it mixed", got)
	}
	if text := string(repo.Git("show", got.Branch+":b.txt")); text != "B\n" {
		t.Errorf("b.txt on the mixed branch reads %q", text)
	}
	if tip := git(repo, "rev-parse", got.Branch); tip != git(tree, "rev-parse", "HEAD") {
		t.Errorf("the branch is at %s, want the commit made there and none more", tip)
	}

	main := filepath.Join(repo.Dir, "app", "main.txt")
	must(t, os.WriteFile(main, []byte(strings.Replace(lines, "one", "newer B", 1)), 0o600))
	before := state(t, repo)
	if put := here.apply(id); put.Kind != "conflicts" || !slices.Equal(put.Files, []string{"app/main.txt"}) {
		t.Errorf("it applied as %+v, want a conflict on app/main.txt", put)
	}
	if after := state(t, repo); after != before || !strings.Contains(read(t, main), "newer B") {
		t.Errorf("a conflict changed the repository from\n%s\nto\n%s", before, after)
	}
	must(t, os.WriteFile(main, []byte(strings.Replace(lines, "one", "B", 1)), 0o600))
	if put := here.apply(id); put.Kind != "applied" || !strings.Contains(read(t, main), "A on B") {
		t.Errorf("it applied as %+v", put)
	}
}

func TestApplyLandsNothingFirstAndNeverWritesOverWhatGitDoesNotTrack(t *testing.T) {
	t.Parallel()
	here, there, tree, _ := away(t)
	repo := here.repo
	tree.Write("big", "A's own\n")
	tree.Write("dir/file", "A's own\n")
	tree.Write("made.log", "A's own\n")
	tree.Git("add", "-f", "made.log")
	tree.Write("fine", "A's own\n")
	id, _ := there.send(here, tree.Dir, nil)

	big := strings.Repeat("x", 9<<20)
	repo.Write("big", big)
	repo.Write("dir", big)
	repo.Write("made.log", "mine\n")
	if put := here.apply(id); put.Kind != "conflicts" || !slices.Equal(put.Files, []string{"big", "dir/file", "made.log"}) {
		t.Errorf("it applied as %+v", put)
	}
	if read(t, repo.Dir, "big") != big || read(t, repo.Dir, "dir") != big || read(t, repo.Dir, "made.log") != "mine\n" {
		t.Error("a file that git doesn't track was written over")
	}
	if _, err := os.Stat(filepath.Join(repo.Dir, "fine")); err == nil {
		t.Error("half of the change was applied")
	}
	must(t, errors.Join(os.Remove(filepath.Join(repo.Dir, "big")), os.Remove(filepath.Join(repo.Dir, "dir")), os.Remove(filepath.Join(repo.Dir, "made.log"))))
	if put := here.apply(id); put.Kind != "applied" || read(t, repo.Dir, "dir/file") != "A's own\n" {
		t.Errorf("it applied as %+v", put)
	}
}

func TestAFileThatIsOnlyIgnoredThereIsNotDeletedHere(t *testing.T) {
	t.Parallel()
	here, there := macs(t)
	here.repo.Write("notes", "mine\n")
	here.repo.Write("data", "mine\n")
	exclude := filepath.Join(there.repo.Dir, ".git", "info", "exclude")
	must(t, os.WriteFile(exclude, []byte("notes\n"), 0o600))
	id, _ := here.send(there, here.repo.Dir, nil)
	tree := gittest.At(t, there.open(id, nil).Folder)
	tree.Write("data", strings.Repeat("x", 9<<20))
	tree.Write("a.txt", "A\n")

	back, sent := there.send(here, tree.Dir, nil)
	if len(sent.Left) != 1 || sent.Left[0].Path != "data" {
		t.Errorf("the way back leaves %+v, want data", sent.Left)
	}
	if put := here.apply(back); put.Kind != "applied" || !slices.Equal(put.Files, []string{"a.txt"}) {
		t.Errorf("it applied as %+v, want a.txt alone", put)
	}
	if read(t, here.repo.Dir, "notes") != "mine\n" || read(t, here.repo.Dir, "data") != "mine\n" {
		t.Error("a file here changed")
	}
}

func TestAFileUntrackedAndIgnoredThereDoesNotGoAlong(t *testing.T) {
	t.Parallel()
	here, there, tree, _ := away(t)
	must(t, os.WriteFile(filepath.Join(there.repo.Dir, ".git", "info", "exclude"), []byte("run.sh\n"), 0o600))
	tree.Git("rm", "-q", "--cached", "run.sh")
	tree.Write("run.sh", "private\n")

	back, _ := there.send(here, tree.Dir, nil)
	branch := here.land(back).Branch
	if text, err := here.repo.Try("show", branch+":run.sh"); err == nil {
		t.Errorf("run.sh came along as %q", text)
	}
}

func TestLeftNamesWhatStaysBehind(t *testing.T) {
	t.Parallel()
	here, there := macs(t)
	there.trust()
	repo := here.repo
	library := gittest.New(t)
	library.Write("lib.txt", "lib\n")
	library.Commit("lib")
	repo.Git("-c", "protocol.file.allow=always", "submodule", "--quiet", "add", library.Dir, "sub")
	repo.Commit("sub")
	repo.Git("push", "-q", "origin", "main")

	gittest.At(t, filepath.Join(repo.Dir, "sub")).Commit("moved on")
	repo.Write("big.bin", strings.Repeat("x", 9<<20))
	repo.Write("nested/file", "x\n")
	gittest.At(t, filepath.Join(repo.Dir, "nested")).Git("init", "-q")
	gittest.At(t, filepath.Join(repo.Dir, "nested")).Commit("nested")
	repo.Write(".gitattributes", "*.psd filter=lfs\n")
	repo.Write("art.psd", "version https://git-lfs.github.com/spec/v1\n")
	repo.Write("small.txt", "goes along\n")

	id, sent := here.send(there, repo.Dir, nil)
	var left []string
	for _, l := range sent.Left {
		left = append(left, l.Path)
		if l.Reason == "" {
			t.Errorf("%s stays behind without a reason", l.Path)
		}
	}
	if !slices.Equal(left, []string{"art.psd", "big.bin", "nested/", "sub"}) || sent.Files != 2 {
		t.Errorf("the package leaves %v and takes %d files", left, sent.Files)
	}
	got := there.open(id, nil)
	if status := git(gittest.At(t, got.Folder), "status", "--porcelain"); status != "?? .gitattributes\n?? art.psd\n?? small.txt" {
		t.Errorf("the status there is\n%s", status)
	}
	gittest.At(t, got.Folder).Write("a.txt", "A\n")
	back, _ := there.send(here, got.Folder, nil)
	if put := here.apply(back); put.Kind != "applied" || !slices.Equal(put.Files, []string{"a.txt"}) {
		t.Errorf("it applied as %+v, want a.txt alone", put)
	}
}

func TestCommitsTheOtherMachineLacksAreFetchedOrRefused(t *testing.T) {
	t.Parallel()
	here, there := macs(t)
	there.trust()
	here.repo.Write("pushed.txt", "pushed\n")
	here.repo.Commit("pushed")
	here.repo.Git("push", "-q", "origin", "main")
	here.repo.Write("b.txt", "B\n")
	id, sent := here.send(there, here.repo.Dir, nil)
	if sent.Commits != 0 {
		t.Errorf("the package counts %d commits, want none", sent.Commits)
	}
	if got := there.open(id, nil); read(t, got.Folder, "pushed.txt") != "pushed\n" {
		t.Error("the commit pushed isn't there")
	}

	// A commit the remote had once and has no more.
	here.repo.Commit("dropped")
	here.repo.Git("update-ref", "refs/remotes/origin/gone", "HEAD")
	id, _ = here.send(there, here.repo.Dir, nil)
	before := state(t, there.repo)
	refused := there.Owner().Call("moves.open", params{"id": id, "folder": there.repo.Dir, "chat": nytetest.NewID("chat")})
	refused.AssertCode(api.CodeConflict)
	if said := refused.Err().Message; !strings.Contains(said, "Push the branch first") {
		t.Errorf("it was refused with %q", said)
	}
	if after := state(t, there.repo); after != before {
		t.Errorf("a refused package changed the repository from\n%s\nto\n%s", before, after)
	}
}

func TestARepositoryWithoutARemoteGoesWhole(t *testing.T) {
	t.Parallel()
	here, there := macs(t)
	here.repo.Git("remote", "remove", "origin")
	here.Owner().Call("moves.remote", params{"folder": here.repo.Dir}).JSON().Missing("remote")
	here.repo.Write("b.txt", "B\n")
	id, sent := here.send(there, here.repo.Dir, nil)
	if sent.Remote != "" || sent.Commits != 1 {
		t.Errorf("the package answered %+v", sent)
	}
	tree := gittest.At(t, there.open(id, nil).Folder)
	tree.Write("a.txt", "A\n")
	back, _ := there.send(here, tree.Dir, nil)
	if got := here.land(back); got.Files != 1 || got.Mixed {
		t.Errorf("it landed as %+v", got)
	}
}

func TestWhatWasMadeFromTheRemoteAloneComesBackToo(t *testing.T) {
	t.Parallel()
	here, there := macs(t)
	here.repo.Write("app/main.txt", strings.Replace(lines, "one", "B", 1))
	there.repo.Write("app/main.txt", strings.Replace(lines, "nine", "A", 1))
	there.repo.Commit("A")
	there.repo.Write("more.txt", "A\n")
	id, _ := there.send(here, there.repo.Dir, nil)
	got := here.land(id)
	if got.Mixed || got.Files != 2 || git(here.repo, "rev-list", "--count", "main.."+got.Branch) != "2" {
		t.Errorf("it landed as %+v", got)
	}
	if put := here.apply(id); put.Kind != "applied" || read(t, here.repo.Dir, "app/main.txt") != strings.NewReplacer("one", "B", "nine", "A").Replace(lines) {
		t.Errorf("it applied as %+v", put)
	}
	here.repo.Git("branch", "taken")
	here.Owner().Call("moves.land", params{"id": id, "folder": here.repo.Dir, "branch": "taken"}).AssertCode(api.CodeConflict)
}

func TestAPackageThatCannotOpenLeavesNothing(t *testing.T) {
	t.Parallel()
	here, there := macs(t)
	here.repo.Write("b.txt", "B\n")
	folder := filepath.Join(here.repo.Dir, "app")
	from := talk(t, here, folder, nil)
	id, _ := here.send(there, folder, params{"chat": from})
	there.repo.Git("branch", "taken")
	used := nytetest.NewID("chat")
	there.Owner().Call("chats.create", params{"id": used, "folder": there.repo.Dir}).AssertOK()
	before := state(t, there.repo)

	for _, asked := range []params{{"branch": "taken"}, {"branch": "-x"}, {"chat": used}} {
		all := params{"id": id, "folder": there.repo.Dir, "chat": nytetest.NewID("chat")}
		maps.Copy(all, asked)
		there.Owner().Call("moves.open", all).AssertCode(api.CodeConflict)
		if after := state(t, there.repo); after != before {
			t.Errorf("opening with %v changed the repository from\n%s\nto\n%s", asked, before, after)
		}
	}
	if left, err := os.ReadDir(filepath.Join(there.Home(), "workspace", "worktrees")); err != nil && !os.IsNotExist(err) || len(left) > 0 {
		t.Errorf("the folder of work trees holds %v, %v", left, err)
	}
	if status, answer := there.request(http.MethodPut, id, strings.NewReader("no package")); status != http.StatusNoContent {
		t.Errorf("the upload answered %d %s", status, answer)
	}
	there.Owner().Call("moves.open", params{"id": id, "folder": there.repo.Dir, "chat": nytetest.NewID("chat")}).AssertCode(api.CodeConflict)
}

var png = []byte("\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR\x00\x00\x00\x01\x00\x00\x00\x01")

// talk makes a chat with one message, sent with files, and what its agent did.
func talk(t *testing.T, m *mac, folder string, files []params) string {
	t.Helper()
	m.Engine().Call("engine.publish", params{"providers": []params{{"id": "p", "name": "P", "configured": true, "sign_in": []params{}, "accounts": []params{}, "models": []params{{"id": "m", "name": "M"}}}}}).AssertOK()
	chat := nytetest.NewID("chat")
	m.Owner().Call("chats.create", params{"id": chat, "folder": folder, "title": "Make A", "model": params{"provider": "p", "id": "m"}}).AssertOK()
	m.Owner().Call("chats.send", params{"chat": chat, "id": nytetest.NewID("entry"), "text": "look", "files": files}).AssertOK()
	run := enginetest.New(m.App).Claim()
	run.Append(enginetest.Text("on it"), enginetest.ToolCall("call-1", "bash", params{"command": "make"})).AssertOK()
	run.Respond("call-1", strings.Repeat("output\n", 20_000))
	run.Reply("done")
	run.Finish()
	return chat
}

func TestAChatGoesAlongWithItsImages(t *testing.T) {
	t.Parallel()
	here, there := macs(t)
	upload := func(chat string) string {
		req, err := http.NewRequestWithContext(t.Context(), http.MethodPut, "http://nyte/api/attachments?"+url.Values{"chat": {chat}, "id": {uuid.New().String()}, "name": {"shot.png"}}.Encode(), bytes.NewReader(png))
		must(t, err)
		res, err := here.http.Do(req)
		must(t, err)
		defer res.Body.Close()
		body, err := io.ReadAll(res.Body)
		must(t, err)
		return nytetest.NewJSON(t, "the upload", body).String("path")
	}
	shot := upload(nytetest.NewID("chat"))
	here.repo.Write("notes.txt", "notes\n")
	from := talk(t, here, here.repo.Dir, []params{{"path": shot}, {"path": "notes.txt"}})

	id, _ := here.send(there, here.repo.Dir, params{"chat": from})
	chat := nytetest.NewID("chat")
	got := there.open(id, params{"chat": chat})
	if !got.Chat || there.open(id, params{"chat": chat}) != got {
		t.Fatalf("the package opened as %+v, want a chat, and the same again", got)
	}
	there.Owner().Call("chats.read", params{"chat": chat}).JSON().
		Equals("chat.title", "Make A").Equals("chat.folder", got.Folder).
		Equals("chat.model", params{"provider": "p", "id": "m"})

	// An engine with no session for the chat gets all of it with its next run.
	there.Owner().Call("chats.send", params{"chat": chat, "id": nytetest.NewID("entry"), "text": "go on"}).AssertOK()
	run := enginetest.New(there.App).Claim()
	history := run.Decode[[]chats.Entry]("history")
	var roles []string
	for _, entry := range history {
		roles = append(roles, string(entry.Message.Role))
	}
	if !slices.Equal(roles, []string{"user", "assistant", "tool", "assistant", "user"}) {
		t.Fatalf("the history has %v", roles)
	}
	said := history[0].Message.Parts
	if len(said) != 3 || said[0].Text != "look" || said[2].Type != "text" || !strings.Contains(said[2].Text, "notes.txt") || strings.Contains(said[2].Text, here.repo.Dir) {
		t.Fatalf("the first message reads %+v", said)
	}
	image := said[1].Path
	if !strings.HasPrefix(image, filepath.Join(there.Home(), "attachments", chat)) || read(t, image) != string(png) {
		t.Errorf("the image is at %s", image)
	}
	run.Call("runs.attachment", params{"path": image}).JSON().Equals("mime", "image/png")
	output := history[2].Message.Parts
	if len(output) != 2 || !strings.Contains(output[0].Text, output[1].Path) || strings.Contains(output[0].Text, here.Home()) || len(read(t, output[1].Path)) != 140_000 {
		t.Errorf("the tool's result has %d parts and ends with %q", len(output), output[0].Text[len(output[0].Text)-300:])
	}
	run.Finish()
}

func TestAChatIsMadeWithoutAModelTheOtherMachineLacks(t *testing.T) {
	t.Parallel()
	here, there := macs(t)
	from := talk(t, here, here.repo.Dir, nil)
	there.Engine().Call("engine.publish", params{"providers": []params{{"id": "q", "name": "Q", "configured": true, "sign_in": []params{}, "accounts": []params{}, "models": []params{{"id": "n", "name": "N"}}}}}).AssertOK()
	id, _ := here.send(there, here.repo.Dir, params{"chat": from})
	chat := nytetest.NewID("chat")
	there.open(id, params{"chat": chat})
	there.Owner().Call("chats.read", params{"chat": chat}).JSON().Equals("chat.title", "Make A").Missing("chat.model")
}

func TestAFolderInTheMiddleOfSomethingIsNotPacked(t *testing.T) {
	t.Parallel()
	here, _ := macs(t)
	pack := func(folder string, more params) *nytetest.Result {
		asked := params{"id": uuid.New().String(), "folder": folder}
		maps.Copy(asked, more)
		return here.Owner().Call("moves.pack", asked)
	}
	chat := nytetest.NewID("chat")
	here.Owner().Call("chats.create", params{"id": chat, "folder": here.repo.Dir}).AssertOK()
	here.Owner().Call("chats.send", params{"chat": chat, "id": nytetest.NewID("entry"), "text": "work"}).AssertOK()
	pack(here.repo.Dir, params{"chat": chat}).AssertCode(api.CodeConflict)

	repo := here.repo
	repo.Git("switch", "-q", "-c", "side")
	repo.Write("app/main.txt", "side\n")
	repo.Commit("side")
	repo.Git("switch", "-q", "main")
	repo.Write("app/main.txt", "main\n")
	repo.Commit("main")
	if _, err := repo.Try("merge", "side"); err == nil {
		t.Fatal("the merge had no conflict")
	}
	pack(repo.Dir, nil).AssertCode(api.CodeConflict)
	pack(gittest.New(t).Dir, nil).AssertCode(api.CodeConflict)
	pack(t.TempDir(), nil).AssertCode(api.CodeNotFound)
	pack(repo.Dir, params{"id": "../x"}).AssertCode(api.CodeBadRequest)
}

func TestWorkOverTheLimitIsRefused(t *testing.T) {
	t.Parallel()
	here, _ := macs(t)
	files := workspace.New(t.TempDir(), nil)
	t.Cleanup(func() { _ = files.Close() })
	if _, err := files.Pack(t.Context(), here.repo.Dir, filepath.Join(t.TempDir(), "bundle"), 100); !errors.Is(err, workspace.ErrTooLarge) {
		t.Errorf("a bundle over the limit answered %v", err)
	}
}

func TestMatchFindsTheRepositoryByAnyOfItsAddresses(t *testing.T) {
	t.Parallel()
	owner := nytetest.New(t).Owner()
	add := func(folder string) {
		owner.Call("workspaces.add", params{"id": nytetest.NewID("workspace"), "path": folder}).AssertOK()
	}
	with := func(remote, address string) *gittest.Repo {
		repo := gittest.New(t)
		repo.Write("app/x", "x\n")
		repo.Commit("start")
		repo.Git("remote", "add", remote, address)
		return repo
	}
	fork := with("upstream", "https://github.com/o/r")
	other := with("origin", "git@github.com:o/other.git")
	ours := with("origin", "git@github.com:O/r.git")
	add(fork.Dir)
	add(filepath.Join(ours.Dir, "app"))
	add(other.Dir)
	add(ours.Dir)
	add(t.TempDir())

	want := []string{ours.Dir, filepath.Join(ours.Dir, "app"), fork.Dir}
	for _, address := range []string{"git@github.com:o/r.git", "ssh://git@github.com/o/r", "ssh://git@github.com:22/o/r.git", "https://github.com/o/r.git/", "https://user:token@GitHub.com/o/r"} {
		if got := owner.Call("moves.match", params{"remote": address}).Decode[[]string]("folders"); !slices.Equal(got, want) {
			t.Errorf("%s matches %v, want %v", address, got, want)
		}
	}
	owner.Call("moves.match", params{"remote": "https://github.com/o/none"}).JSON().Count("folders", 0)
	owner.Call("moves.match", params{"remote": ""}).AssertCode(api.CodeBadRequest)

	secret := with("origin", "https://ada:token@example.com/o/r.git")
	owner.Call("moves.remote", params{"folder": secret.Dir}).JSON().Equals("remote", "https://example.com/o/r.git")
	owner.Call("moves.remote", params{"folder": ours.Dir}).JSON().Equals("remote", "git@github.com:O/r.git")
	owner.Call("moves.remote", params{"folder": fork.Dir}).JSON().Equals("remote", "https://github.com/o/r")
}

func TestTheRouteTakesOnlyTheOwnerAndAPackagesID(t *testing.T) {
	t.Parallel()
	here, _ := macs(t)
	server := here.Server()
	stranger := connections.NewHandler(t.Context(), server.API, slog.New(slog.DiscardHandler), func(*http.Request, uint64) (api.Caller, error) {
		return api.Stranger{Device: &api.Device{Key: "k", Name: "stranger"}}, nil
	}, server.Routes)
	id := uuid.New().String()
	for _, method := range []string{http.MethodGet, http.MethodPut} {
		answer := httptest.NewRecorder()
		stranger.ServeHTTP(answer, httptest.NewRequestWithContext(t.Context(), method, "/api/moves?id="+id, strings.NewReader("x")))
		if answer.Code != http.StatusForbidden || !strings.Contains(answer.Body.String(), `"denied"`) {
			t.Errorf("%s by a stranger answered %d %s", method, answer.Code, answer.Body)
		}
		if status, said := here.request(method, "../"+id, nil); status != http.StatusBadRequest {
			t.Errorf("%s of a path answered %d %s", method, status, said)
		}
	}
	if status, said := here.request(http.MethodGet, id, nil); status != http.StatusNotFound || !strings.Contains(string(said), `"not_found"`) {
		t.Errorf("a package that isn't there answered %d %s", status, said)
	}
}

func TestAPackageAndItsRefsGoAfterADay(t *testing.T) {
	t.Parallel()
	here, there, tree, _ := away(t)
	tree.Write("a.txt", "A\n")
	id, _ := there.send(here, tree.Dir, nil)
	branch := here.land(id).Branch
	if refs := git(here.repo, "for-each-ref", "refs/nyte/moves/"+id); refs == "" {
		t.Error("the package has no refs once it landed")
	}
	maintain := func() {
		t.Helper()
		_, err := here.Server().Maintain(t.Context())
		must(t, err)
	}
	maintain()
	here.apply(id)

	old := time.Now().Add(-25 * time.Hour)
	must(t, os.Chtimes(filepath.Join(here.Home(), "moves", id+".tar"), old, old))
	maintain()
	if refs := git(here.repo, "for-each-ref", "refs/nyte"); refs != "" {
		t.Errorf("an expired package has the refs\n%s", refs)
	}
	here.repo.Git("rev-parse", "--verify", branch)
	here.Owner().Call("moves.apply", params{"id": id, "folder": here.repo.Dir}).AssertCode(api.CodeNotFound)
	git(tree, "rev-parse", "--verify", "refs/worktree/nyte/arrived")
}
