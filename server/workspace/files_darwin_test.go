package workspace_test

import (
	"bufio"
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"maps"
	"math/rand/v2"
	"net"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"syscall"
	"testing"
	"time"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/client"
	"github.com/interfaces-lab/nyte/server/internal/gittest"
	"github.com/interfaces-lab/nyte/server/internal/nytetest"
	"github.com/interfaces-lab/nyte/server/workspace"
)

func onDisk(t *testing.T, dir string, r *gittest.Repo) (files, ignored []string) {
	t.Helper()

	skipped := map[string]bool{}

	if r != nil {
		for record := range strings.SplitSeq(string(r.Git("status", "--porcelain", "-z", "--ignored=matching", "--untracked-files=all")), "\x00") {
			if listed, ok := strings.CutPrefix(record, "!! "); ok {
				ignored, skipped[listed] = append(ignored, listed), true
			}
		}
	}

	err := filepath.WalkDir(dir, func(full string, entry fs.DirEntry, err error) error {
		listed, _ := filepath.Rel(dir, full)

		switch {
		case err != nil:
			return err
		case listed == ".":
			return nil
		case entry.Name() == ".git" || skipped[listed+"/"]:
			return filepath.SkipDir
		case entry.IsDir():
			files = append(files, listed+"/")
		case !skipped[listed]:
			files = append(files, listed)
		}

		return nil
	})
	if err != nil {
		t.Fatal(err)
	}

	slices.Sort(files)
	slices.Sort(ignored)

	return files, ignored
}

func TestTheListingFollowsRandomChanges(t *testing.T) {
	t.Parallel()

	random := uint64(time.Now().UnixNano())

	if replay, err := strconv.ParseUint(os.Getenv("NYTE_WALK_SEED"), 10, 64); err == nil {
		random = replay
	}

	server := nytetest.New(t).Owner()

	walk := func(t *testing.T, seed uint64, dir string, r *gittest.Repo) {
		t.Helper()

		random := rand.New(rand.NewPCG(seed, seed))
		names := []string{"a.txt", "b.log", "d", "d/a.txt", "d/b.log", "d/e", "d/e/a.txt", "f", "f/g", "f/g/b.txt", "out", "out/x.js", "out/deep/y.js"}
		pick := func() string { return names[random.IntN(len(names))] }
		full := func(name string) string { return filepath.Join(dir, name) }

		changes := []struct {
			weight int
			make   func() string
		}{
			{5, func() string {
				name := pick()
				_ = os.MkdirAll(filepath.Dir(full(name)), 0o755)
				_ = os.WriteFile(full(name), []byte(strconv.Itoa(random.IntN(3))), 0o644)

				return "write " + name
			}},
			{2, func() string {
				name := pick()
				_ = os.MkdirAll(full(name), 0o755)

				return "mkdir " + name
			}},
			{2, func() string {
				name := pick()
				_ = os.Remove(full(name))

				return "rm " + name
			}},
			{1, func() string {
				name := pick()
				_ = os.RemoveAll(full(name))

				return "rm -r " + name
			}},
			{2, func() string {
				from, to := pick(), pick()
				_ = os.Rename(full(from), full(to))

				return "mv " + from + " " + to
			}},
			{1, func() string {
				name := pick()
				_ = os.Symlink("a.txt", full(name))

				return "ln -s a.txt " + name
			}},
			{1, func() string {
				rules := slices.DeleteFunc([]string{"*.log", "out/", "f/g/", "d/e/a.txt"}, func(string) bool { return random.IntN(2) == 0 })
				_ = os.WriteFile(full(".gitignore"), []byte(strings.Join(rules, "\n")+"\n"), 0o644)

				return "ignore " + strings.Join(rules, " ")
			}},
		}

		if r != nil {
			changes = append(changes, struct {
				weight int
				make   func() string
			}{1, func() string {
				name := pick()
				_, _ = r.Try("add", "-f", "--", name)

				return "git add -f " + name
			}}, struct {
				weight int
				make   func() string
			}{1, func() string {
				name := pick()
				_, _ = r.Try("rm", "--cached", "-r", "-q", "--", name)

				return "git rm --cached " + name
			}})
		}

		var weighted []func() string

		for _, change := range changes {
			for range change.weight {
				weighted = append(weighted, change.make)
			}
		}

		for batch := range 150 {
			var done []string

			for range 1 + random.IntN(4) {
				done = append(done, weighted[random.IntN(len(weighted))]())
			}

			got := server.First("files.watch", params{"folder": dir}).Decode[workspace.FilesChange]("")
			files, ignored := onDisk(t, dir, r)

			if !slices.Equal(got.Files, files) || !slices.Equal(got.Ignored, ignored) {
				t.Fatalf("seed %d, batch %d, after\n%s\nfiles.watch began with\n%q\nignoring\n%q\nthe disk has\n%q\nignoring\n%q", seed, batch, strings.Join(done, "\n"), got.Files, got.Ignored, files, ignored)
			}
		}
	}

	for name, seed := range map[string]uint64{
		"random": random,
		// A folder made way for a link to where it went.
		"a link in a folder's place": 1798278707244737000,
	} {
		t.Run(name+" in a repository", func(t *testing.T) {
			t.Parallel()

			r := gittest.New(t)
			walk(t, seed, r.Dir, r)
		})

		t.Run(name+" in no repository", func(t *testing.T) {
			t.Parallel()

			walk(t, seed, realTempDir(t), nil)
		})
	}
}

func TestAPathIsListedAsWhatItIsNow(t *testing.T) {
	t.Parallel()

	write := func(path string) error {
		return errors.Join(os.MkdirAll(filepath.Dir(path), 0o755), os.WriteFile(path, []byte("text"), 0o644))
	}
	kinds := map[string]struct {
		make   func(at string) error
		listed []string
	}{
		"nothing":                                {func(string) error { return nil }, nil},
		"a file":                                 {write, []string{"at"}},
		"a folder":                               {func(at string) error { return write(filepath.Join(at, "deep", "a.txt")) }, []string{"at/", "at/deep/", "at/deep/a.txt"}},
		"a link to a file":                       {func(at string) error { return os.Symlink("../same/deep/a.txt", at) }, []string{"at"}},
		"a link to a folder like the one before": {func(at string) error { return os.Symlink("../same", at) }, []string{"at"}},
		"a named pipe":                           {func(at string) error { return syscall.Mkfifo(at, 0o600) }, nil},
	}
	server := nytetest.New(t).Owner()

	for was, before := range kinds {
		for is, after := range kinds {
			t.Run(was+" then "+is, func(t *testing.T) {
				t.Parallel()

				root := realTempDir(t)
				dir, at := filepath.Join(root, "in"), filepath.Join(root, "in", "at")
				lists := func(what string, want []string) {
					t.Helper()
					var got []string
					for _, path := range server.First("files.watch", params{"folder": root}).Decode[[]string]("files") {
						if name, ok := strings.CutPrefix(path, "in/"); ok && name != "" {
							got = append(got, name)
						}
					}
					if !slices.Equal(got, want) {
						t.Errorf("%s is listed as %q, want %q", what, got, want)
					}
				}

				if err := errors.Join(os.Mkdir(dir, 0o755), write(filepath.Join(root, "same", "deep", "a.txt"))); err != nil {
					t.Fatal(err)
				}
				lists("nothing yet", nil)
				if err := before.make(at); err != nil {
					t.Fatal(err)
				}
				lists(was, before.listed)

				// A change inside what goes, in the same batch as its going.
				if was == "a folder" {
					if err := write(filepath.Join(at, "deep", "a.txt")); err != nil {
						t.Fatal(err)
					}
				}
				if err := errors.Join(os.RemoveAll(at), after.make(at)); err != nil {
					t.Fatal(err)
				}
				lists(was+" that became "+is, after.listed)
			})
		}
	}
}

func TestFilesAreWrittenOnlyOverWhatWasRead(t *testing.T) {
	bin, trashed := t.TempDir(), t.TempDir()

	if err := os.WriteFile(filepath.Join(bin, "trash"), []byte("#!/bin/sh\nexec mv \"$@\" "+trashed+"\n"), 0o755); err != nil {
		t.Fatal(err)
	}

	t.Setenv("PATH", bin+string(os.PathListSeparator)+os.Getenv("PATH"))

	r := gittest.New(t)
	r.Write("kept.txt", "kept\n")
	r.Commit("first")

	server := nytetest.New(t).Owner()
	events := server.Watch("files.watch", params{"folder": r.Dir})
	seen := func(what string, cursor workspace.Cursor, want ...string) {
		t.Helper()
		event := events.Until(func(*nytetest.JSON) bool {
			return slices.Equal(server.First("files.watch", params{"folder": r.Dir}).Decode[[]string]("files"), want)
		})
		if got := event.Decode[workspace.Cursor]("cursor"); got > cursor {
			t.Errorf("the event with %s has the cursor %d, after %d, which the write answered", what, got, cursor)
		}
	}

	type written struct {
		Cursor  workspace.Cursor `json:"cursor"`
		Version string           `json:"version"`
	}

	seen("the first listing", ^workspace.Cursor(0), "kept.txt")

	wrote := server.Call("files.write", params{"folder": r.Dir, "path": "src/new.txt", "text": "one\r\n", "expect": "absent"}).Decode[written]("")
	seen("the new file and its folder", wrote.Cursor, "kept.txt", "src/", "src/new.txt")

	read := server.Call("files.read", params{"folder": r.Dir, "path": "src/new.txt"}).Decode[workspace.Content]("")
	if read.Text != "one\r\n" || read.Version != wrote.Version || read.Size != 5 {
		t.Errorf("files.read answered %+v, want the text as written with the version %s", read, wrote.Version)
	}

	for what, input := range map[string]params{
		"a file that must be absent and isn't":  {"folder": r.Dir, "path": "src/new.txt", "text": "two", "expect": "absent"},
		"a file with an older version":          {"folder": r.Dir, "path": "src/new.txt", "text": "two", "expect": strings.Repeat("0", 32)},
		"a file that is gone since it was read": {"folder": r.Dir, "path": "src/gone.txt", "text": "two", "expect": wrote.Version},
	} {
		t.Log(what)
		server.Call("files.write", input).AssertCode(api.CodeConflict)
	}

	if err := os.Symlink(t.TempDir(), filepath.Join(r.Dir, "link")); err != nil {
		t.Fatal(err)
	}

	for what, input := range map[string]params{
		"a path above the folder":      {"folder": r.Dir, "path": "../out.txt", "text": "out"},
		"a path through a link out":    {"folder": r.Dir, "path": "link/out.txt", "text": "out"},
		"a folder that isn't absolute": {"folder": "relative", "path": "out.txt", "text": "out"},
	} {
		t.Log(what)
		server.Call("files.write", input).AssertCode(api.CodeBadRequest)
	}

	if err := os.Chtimes(filepath.Join(r.Dir, "src", "new.txt"), time.Now(), time.Now().Add(time.Hour)); err != nil {
		t.Fatal(err)
	}

	bytes := []byte{0, 1, 2, 0xff}
	saved := server.Call("files.write", params{"folder": r.Dir, "path": "src/new.txt", "base64": base64.StdEncoding.EncodeToString(bytes), "expect": wrote.Version}).Decode[written]("")

	if got, err := os.ReadFile(filepath.Join(r.Dir, "src", "new.txt")); err != nil || !slices.Equal(got, bytes) {
		t.Errorf("after a write of bytes the file holds %v (%v), want %v", got, err, bytes)
	}

	if read := server.Call("files.read", params{"folder": r.Dir, "path": "src/new.txt"}).Decode[workspace.Content](""); !read.Binary || read.Text != "" || read.Version != saved.Version {
		t.Errorf("files.read of bytes answered %+v, want binary with the version %s", read, saved.Version)
	}

	if read := server.Call("files.read", params{"folder": r.Dir, "path": "src/new.txt", "base64": true}).Decode[workspace.Content](""); read.Base64 != base64.StdEncoding.EncodeToString(bytes) {
		t.Errorf("files.read with base64 answered %+v, want the bytes", read)
	}

	if err := syscall.Mkfifo(filepath.Join(r.Dir, "pipe"), 0o600); err != nil {
		t.Fatal(err)
	}
	server.Call("files.read", params{"folder": r.Dir, "path": "pipe"}).AssertCode(api.CodeBadRequest)
	if err := os.Remove(filepath.Join(r.Dir, "pipe")); err != nil {
		t.Fatal(err)
	}

	server.Call("files.move", params{"folder": r.Dir, "from": "src/new.txt", "to": "kept.txt"}).AssertCode(api.CodeConflict)

	moved := server.Call("files.move", params{"folder": r.Dir, "from": "src", "to": "lib/src"}).Decode[written]("")
	seen("the folder moved", moved.Cursor, "kept.txt", "lib/", "lib/src/", "lib/src/new.txt", "link")

	folder := server.Call("files.mkdir", params{"folder": r.Dir, "path": "empty/inside"}).Decode[written]("")
	seen("the empty folders", folder.Cursor, "empty/", "empty/inside/", "kept.txt", "lib/", "lib/src/", "lib/src/new.txt", "link")

	gone := server.Call("files.remove", params{"folder": r.Dir, "paths": []string{"lib", "kept.txt"}}).Decode[written]("")
	seen("the removed files gone", gone.Cursor, "empty/", "empty/inside/", "link")

	if left, err := os.ReadDir(trashed); err != nil || len(left) != 2 {
		t.Errorf("the trash holds %v (%v), want lib and kept.txt", left, err)
	}
}

func TestARemovalSaysInItsOwnWordsWhatStayed(t *testing.T) {
	bin, trashed := t.TempDir(), t.TempDir()
	fake := func(tool, script string) {
		t.Helper()
		if err := os.WriteFile(filepath.Join(bin, tool), []byte("#!/bin/sh\n"+script+"\n"), 0o755); err != nil {
			t.Fatal(err)
		}
	}
	r := gittest.New(t)
	r.Write("a.txt", "a\n")
	r.Write("b.txt", "b\n")
	r.Write("held/c.txt", "c\n")
	server := nytetest.New(t).Owner()
	server.Call("git.status", params{"folder": r.Dir}).AssertOK()
	// Without /usr/bin, whose trash and osascript would reach the real Trash.
	t.Setenv("PATH", bin+string(os.PathListSeparator)+"/bin")

	remove := func(paths ...string) *nytetest.Result {
		return server.Call("files.remove", params{"folder": r.Dir, "paths": paths})
	}
	refused := func(want string, paths ...string) {
		t.Helper()
		if said := remove(paths...).AssertCode(api.CodeConflict).Err().Message; said != want {
			t.Errorf("removing %q was refused with %q, want %q", paths, said, want)
		}
	}

	refused("this system has no Trash that Nyte can move files to", "a.txt")

	fake("osascript", "shift 4\nexec mv \"$@\" '"+trashed+"'")
	remove("a.txt").AssertOK()
	if _, err := os.Stat(filepath.Join(trashed, "a.txt")); err != nil {
		t.Errorf("without a trash command a.txt isn't in the trash: %v", err)
	}

	fake("trash", "echo 'trash[7:9] # Error Domain=NSCocoaErrorDomain Code=513'\nmv \"$@\" '"+trashed+"' || exit 5")
	held := filepath.Join(r.Dir, "held")
	if err := os.Chmod(held, 0o555); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = os.Chmod(held, 0o755) })
	refused("you don't have permission to change the folder held, which holds c.txt", "held/c.txt")

	fake("trash", "exit 5")
	refused("the system didn't move b.txt to the Trash", "b.txt")
}

func TestAWriteToAPathThatNamesAFolderMakesNothing(t *testing.T) {
	t.Parallel()
	dir := realTempDir(t)
	server := nytetest.New(t).Owner()
	server.Call("files.write", params{"folder": dir, "path": "notes/", "text": "", "expect": "absent"}).AssertCode(api.CodeBadRequest)
	if _, err := os.Stat(filepath.Join(dir, "notes")); !errors.Is(err, fs.ErrNotExist) {
		t.Errorf("a refused write left the folder notes: %v", err)
	}
}

func TestACopyLeavesOutANamedPipeAndKeepsReadOnlyFolders(t *testing.T) {
	t.Parallel()
	dir := realTempDir(t)
	full := func(name string) string { return filepath.Join(dir, name) }
	if err := os.MkdirAll(full("src/held/deep"), 0o755); err != nil {
		t.Fatal(err)
	}
	for _, name := range []string{"src/a.txt", "src/held/b.txt", "src/held/deep/c.txt"} {
		if err := os.WriteFile(full(name), []byte(name), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	if err := syscall.Mkfifo(full("src/pipe"), 0o600); err != nil {
		t.Fatal(err)
	}
	held := []string{"src/held/deep", "src/held", "copy/held/deep", "copy/held"}
	for _, name := range held[:2] {
		if err := os.Chmod(full(name), 0o555); err != nil {
			t.Fatal(err)
		}
	}
	t.Cleanup(func() {
		for _, name := range slices.Backward(held) {
			_ = os.Chmod(full(name), 0o755)
		}
	})
	server := nytetest.New(t).Owner()

	server.Call("files.copy", params{"folder": dir, "from": "src", "to": "copy"}).AssertOK()
	for _, name := range []string{"a.txt", "held/b.txt", "held/deep/c.txt"} {
		if got, err := os.ReadFile(full("copy/" + name)); err != nil || string(got) != "src/"+name {
			t.Errorf("copy/%s holds %q (%v), want src/%s", name, got, err, name)
		}
	}
	if _, err := os.Lstat(full("copy/pipe")); !errors.Is(err, fs.ErrNotExist) {
		t.Errorf("the copy has the pipe (%v), want it left out", err)
	}
	for _, name := range held[2:] {
		if info, err := os.Stat(full(name)); err != nil || info.Mode().Perm() != 0o555 {
			t.Errorf("%s has the mode %v (%v), want 0555 as in what it was copied from", name, info.Mode().Perm(), err)
		}
	}

	server.Call("files.copy", params{"folder": dir, "from": "src/pipe", "to": "pipe"}).AssertCode(api.CodeBadRequest)
	server.Call("files.write", params{"folder": dir, "path": "src/pipe", "text": "x", "expect": strings.Repeat("0", 32)}).AssertCode(api.CodeBadRequest)
	server.Call("files.write", params{"folder": dir, "path": "after.txt", "text": "x"}).AssertOK()
}

func TestAMoveOntoAnotherLinkToTheSameFileIsAConflict(t *testing.T) {
	t.Parallel()
	dir := realTempDir(t)
	if err := os.WriteFile(filepath.Join(dir, "a.txt"), []byte("a"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.Link(filepath.Join(dir, "a.txt"), filepath.Join(dir, "b.txt")); err != nil {
		t.Fatal(err)
	}
	server := nytetest.New(t).Owner()

	server.Call("files.move", params{"folder": dir, "from": "a.txt", "to": "b.txt"}).AssertCode(api.CodeConflict)
	server.Call("files.move", params{"folder": dir, "from": "a.txt", "to": "A.txt"}).AssertOK()
	entries, err := os.ReadDir(dir)
	if err != nil || len(entries) != 2 || entries[0].Name() != "A.txt" {
		t.Errorf("after the move to A.txt the folder holds %v (%v), want A.txt and b.txt", entries, err)
	}
}

func TestASearchGoesOnWithoutWhatItCannotRead(t *testing.T) {
	r := gittest.New(t)
	r.Write("a.txt", "needle\n")
	r.Write("held/b.txt", "needle\n")
	server := nytetest.New(t).Owner()
	server.Call("git.status", params{"folder": r.Dir}).AssertOK()
	held := filepath.Join(r.Dir, "held")
	if err := os.Chmod(held, 0); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = os.Chmod(held, 0o755) })

	search := func(t *testing.T) {
		t.Helper()
		found := server.Watch("files.search", params{"folder": r.Dir, "query": "needle"})
		if got := found.Next().Decode[workspace.Found](""); got.Path != "a.txt" {
			t.Errorf("the search found %+v, want a.txt", got)
		}
		found.End().AssertOK()
		server.Watch("files.search", params{"folder": r.Dir, "query": "absent"}).End().AssertOK()
		server.Watch("files.search", params{"folder": r.Dir, "query": "(", "regex": true}).End().AssertCode(api.CodeBadRequest)
		if got, err := workspace.Mentioning(t.Context(), r.Dir, workspace.Mention{Text: "needle", WholeWord: true}); err != nil || !slices.Equal(got, []string{"a.txt"}) {
			t.Errorf("Mentioning found %q (%v), want a.txt", got, err)
		}
	}
	t.Run("ripgrep", func(t *testing.T) { //nolint:paralleltest // The git grep subtest takes ripgrep off PATH with t.Setenv.
		if _, err := exec.LookPath("rg"); err != nil {
			t.Skip("this machine has no ripgrep")
		}
		search(t)
	})
	t.Run("git grep", func(t *testing.T) {
		t.Setenv("PATH", t.TempDir())
		search(t)
	})
}

func TestACopyHoldsWhatItCameFromAndTakesNoPathThatIsTaken(t *testing.T) {
	t.Parallel()
	r := gittest.New(t)
	r.Write("notes.txt", "notes\n")
	r.Write("src/a.go", "package a\n")
	r.Write("src/deep/b.go", "package deep\n")
	r.Commit("first")

	if err := os.Chmod(filepath.Join(r.Dir, "src", "a.go"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink("a.go", filepath.Join(r.Dir, "src", "link.go")); err != nil {
		t.Fatal(err)
	}

	server := nytetest.New(t).Owner()
	events := server.Watch("files.watch", params{"folder": r.Dir})
	seen := func(what string, cursor workspace.Cursor, want ...string) {
		t.Helper()
		event := events.Until(func(*nytetest.JSON) bool {
			return slices.Equal(server.First("files.watch", params{"folder": r.Dir}).Decode[[]string]("files"), want)
		})
		if got := event.Decode[workspace.Cursor]("cursor"); got > cursor {
			t.Errorf("the event with %s has the cursor %d, after %d, which the copy answered", what, got, cursor)
		}
	}
	seen("the first listing", ^workspace.Cursor(0), "notes.txt", "src/", "src/a.go", "src/deep/", "src/deep/b.go", "src/link.go")

	file := server.Call("files.copy", params{"folder": r.Dir, "from": "notes.txt", "to": "kept/notes copy.txt"}).Decode[workspace.Cursor]("cursor")
	seen("the copied file and its folder", file, "kept/", "kept/notes copy.txt", "notes.txt", "src/", "src/a.go", "src/deep/", "src/deep/b.go", "src/link.go")

	folder := server.Call("files.copy", params{"folder": r.Dir, "from": "src", "to": "src copy"}).Decode[workspace.Cursor]("cursor")
	seen("the copied folder", folder, "kept/", "kept/notes copy.txt", "notes.txt", "src copy/", "src copy/a.go", "src copy/deep/", "src copy/deep/b.go", "src copy/link.go", "src/", "src/a.go", "src/deep/", "src/deep/b.go", "src/link.go")

	for path, want := range map[string]string{"kept/notes copy.txt": "notes\n", "src copy/a.go": "package a\n", "src copy/deep/b.go": "package deep\n"} {
		if got, err := os.ReadFile(filepath.Join(r.Dir, path)); err != nil || string(got) != want {
			t.Errorf("%s holds %q (%v), want %q", path, got, err, want)
		}
	}
	if info, err := os.Stat(filepath.Join(r.Dir, "src copy", "a.go")); err != nil || info.Mode().Perm() != 0o755 {
		t.Errorf("the copy of an executable file has the mode %v (%v), want 0755", info.Mode().Perm(), err)
	}
	if target, err := os.Readlink(filepath.Join(r.Dir, "src copy", "link.go")); err != nil || target != "a.go" {
		t.Errorf("the copy of a link points at %q (%v), want a link to a.go", target, err)
	}

	for what, input := range map[string]params{
		"a path that is taken":        {"folder": r.Dir, "from": "notes.txt", "to": "src/a.go"},
		"a folder copied into itself": {"folder": r.Dir, "from": "src", "to": "src/deep/src"},
	} {
		t.Log(what)
		server.Call("files.copy", input).AssertCode(api.CodeConflict)
	}
	server.Call("files.copy", params{"folder": r.Dir, "from": "gone.txt", "to": "here.txt"}).AssertCode(api.CodeNotFound)
	server.Call("files.copy", params{"folder": r.Dir, "from": "notes.txt", "to": "../out.txt"}).AssertCode(api.CodeBadRequest)

	if got, _ := onDisk(t, r.Dir, r); !slices.Equal(got, server.First("files.watch", params{"folder": r.Dir}).Decode[[]string]("files")) || slices.Contains(got, "src/deep/src/") || slices.Contains(got, "here.txt") {
		t.Errorf("after the refused copies the disk has %q, want nothing new", got)
	}
}

func TestSearchFindsTheSameWithEitherTool(t *testing.T) {
	r := gittest.New(t)
	r.Write(".gitignore", "ignored.txt\n")
	r.Write("a.txt", "nothing\nthe Needle is here\n")
	r.Write("dir/b.md", "😀 a needle after two units, and a needle again\n")
	r.Write(".hidden/c.txt", "needle in a hidden folder\n")
	r.Write("ignored.txt", "needle in an ignored file\n")
	r.Write("long.txt", strings.Repeat("x", 3000)+" needle\n")
	r.Commit("first")
	r.Write("untracked.txt", "needle\n")

	server := nytetest.New(t).Owner()

	type query struct {
		params params
		want   []workspace.Found
	}

	match := func(line, column int, text string) workspace.Match {
		return workspace.Match{Line: line, Column: column, Length: 6, Text: text}
	}

	queries := map[string]query{
		"text, whatever its case": {params{"query": "needle", "exclude": []string{"long.txt"}}, []workspace.Found{
			{Path: ".hidden/c.txt", Matches: []workspace.Match{match(1, 1, "needle in a hidden folder")}},
			{Path: "a.txt", Matches: []workspace.Match{match(2, 5, "the Needle is here")}},
			{Path: "dir/b.md", Matches: []workspace.Match{match(1, 6, "😀 a needle after two units, and a needle again"), match(1, 36, "😀 a needle after two units, and a needle again")}},
			{Path: "untracked.txt", Matches: []workspace.Match{match(1, 1, "needle")}},
		}},
		"text in its own case, in some files": {params{"query": "Needle", "case_sensitive": true, "include": []string{"*.txt"}}, []workspace.Found{
			{Path: "a.txt", Matches: []workspace.Match{match(2, 5, "the Needle is here")}},
		}},
		"whole words": {params{"query": "a", "whole_word": true, "include": []string{"*.md"}}, []workspace.Found{
			{Path: "dir/b.md", Matches: []workspace.Match{
				{Line: 1, Column: 4, Length: 1, Text: "😀 a needle after two units, and a needle again"},
				{Line: 1, Column: 34, Length: 1, Text: "😀 a needle after two units, and a needle again"},
			}},
		}},
		"a line too long to show": {params{"query": "needle", "include": []string{"long.txt"}}, []workspace.Found{
			{Path: "long.txt", Matches: []workspace.Match{match(1, 3002, strings.Repeat("x", 1000))}},
		}},
	}

	search := func(t *testing.T) {
		t.Helper()

		for what, query := range queries {
			query.params["folder"] = r.Dir

			search := server.Watch("files.search", query.params)
			got := make([]workspace.Found, len(query.want))
			for i := range got {
				got[i] = search.Next().Decode[workspace.Found]("")
			}
			search.End().AssertOK()
			search.AssertNoMore()
			slices.SortFunc(got, func(a, b workspace.Found) int { return strings.Compare(a.Path, b.Path) })

			if !slices.EqualFunc(got, query.want, func(a, b workspace.Found) bool { return a.Path == b.Path && slices.Equal(a.Matches, b.Matches) }) {
				t.Errorf("a search for %s found\n%+v\nwant\n%+v", what, got, query.want)
			}
		}
	}

	t.Run("ripgrep", func(t *testing.T) { //nolint:paralleltest // The git grep subtest takes ripgrep off PATH with t.Setenv.
		if _, err := exec.LookPath("rg"); err != nil {
			t.Skip("this machine has no ripgrep")
		}

		search(t)
	})

	t.Run("git grep", func(t *testing.T) {
		server.Call("git.status", params{"folder": r.Dir}).AssertOK()
		t.Setenv("PATH", t.TempDir())

		search(t)
	})
}

func TestAPatternFindsTheSameWithEitherTool(t *testing.T) {
	t.Setenv("LC_ALL", "C")
	r := gittest.New(t)
	r.Write("a.txt", "nothing\nabc café 12\n")

	server := nytetest.New(t).Owner()
	server.Call("git.status", params{"folder": r.Dir}).AssertOK()

	columns := map[string]int{
		`\d+`:       10,
		`\w+ \d`:    5,
		`\bcaf`:     5,
		`(?:caf)`:   5,
		`c.*?f`:     3,
		`[0-9]{2}$`: 10,
		`\sÉ|É\s`:   8,
	}

	search := func(t *testing.T) {
		t.Helper()

		for pattern, column := range columns {
			t.Log(pattern)
			search := server.Watch("files.search", params{"folder": r.Dir, "query": pattern, "regex": true})
			got := search.Next().Decode[workspace.Found]("")
			search.End().AssertOK()
			if got.Path != "a.txt" || len(got.Matches) != 1 || got.Matches[0].Line != 2 || got.Matches[0].Column != column {
				t.Errorf("a search for %s found %+v, want line 2 of a.txt at column %d", pattern, got, column)
			}
		}
		refused := server.Watch("files.search", params{"folder": r.Dir, "query": "(foo", "regex": true}).End().AssertCode(api.CodeBadRequest)
		if said := refused.Err().Message; said != "Invalid pattern" {
			t.Errorf("a pattern that isn't one was refused with %q, want Invalid pattern", said)
		}
	}
	t.Run("ripgrep", func(t *testing.T) { //nolint:paralleltest // Its parent sets LC_ALL with t.Setenv.
		if _, err := exec.LookPath("rg"); err != nil {
			t.Skip("this machine has no ripgrep")
		}
		search(t)
	})
	t.Run("git grep", func(t *testing.T) {
		t.Setenv("PATH", t.TempDir())
		search(t)
	})
}

func TestAFollowedFileIsSentWhenItHoldsSomethingElse(t *testing.T) {
	t.Parallel()

	dir := realTempDir(t)
	file := filepath.Join(dir, "a.txt")

	write := func(text string) {
		t.Helper()

		if err := os.WriteFile(file, []byte(text), 0o644); err != nil {
			t.Fatal(err)
		}
	}

	write("one\n")

	server := nytetest.New(t).Owner()

	until := func(events *nytetest.Stream, what string, wanted func(workspace.Content) bool, unwanted ...string) workspace.Content {
		t.Helper()
		return events.Until(func(j *nytetest.JSON) bool {
			event := j.Decode[workspace.Content]("")
			if slices.Contains(unwanted, event.Text) {
				t.Fatalf("waiting for %s, the follower was sent %q again", what, event.Text)
			}
			return wanted(event)
		}).Decode[workspace.Content]("")
	}

	holds := func(text string) func(workspace.Content) bool {
		return func(event workspace.Content) bool { return event.Text == text && event.Version != "" }
	}

	events := server.Watch("files.follow", params{"folder": dir, "path": "a.txt"})
	until(events, "the file as it is", holds("one\n"))

	write("one\n")

	if err := os.Chtimes(file, time.Now(), time.Now().Add(time.Hour)); err != nil {
		t.Fatal(err)
	}

	write("two\n")
	until(events, "the file after an edit", holds("two\n"), "one\n")

	if err := os.Remove(file); err != nil {
		t.Fatal(err)
	}

	until(events, "the file gone", func(event workspace.Content) bool { return event.Absent && event.Version == "absent" })

	write("three\n")
	back := until(events, "the file back", holds("three\n"))

	resumed := server.Watch("files.follow", params{"folder": dir, "path": "a.txt", "version": back.Version})

	write("four\n")
	until(resumed, "the file after the version held", holds("four\n"), "three\n")
}

func TestFileBytesAreServedOverHTTP(t *testing.T) {
	t.Parallel()

	dir := realTempDir(t)
	server := nytetest.New(t).Owner()

	local := &http.Client{Transport: &http.Transport{DialContext: func(ctx context.Context, _, _ string) (net.Conn, error) {
		return (&net.Dialer{}).DialContext(ctx, "unix", server.Socket())
	}}}

	request := func(method string, query url.Values, body []byte, header http.Header) (int, []byte) {
		t.Helper()

		query.Set("folder", dir)

		req, err := http.NewRequestWithContext(t.Context(), method, "http://nyte/api/files?"+query.Encode(), bytes.NewReader(body))
		if err != nil {
			t.Fatal(err)
		}

		req.Header = header

		res, err := local.Do(req)
		if err != nil {
			t.Fatal(err)
		}

		defer res.Body.Close()

		got, err := io.ReadAll(res.Body)
		if err != nil {
			t.Fatal(err)
		}

		return res.StatusCode, got
	}

	data := make([]byte, 9<<20)
	for i := range data {
		data[i] = byte(i * 7)
	}

	if err := syscall.Mkfifo(filepath.Join(dir, "pipe"), 0o600); err != nil {
		t.Fatal(err)
	}
	if status, answer := request(http.MethodGet, url.Values{"path": {"pipe"}}, nil, nil); status != http.StatusBadRequest {
		t.Errorf("a GET of a named pipe answered %d %s, want 400", status, answer)
	}

	sum := sha256.Sum256(data)

	status, answer := request(http.MethodPut, url.Values{"path": {"big/video.bin"}, "expect": {"absent"}}, data, nil)
	if want := `"version":"` + hex.EncodeToString(sum[:16]) + `"`; status != http.StatusOK || !strings.Contains(string(answer), want) {
		t.Fatalf("PUT answered %d %s, want 200 with %s", status, answer, want)
	}

	if onDisk, err := os.ReadFile(filepath.Join(dir, "big", "video.bin")); err != nil || !bytes.Equal(onDisk, data) {
		t.Fatalf("after PUT the file holds %d bytes (%v), want the %d sent", len(onDisk), err, len(data))
	}

	status, part := request(http.MethodGet, url.Values{"path": {"big/video.bin"}}, nil, http.Header{"Range": {"bytes=5000000-5000099"}})
	if status != http.StatusPartialContent || !bytes.Equal(part, data[5000000:5000100]) {
		t.Errorf("GET of a range answered %d with %d bytes, want 206 with those 100 bytes of the file", status, len(part))
	}

	if status, answer := request(http.MethodPut, url.Values{"path": {"big/video.bin"}, "expect": {"absent"}}, data, nil); status != http.StatusConflict {
		t.Errorf("PUT over a file that must be absent answered %d %s, want 409", status, answer)
	}

	if status, answer := request(http.MethodGet, url.Values{"path": {"none.bin"}}, nil, nil); status != http.StatusNotFound {
		t.Errorf("GET of no file answered %d %s, want 404", status, answer)
	}
}

func wholeLines(from, to int) params {
	return params{"start": params{"line": from, "character": 0}, "end": params{"line": to, "character": 0}}
}

func TestADocumentIsOneTextToEveryoneWhoHasItOpen(t *testing.T) {
	t.Parallel()

	dir := realTempDir(t)
	file := filepath.Join(dir, "notes.md")
	at := params{"folder": dir, "path": "notes.md"}

	with := func(more params) params {
		merged := maps.Clone(at)
		maps.Copy(merged, more)

		return merged
	}

	if err := os.WriteFile(file, []byte("one\ntwo 😀 smile\nthree\n"), 0o644); err != nil {
		t.Fatal(err)
	}

	server := nytetest.New(t).Owner()

	first, second := server.Watch("documents.open", at), server.Watch("documents.open", at)
	opened := first.Next().Missing("from").Decode[workspace.Opened]("")
	second.Next().Equals("text", opened.Text).Equals("version", opened.Version).Missing("from")

	if opened.Text != "one\ntwo 😀 smile\nthree\n" || opened.Dirty || opened.Conflict {
		t.Fatalf("a document opens as %+v, want the file's text, saved", opened)
	}

	grin := []params{{"range": params{"start": params{"line": 1, "character": 7}, "end": params{"line": 1, "character": 12}}, "text": "grin"}}
	changed := server.Call("documents.change", with(params{"version": opened.Version, "origin": "first", "changes": grin})).Decode[workspace.Revision]("")

	const edited = "one\ntwo 😀 grin\nthree\n"

	for _, stream := range []*nytetest.Stream{first, second} {
		stream.Next().Missing("text").Equals("from", opened.Version).Equals("version", changed.Version).Equals("edits", grin).Equals("origin", "first").Equals("dirty", true)
	}

	server.Call("documents.change", with(params{"version": opened.Version, "changes": []params{{"text": "late"}}})).AssertCode(api.CodeConflict)

	if now := server.Call("documents.read", at).Decode[workspace.Revision](""); now.Text != edited || now.Version != changed.Version {
		t.Errorf("after a change, documents.read answers %+v, want %q at version %d", now, edited, changed.Version)
	}

	server.Call("documents.save", at).AssertOK()
	second.Next().Equals("from", changed.Version).Equals("version", changed.Version).Missing("edits").Missing("text").Missing("dirty")

	if saved, err := os.ReadFile(file); err != nil || string(saved) != edited {
		t.Errorf("after a save the file holds %q (%v), want %q", saved, err, edited)
	}

	if err := os.WriteFile(file, []byte(edited+"four\n"), 0o644); err != nil {
		t.Fatal(err)
	}

	followed := second.Next().Equals("origin", "disk").Equals("edits", []params{{"range": wholeLines(3, 3), "text": "four\n"}}).Missing("dirty").Decode[workspace.Opened]("")

	server.Call("documents.change", with(params{
		"version": followed.Version,
		"changes": []params{{"range": params{"start": params{"line": 0, "character": 0}, "end": params{"line": 0, "character": 3}}, "text": "ONE"}},
	})).AssertOK()

	if err := os.WriteFile(file, []byte("one\ntwo 😀 grin\nthree\nFOUR\n"), 0o644); err != nil {
		t.Fatal(err)
	}

	second.Until(func(j *nytetest.JSON) bool { return j.Decode[workspace.Opened]("").Conflict }).Missing("edits")

	server.Call("documents.save", at).AssertCode(api.CodeConflict)

	server.Call("documents.reload", with(params{"merge": true})).AssertOK()

	const merged = "ONE\ntwo 😀 grin\nthree\nFOUR\n"

	if got := second.Next().Equals("origin", "merge").Equals("edits", []params{{"range": wholeLines(3, 4), "text": "FOUR\n"}}).Decode[workspace.Opened](""); got.Conflict || !got.Dirty {
		t.Errorf("after a merge a follower holds %+v, want %q, unsaved and without a conflict", got, merged)
	}

	server.Call("documents.save", at).AssertOK()

	if saved, err := os.ReadFile(file); err != nil || string(saved) != merged {
		t.Errorf("after the merge was saved the file holds %q (%v), want %q", saved, err, merged)
	}

	late := server.Watch("documents.open", at)
	late.Next().Equals("text", merged).Missing("from")

	whole := strings.Repeat("a long line\n", 1<<17)
	server.Call("documents.change", with(params{"version": server.Call("documents.read", at).Decode[int]("version"), "changes": []params{{"text": whole}}})).AssertOK()
	late.Next().Equals("text", whole).Missing("from").Missing("edits")
}

func TestUnsavedTextMovesWithItsFile(t *testing.T) {
	t.Parallel()

	server := nytetest.New(t).Owner()
	folder := t.TempDir()
	at := func(path string) params { return params{"folder": folder, "path": path} }
	server.Call("files.write", params{"folder": folder, "path": "src/a.txt", "text": "saved\n"}).AssertOK()
	server.Call("documents.change", params{"folder": folder, "path": "src/a.txt", "version": 1, "changes": []params{{"text": "unsaved\n"}}}).AssertOK()

	server.Call("files.move", params{"folder": folder, "from": "src/a.txt", "to": "src/b.txt"}).AssertOK()
	server.Call("files.move", params{"folder": folder, "from": "src", "to": "lib"}).AssertOK()

	if moved := server.Call("documents.read", at("lib/b.txt")).Decode[workspace.Revision](""); moved.Text != "unsaved\n" || !moved.Dirty {
		t.Errorf("after its file moved, documents.read answers %+v, want the unsaved text", moved)
	}
	server.Call("documents.save", at("lib/b.txt")).AssertOK()
	if saved, err := os.ReadFile(filepath.Join(folder, "lib", "b.txt")); err != nil || string(saved) != "unsaved\n" {
		t.Errorf("the saved file holds %q, %v", saved, err)
	}
}

func TestAFileThatLeavesAndComesBackIsNoConflict(t *testing.T) {
	t.Parallel()

	server := nytetest.New(t).Owner()
	folder := t.TempDir()
	file := filepath.Join(folder, "a.txt")
	write := func(text string) {
		if err := os.WriteFile(file, []byte(text), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	write("one\n")
	opened := server.Watch("documents.open", params{"folder": folder, "path": "a.txt"})
	opened.Next()

	if err := os.Remove(file); err != nil {
		t.Fatal(err)
	}
	if gone := opened.Next().Decode[workspace.Opened](""); gone.Disk != workspace.Absent || gone.Dirty {
		t.Errorf("a file nobody edited left the disk as %+v, want it absent with nothing unsaved", gone)
	}
	write("two\n")
	if back := opened.Next().Decode[workspace.Opened](""); back.Dirty || back.Conflict || back.Disk == workspace.Absent {
		t.Errorf("the file came back as %+v, want its text with no conflict", back)
	}
}

func opensDocument(t *testing.T, server *nytetest.Client, folder, path, text string) (*nytetest.Stream, params, func(string)) {
	t.Helper()

	file := filepath.Join(folder, path)
	write := func(text string) {
		t.Helper()
		if err := os.WriteFile(file, []byte(text), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	write(text)
	at := params{"folder": folder, "path": path}
	opened := server.Watch("documents.open", at)
	opened.Next().Equals("text", text)

	return opened, at, write
}

func with(at, more params) params {
	merged := maps.Clone(at)
	maps.Copy(merged, more)

	return merged
}

func untilDocument(opened *nytetest.Stream, is func(workspace.Opened) bool) {
	opened.Until(func(j *nytetest.JSON) bool { return is(j.Decode[workspace.Opened]("")) })
}

func TestTextFromBeforeARestartIsInConflictWithAFileThatChangedSince(t *testing.T) {
	t.Parallel()

	server := nytetest.New(t).Owner()
	opened, at, write := opensDocument(t, server, realTempDir(t), "a.txt", "one\ntheirs\n")
	server.Call("documents.change", with(at, params{"version": 1, "base": "one\ntwo\n", "changes": []params{{"text": "mine\ntwo\n"}}})).AssertOK()
	opened.Next().Equals("conflict", true).Equals("dirty", true).Equals("base", "one\ntwo\n")

	server.Call("documents.save", at).AssertCode(api.CodeConflict)
	server.Call("documents.reload", with(at, params{"merge": true})).AssertOK()
	server.Call("documents.read", at).JSON().Equals("text", "<<<<<<< unsaved\nmine\ntwo\n=======\none\ntheirs\n>>>>>>> disk\n").Missing("conflict")

	server.Call("documents.reload", at).AssertOK()
	write("one\ntwo\n")
	untilDocument(opened, func(now workspace.Opened) bool { return !now.Dirty && now.Origin == "disk" })
	version := server.Call("documents.read", at).Decode[int]("version")
	server.Call("documents.change", with(at, params{"version": version, "base": "one\ntwo\n", "changes": []params{{"text": "mine\ntwo\n"}}})).AssertOK()
	server.Call("documents.save", at).AssertOK()
}

func TestAConflictEndsWhenTheFileIsAsItWas(t *testing.T) {
	t.Parallel()

	server := nytetest.New(t).Owner()
	opened, at, write := opensDocument(t, server, realTempDir(t), "a.txt", "one\ntwo\nthree\n")
	file := filepath.Join(at["folder"].(string), "a.txt")
	server.Call("documents.change", with(at, params{"version": 1, "changes": []params{{"text": "ONE\ntwo\nthree\n"}}})).AssertOK()

	write("one\ntwo\nTHREE\n")
	untilDocument(opened, func(now workspace.Opened) bool { return now.Conflict })
	write("one\ntwo\nthree\n")
	untilDocument(opened, func(now workspace.Opened) bool { return !now.Conflict && now.Dirty })

	if err := os.Remove(file); err != nil {
		t.Fatal(err)
	}
	untilDocument(opened, func(now workspace.Opened) bool { return now.Disk == workspace.Absent && !now.Conflict && now.Dirty })
	write("one\ntwo\nTHREE\n")
	untilDocument(opened, func(now workspace.Opened) bool { return now.Disk != workspace.Absent && now.Conflict })

	server.Call("documents.reload", with(at, params{"merge": true})).AssertOK()
	server.Call("documents.read", at).JSON().Equals("text", "ONE\ntwo\nTHREE\n").Missing("conflict")
}

func TestADocumentFollowsItsFileThroughATimeItCantBeRead(t *testing.T) {
	t.Parallel()

	server := nytetest.New(t).Owner()
	opened, at, write := opensDocument(t, server, realTempDir(t), "a.txt", "one\n")

	for text, why := range map[string]string{
		"\x00\x01":                          "a.txt is a binary file, not text",
		"caf\xe9\n":                         "a.txt is not in UTF-8, the only encoding a document can have",
		strings.Repeat("a", contentLimit+1): "a.txt is over 32 MB, the most a document holds",
	} {
		write(text)
		untilDocument(opened, func(now workspace.Opened) bool { return now.Unreadable == why })
		server.Call("documents.read", at).JSON().Equals("text", "one\n")
		write("one\n")
		untilDocument(opened, func(now workspace.Opened) bool { return now.Unreadable == "" })
	}

	write("\x00")
	untilDocument(opened, func(now workspace.Opened) bool { return now.Unreadable != "" })
	write("two\n")
	untilDocument(opened, func(now workspace.Opened) bool { return now.Unreadable == "" && now.Origin == "disk" })
	server.Call("documents.read", at).JSON().Equals("text", "two\n")
}

func TestWhoeverFollowsADocumentIsToldWhereItsFileMoved(t *testing.T) {
	t.Parallel()

	server := nytetest.New(t).Owner()
	folder := realTempDir(t)
	if err := os.MkdirAll(filepath.Join(folder, "src"), 0o755); err != nil {
		t.Fatal(err)
	}
	saved, _, _ := opensDocument(t, server, folder, "src/saved.txt", "saved\n")
	unsaved, at, _ := opensDocument(t, server, folder, "src/unsaved.txt", "one\n")
	server.Call("documents.change", with(at, params{"version": 1, "changes": []params{{"text": "mine\n"}}})).AssertOK()
	unsaved.Next().Missing("path")

	server.Call("files.move", params{"folder": folder, "from": "src", "to": "lib"}).AssertOK()
	saved.Next().Equals("path", "lib/saved.txt").Missing("dirty")
	unsaved.Next().Equals("path", "lib/unsaved.txt").Equals("dirty", true)
	server.Call("files.write", params{"folder": folder, "path": "src/saved.txt", "text": "another\n"}).AssertOK()
	server.Watch("documents.open", params{"folder": folder, "path": "src/saved.txt"}).Next().Missing("path")
	server.Watch("documents.open", params{"folder": folder, "path": "lib/saved.txt"}).Next().Equals("text", "saved\n").Missing("path")

	server.Call("documents.change", params{"folder": folder, "path": "lib/unsaved.txt", "version": 2, "changes": []params{{"text": "more\n"}}}).AssertOK()
	unsaved.Next().Missing("path").Equals("version", 3)
}

func TestUnsavedTextIsListedWithNobodyFollowingIt(t *testing.T) {
	t.Parallel()

	server := nytetest.New(t).Owner()
	folder := realTempDir(t)
	if err := os.WriteFile(filepath.Join(folder, "read.txt"), []byte("read\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	opened, at, _ := opensDocument(t, server, folder, "typed.txt", "one\n")
	server.Call("documents.change", with(at, params{"version": 1, "changes": []params{{"text": "mine\n"}}})).AssertOK()
	opened.Cancel()

	disk := server.Call("documents.read", params{"folder": folder, "path": "read.txt"}).Decode[string]("disk")
	states := server.Call("documents.states", params{"folder": folder, "paths": []string{"read.txt", "gone.txt"}}).JSON()
	states.Count("documents", 3).
		Equals("documents.0", params{"path": "gone.txt", "disk": "absent"}).
		Equals("documents.1", params{"path": "read.txt", "disk": disk}).
		Equals("documents.2.path", "typed.txt").
		Equals("documents.2.dirty", true)

	server.Call("documents.save", at).AssertOK()
	server.Call("documents.states", params{"folder": folder}).JSON().Count("documents", 0)
}

func TestASaveAndAMoveOfOneFileBothEnd(t *testing.T) {
	t.Parallel()

	server := nytetest.New(t).Owner()
	folder := realTempDir(t)
	_, _, _ = opensDocument(t, server, folder, "a.txt", "one\n")

	ctx, cancel := context.WithTimeout(t.Context(), 2*within)
	defer cancel()

	call := func(raw *client.Client, method string, sent params) error {
		err := raw.Call(ctx, method, sent, nil)
		if ctx.Err() == nil {
			return nil
		}
		return fmt.Errorf("%s: %w", method, err)
	}
	type step struct {
		method string
		params params
	}
	in := func(path string) params { return params{"folder": folder, "path": path} }
	rounds := func(steps ...step) error {
		raw, err := client.Dial(ctx, server.Socket())
		if err != nil {
			return err
		}
		defer func() { _ = raw.Close() }()
		for range 40 {
			for _, s := range steps {
				if err := call(raw, s.method, s.params); err != nil {
					return err
				}
			}
		}
		return nil
	}

	ended := make(chan error, 2)
	go func() {
		ended <- rounds(
			step{"files.move", params{"folder": folder, "from": "a.txt", "to": "b.txt"}},
			step{"files.move", params{"folder": folder, "from": "b.txt", "to": "a.txt"}},
		)
	}()
	go func() {
		ended <- rounds(step{"documents.save", in("a.txt")}, step{"documents.save", in("b.txt")})
	}()
	for range 2 {
		if err := <-ended; err != nil {
			t.Fatalf("a save and a move of one file held each other up: %v", err)
		}
	}
}

func TestAMergeWithManyConflictsKeepsThemAll(t *testing.T) {
	t.Parallel()

	server := nytetest.New(t).Owner()
	sides := func(name string) string {
		var text strings.Builder
		for i := range 130 {
			fmt.Fprintf(&text, "%s %d\n", name, i)
			for line := range 6 {
				fmt.Fprintf(&text, "kept %d.%d\n", i, line)
			}
		}
		return text.String()
	}
	opened, at, write := opensDocument(t, server, realTempDir(t), "a.txt", sides("base"))
	server.Call("documents.change", with(at, params{"version": 1, "changes": []params{{"text": sides("mine")}}})).AssertOK()
	write(sides("theirs"))
	untilDocument(opened, func(now workspace.Opened) bool { return now.Conflict })

	server.Call("documents.reload", with(at, params{"merge": true})).AssertOK()
	merged := server.Call("documents.read", at).Decode[workspace.Revision]("")
	if n := strings.Count(merged.Text, "<<<<<<< unsaved"); n != 130 {
		t.Errorf("the merged text marks %d conflicts, want 130", n)
	}
}

func TestAFileMovedOntoItsOwnPathStays(t *testing.T) {
	t.Parallel()

	server := nytetest.New(t).Owner()
	folder := realTempDir(t)
	_, at, _ := opensDocument(t, server, folder, "a.txt", "one\n")
	change := func(version int, text string) *nytetest.Result {
		return server.Call("documents.change", with(at, params{"version": version, "changes": []params{{"text": text}}}))
	}

	server.Call("files.move", params{"folder": folder, "from": "a.txt", "to": "b.txt"}).AssertOK()
	server.Call("files.move", params{"folder": folder, "from": "b.txt", "to": "a.txt"}).AssertOK()
	change(1, "typed\n").AssertOK()
	for i, to := range []string{"a.txt", "./a.txt", "x/../a.txt"} {
		server.Call("files.move", params{"folder": folder, "from": "a.txt", "to": to}).AssertOK()
		server.Call("documents.read", at).JSON().Equals("text", "typed\n").Equals("dirty", true).Missing("path")
		change(2+i, "typed\n").AssertOK()
	}
}

func TestARenameOfTheCaseAloneKeepsOneDocument(t *testing.T) {
	t.Parallel()

	for _, c := range []struct{ name, was, from, to, now string }{
		{"file", "src/a.txt", "src/a.txt", "src/A.txt", "src/A.txt"},
		{"folder", "src/a.txt", "src", "SRC", "SRC/a.txt"},
	} {
		for _, dirty := range []bool{false, true} {
			t.Run(fmt.Sprintf("%s dirty %t", c.name, dirty), func(t *testing.T) {
				t.Parallel()

				server := nytetest.New(t).Owner()
				folder := realTempDir(t)
				if err := os.Mkdir(filepath.Join(folder, "src"), 0o755); err != nil {
					t.Fatal(err)
				}
				opened, at, _ := opensDocument(t, server, folder, c.was, "one\n")
				if _, err := os.Stat(filepath.Join(folder, strings.ToUpper(c.was))); err != nil {
					t.Skip("this volume tells a from A")
				}
				version, text := 1, "one\n"
				if dirty {
					version, text = 2, "typed\n"
					server.Call("documents.change", with(at, params{"version": 1, "changes": []params{{"text": text}}})).AssertOK()
				}

				server.Call("files.move", params{"folder": folder, "from": c.from, "to": c.to}).AssertOK()
				untilDocument(opened, func(now workspace.Opened) bool { return now.Path == c.now })
				for range 2 {
					server.Call("documents.read", at).JSON().Equals("path", c.now).Equals("text", text)
				}
				server.Call("documents.change", with(at, params{"version": version, "changes": []params{{"text": "other\n"}}})).AssertCode(api.CodeNotFound)
				server.Call("documents.change", params{"folder": folder, "path": c.now, "version": version, "changes": []params{{"text": "more\n"}}}).AssertOK()
				server.Call("documents.read", at).JSON().Equals("text", "more\n")
				server.Call("documents.states", params{"folder": folder}).JSON().Count("documents", 1).Equals("documents.0.path", c.now)
			})
		}
	}
}

func TestAPathInAnotherCaseIsTheDocumentThatIsOpen(t *testing.T) {
	t.Parallel()

	server := nytetest.New(t).Owner()
	folder := realTempDir(t)
	_, _, _ = opensDocument(t, server, folder, "a.txt", "one\n")
	if _, err := os.Stat(filepath.Join(folder, "A.txt")); err != nil {
		t.Skip("this volume tells a from A")
	}
	other := params{"folder": folder, "path": "A.txt"}
	server.Watch("documents.open", other).Next().Equals("path", "a.txt").Equals("text", "one\n")
	server.Call("documents.change", with(other, params{"version": 1, "changes": []params{{"text": "typed\n"}}})).AssertOK()
	server.Call("documents.read", params{"folder": folder, "path": "a.txt"}).JSON().Equals("text", "typed\n")
	server.Call("documents.read", other).JSON().Equals("text", "typed\n").Equals("path", "a.txt")
}

func TestAPathAFileMovedFromTakesNoTextForIt(t *testing.T) {
	t.Parallel()

	for name, dirty := range map[string]bool{"saved": false, "unsaved": true} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			server := nytetest.New(t).Owner()
			folder := realTempDir(t)
			opened, at, _ := opensDocument(t, server, folder, "a.txt", "one\n")
			version, text := 1, "one\n"
			if dirty {
				version, text = 2, "unsaved\n"
				server.Call("documents.change", with(at, params{"version": 1, "changes": []params{{"text": text}}})).AssertOK()
			}
			server.Call("files.move", params{"folder": folder, "from": "a.txt", "to": "b.txt"}).AssertOK()

			for _, version := range []int{1, version} {
				server.Call("documents.change", with(at, params{"version": version, "changes": []params{{"text": "typed\n"}}})).AssertCode(api.CodeNotFound)
			}
			server.Call("documents.save", at).AssertCode(api.CodeNotFound)
			server.Call("documents.reload", at).AssertCode(api.CodeNotFound)
			if _, err := os.Stat(filepath.Join(folder, "a.txt")); !errors.Is(err, fs.ErrNotExist) {
				t.Errorf("a.txt is there after its move: %v", err)
			}
			server.Call("documents.read", at).JSON().Equals("path", "b.txt").Equals("text", text)
			opened.Cancel()
			back := server.Watch("documents.open", at)
			back.Next().Equals("path", "b.txt").Equals("text", text)

			server.Call("files.move", params{"folder": folder, "from": "b.txt", "to": "a.txt"}).AssertOK()
			untilDocument(back, func(now workspace.Opened) bool { return now.Path == "a.txt" })
			server.Call("documents.read", at).JSON().Equals("text", text).Missing("path")

			server.Call("files.move", params{"folder": folder, "from": "a.txt", "to": "c.txt"}).AssertOK()
			opensDocument(t, server, folder, "a.txt", "another\n")
			server.Call("documents.change", with(at, params{"version": 1, "changes": []params{{"text": "typed\n"}}})).AssertOK()
		})
	}
}

func TestASaveThatWasGivenUpWritesNothing(t *testing.T) {
	t.Parallel()

	files := workspace.NewIdle(realTempDir(t), unreviewed{}, time.Hour)
	t.Cleanup(func() {
		if err := files.Close(); err != nil {
			t.Error(err)
		}
	})
	server := nytetest.NewRegistry(t, api.NewRegistry(files.Methods()...)).Owner()
	_, at, _ := opensDocument(t, server, realTempDir(t), "a.txt", "one\n")
	server.Call("documents.change", with(at, params{"version": 1, "changes": []params{{"text": "unsaved\n"}}})).AssertOK()

	release := files.HoldWrites()
	ctx, cancel := context.WithCancel(t.Context())
	ended := make(chan error, 1)
	go func() { ended <- files.Save(ctx, at["folder"].(string), "a.txt") }()
	cancel()
	release()
	if err := <-ended; !errors.Is(err, context.Canceled) {
		t.Errorf("a save that was given up answers %v, want that it was canceled", err)
	}
	if text, err := os.ReadFile(filepath.Join(at["folder"].(string), "a.txt")); err != nil || string(text) != "one\n" {
		t.Errorf("a.txt holds %q, %v; want it as it was", text, err)
	}
}

func TestADocumentFollowsItsFolderAwayAndBack(t *testing.T) {
	t.Parallel()

	server := nytetest.New(t).Owner()
	folder := filepath.Join(realTempDir(t), "app")
	if err := os.Mkdir(folder, 0o755); err != nil {
		t.Fatal(err)
	}
	opened, _, write := opensDocument(t, server, folder, "a.txt", "one\n")
	listed := server.Watch("files.watch", params{"folder": folder})
	listed.Next()

	if err := os.Rename(folder, folder+"-moved"); err != nil {
		t.Fatal(err)
	}
	untilDocument(opened, func(now workspace.Opened) bool { return now.Disk == workspace.Absent })
	if err := os.Mkdir(folder, 0o755); err != nil {
		t.Fatal(err)
	}
	write("two\n")
	untilDocument(opened, func(now workspace.Opened) bool { return now.Disk != workspace.Absent && now.Origin == "disk" })
}

func TestADocumentIsTheSameFromAFolderInsideAnother(t *testing.T) {
	t.Parallel()

	server := nytetest.New(t).Owner()
	folder := realTempDir(t)
	if err := os.Mkdir(filepath.Join(folder, "app"), 0o755); err != nil {
		t.Fatal(err)
	}
	opensDocument(t, server, folder, "app/a.txt", "one\n")
	within := server.Watch("documents.open", params{"folder": filepath.Join(folder, "app"), "path": "a.txt"})
	within.Next().Equals("text", "one\n").Missing("path").Missing("conflict")
	at := params{"folder": filepath.Join(folder, "app"), "path": "a.txt"}
	server.Call("documents.change", with(at, params{"version": 1, "changes": []params{{"text": "two\n"}}})).AssertOK()
	server.Call("documents.save", at).AssertOK()

	if saved, err := os.ReadFile(filepath.Join(folder, "app", "a.txt")); err != nil || string(saved) != "two\n" {
		t.Errorf("the file holds %q, %v; want what was saved from the folder inside", saved, err)
	}
}

func TestAnEditPastTheEndOfALineReachesFollowersWhereItLanded(t *testing.T) {
	t.Parallel()

	dir := realTempDir(t)
	if err := os.WriteFile(filepath.Join(dir, "crlf.txt"), []byte("abc\r\ndef\r\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	at := params{"folder": dir, "path": "crlf.txt"}
	change := func(character int) params {
		return params{"folder": dir, "path": "crlf.txt", "version": 1, "changes": []params{{"range": params{"start": params{"line": 0, "character": character}, "end": params{"line": 0, "character": character}}, "text": "X"}}}
	}

	server := nytetest.New(t).Owner()
	follower := server.Watch("documents.open", at)
	follower.Next()

	server.Call("documents.change", change(-1)).AssertCode(api.CodeBadRequest)
	server.Call("documents.change", change(99)).AssertOK()
	follower.Next().Equals("edits", []params{{"range": params{"start": params{"line": 0, "character": 3}, "end": params{"line": 0, "character": 3}}, "text": "X"}})
	server.Call("documents.read", at).JSON().Equals("text", "abcX\r\ndef\r\n")
}

func uploading(t *testing.T, server *nytetest.Client, dir, head string) (net.Conn, *bufio.Reader) {
	t.Helper()

	conn, err := (&net.Dialer{}).DialContext(t.Context(), "unix", server.Socket())
	if err != nil {
		t.Fatal(err)
	}

	t.Cleanup(func() { _ = conn.Close() })

	if err = conn.SetDeadline(time.Now().Add(within)); err != nil {
		t.Fatal(err)
	}

	query := url.Values{"folder": {dir}, "path": {"a.txt"}}

	if _, err = fmt.Fprintf(conn, "PUT /api/files?%s HTTP/1.1\r\nHost: nyte\r\n%s\r\n", query.Encode(), head); err != nil {
		t.Fatal(err)
	}

	return conn, bufio.NewReader(conn)
}

func unchanged(t *testing.T, dir string, was []byte, after string) {
	t.Helper()

	now, err := os.ReadFile(filepath.Join(dir, "a.txt"))
	if err != nil || !bytes.Equal(now, was) {
		t.Errorf("after %s, a.txt holds %q (%v), want %q as it was", after, now, err, was)
	}

	if entries, _ := os.ReadDir(dir); len(entries) != 1 {
		t.Errorf("after %s, the folder holds %d files, want a.txt alone", after, len(entries))
	}
}

func TestABrokenUploadLeavesTheFileAsItWas(t *testing.T) {
	t.Parallel()

	dir := realTempDir(t)
	was := []byte("what the file held before\n")

	if err := os.WriteFile(filepath.Join(dir, "a.txt"), was, 0o644); err != nil {
		t.Fatal(err)
	}

	server := nytetest.New(t).Owner()
	conn, answers := uploading(t, server, dir, "Transfer-Encoding: chunked\r\n")

	if _, err := fmt.Fprint(conn, "a\r\npartial!!\n\r\nnot a chunk\r\n"); err != nil {
		t.Fatal(err)
	}

	answer, err := http.ReadResponse(answers, nil)
	if err != nil {
		t.Fatalf("a broken upload wasn't answered: %v", err)
	}

	_ = answer.Body.Close()

	if answer.StatusCode == http.StatusOK {
		t.Errorf("a broken upload was answered %d, want a refusal", answer.StatusCode)
	}

	unchanged(t, dir, was, "a broken upload")
}

func TestAStalledUploadHoldsUpNoOtherWrite(t *testing.T) {
	t.Parallel()

	dir := realTempDir(t)
	was := []byte("what the file held before\n")

	if err := os.WriteFile(filepath.Join(dir, "a.txt"), was, 0o644); err != nil {
		t.Fatal(err)
	}

	server := nytetest.New(t).Owner()
	conn, answers := uploading(t, server, dir, "Content-Length: 100000\r\nExpect: 100-continue\r\n")

	resp, err := http.ReadResponse(answers, nil)
	if err != nil || resp.StatusCode != http.StatusContinue {
		t.Fatalf("the upload was answered %v (%v), want 100 Continue", resp, err)
	}

	_ = resp.Body.Close()

	if _, err = fmt.Fprint(conn, "partial!!\n"); err != nil {
		t.Fatal(err)
	}

	ctx, cancel := context.WithTimeout(t.Context(), within)
	defer cancel()

	raw, err := client.Dial(ctx, server.Socket())
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = raw.Close() }()
	err = raw.Call(ctx, "files.write", params{"folder": dir, "path": "b.txt", "text": "an agent's edit\n"}, nil)
	if err != nil {
		t.Fatalf("files.write of another file while an upload stalled: %v", err)
	}

	now, err := os.ReadFile(filepath.Join(dir, "a.txt"))
	if err != nil || !bytes.Equal(now, was) {
		t.Errorf("while its upload stalls, a.txt holds %q (%v), want %q as it was", now, err, was)
	}
}

func TestAnOversizedUploadIsRefused(t *testing.T) {
	t.Parallel()

	const limit = 100 << 20

	dir := realTempDir(t)
	was := []byte("what the file held before\n")

	if err := os.WriteFile(filepath.Join(dir, "a.txt"), was, 0o644); err != nil {
		t.Fatal(err)
	}

	server := nytetest.New(t).Owner()

	_, answers := uploading(t, server, dir, fmt.Sprintf("Content-Length: %d\r\n", limit+1))

	answer, err := http.ReadResponse(answers, nil)
	if err != nil || answer.StatusCode != http.StatusRequestEntityTooLarge {
		t.Fatalf("an upload that says it is over the limit was answered %v (%v), want 413", answer, err)
	}

	_ = answer.Body.Close()

	unchanged(t, dir, was, "an upload that says it is over the limit")

	conn, answers := uploading(t, server, dir, "Transfer-Encoding: chunked\r\n")

	go func() {
		chunk := fmt.Appendf(nil, "%x\r\n%s\r\n", 1<<20, make([]byte, 1<<20))

		for range limit>>20 + 2 {
			if _, failed := conn.Write(chunk); failed != nil {
				return
			}
		}

		_, _ = fmt.Fprint(conn, "0\r\n\r\n")
	}()

	answer, err = http.ReadResponse(answers, nil)
	if err != nil || answer.StatusCode != http.StatusRequestEntityTooLarge {
		t.Fatalf("an upload that grows past the limit was answered %v (%v), want 413", answer, err)
	}

	_ = answer.Body.Close()

	unchanged(t, dir, was, "an upload that grows past the limit")
}

func TestAWriteKeepsTheLinksToAFile(t *testing.T) {
	t.Parallel()

	dir := realTempDir(t)

	for name, held := range map[string]string{"target.txt": "the target\n", "shared.txt": "shared\n"} {
		if err := os.WriteFile(filepath.Join(dir, name), []byte(held), 0o644); err != nil {
			t.Fatal(err)
		}
	}

	if err := os.Symlink("target.txt", filepath.Join(dir, "link.txt")); err != nil {
		t.Fatal(err)
	}

	if err := os.Link(filepath.Join(dir, "shared.txt"), filepath.Join(dir, "other-name.txt")); err != nil {
		t.Fatal(err)
	}

	server := nytetest.New(t).Owner()

	server.Call("files.write", params{"folder": dir, "path": "link.txt", "text": "through the link\n"}).AssertOK()
	server.Call("files.write", params{"folder": dir, "path": "shared.txt", "text": "through one name\n"}).AssertOK()

	if info, err := os.Lstat(filepath.Join(dir, "link.txt")); err != nil || info.Mode()&fs.ModeSymlink == 0 {
		t.Errorf("after a write through it, link.txt is %v, %v; want it still a symlink", info, err)
	}

	for name, want := range map[string]string{"target.txt": "through the link\n", "other-name.txt": "through one name\n"} {
		if got, err := os.ReadFile(filepath.Join(dir, name)); err != nil || string(got) != want {
			t.Errorf("%s holds %q, %v; want %q", name, got, err, want)
		}
	}
}

func TestFilesWatchSendsTheListingThenWhatChanged(t *testing.T) {
	t.Parallel()
	r := gittest.New(t)
	r.Write(".gitignore", "*.log\n")
	r.Write("src/view.ts", "view")
	r.Write("src/debug.log", "ignore")
	r.Write("src/ui/nested.ts", "nested")
	r.Write("z.txt", "last")
	owner := nytetest.New(t).Owner()

	files, ignored := map[string]bool{}, map[string]bool{}
	held := func(event workspace.FilesChange) (listed, hidden []string) {
		if event.From == 0 {
			clear(files)
			clear(ignored)
		}
		for _, path := range event.Files {
			files[path] = true
			delete(ignored, path)
		}
		for _, path := range event.Ignored {
			ignored[path] = true
			delete(files, path)
		}
		for _, path := range event.Removed {
			delete(files, path)
			delete(ignored, path)
		}
		return slices.Sorted(maps.Keys(files)), slices.Sorted(maps.Keys(ignored))
	}
	matches := func(j *nytetest.JSON) bool {
		listed, hidden := held(j.Decode[workspace.FilesChange](""))
		want, wantIgnored := onDisk(t, r.Dir, r)
		return slices.Equal(listed, want) && slices.Equal(hidden, wantIgnored)
	}

	tree := owner.Watch("files.watch", params{"folder": r.Dir})
	first := tree.Next().Missing("from").Equals("root", r.Dir).Equals("ignored", []string{"src/debug.log"})
	if !matches(first) {
		t.Fatalf("the first event lists %q, ignoring %q; want the folder as it is on disk", slices.Sorted(maps.Keys(files)), slices.Sorted(maps.Keys(ignored)))
	}

	r.Write(".gitignore", "")
	unignored := tree.Next().Equals("from", first.Decode[workspace.Cursor]("cursor")).Equals("files", []string{"src/debug.log"}).Missing("ignored").Missing("removed")
	if !matches(unignored) {
		t.Errorf("after the ignore rule went, the events say %q, ignoring %q", slices.Sorted(maps.Keys(files)), slices.Sorted(maps.Keys(ignored)))
	}

	if err := os.Remove(filepath.Join(r.Dir, "src", "view.ts")); err != nil {
		t.Fatal(err)
	}
	held(tree.Next().Equals("removed", []string{"src/view.ts"}).Missing("files").Decode[workspace.FilesChange](""))

	r.Write("src/ui/more.ts", "more")
	r.Write("a.txt", "first")
	tree.Until(matches)

	if !matches(owner.First("files.watch", params{"folder": r.Dir}).JSON()) {
		t.Errorf("a new files.watch began with %q, ignoring %q; want the folder as it is on disk", slices.Sorted(maps.Keys(files)), slices.Sorted(maps.Keys(ignored)))
	}
}

func TestFilesWatchListsALargeFolderFromTheTopFirst(t *testing.T) {
	t.Parallel()
	r := gittest.New(t)
	r.Write(".gitignore", "*.log\nbuild/\n")
	r.Write("build/out.js", "built")
	r.Write("pkg00/debug.log", "ignore")
	for pkg := range 30 {
		for file := range 100 {
			r.Write(fmt.Sprintf("pkg%02d/deep/file%03d.ts", pkg, file), "x")
		}
	}

	tree := nytetest.New(t).Owner().Watch("files.watch", params{"folder": r.Dir})
	first := tree.Next().Missing("from").Equals("partial", true).Decode[workspace.FilesChange]("")
	if !slices.Contains(first.Files, "pkg29/") || !slices.Contains(first.Files, ".gitignore") || !slices.Equal(first.Ignored, []string{"build/", "pkg00/debug.log"}) {
		t.Fatalf("the first event lists %q, ignoring %q; want every path at the top, with build/ ignored", first.Files, first.Ignored)
	}
	if slices.Contains(first.Files, "pkg29/deep/file099.ts") || slices.Contains(first.Files, "build/out.js") {
		t.Fatalf("the first event lists %d paths, the deepest among them; want only those nearest the top", len(first.Files))
	}

	rest := tree.Next().Equals("from", first.Cursor).Missing("partial").Missing("removed").Decode[workspace.FilesChange]("")
	files, ignored := onDisk(t, r.Dir, r)
	listed := slices.Sorted(slices.Values(slices.Concat(first.Files, rest.Files)))
	if !slices.Equal(listed, files) || !slices.Equal(slices.Concat(first.Ignored, rest.Ignored), ignored) {
		t.Errorf("the two events list %d paths, ignoring %q; want the %d on disk, ignoring %q", len(listed), slices.Concat(first.Ignored, rest.Ignored), len(files), ignored)
	}
}

func TestFilesWatchNamesTheFoldersItCannotRead(t *testing.T) {
	t.Parallel()
	folder := realTempDir(t)
	secret := filepath.Join(folder, "secret")
	if err := errors.Join(os.Mkdir(secret, 0o700), os.WriteFile(filepath.Join(secret, "key.txt"), []byte("key"), 0o600), os.Chmod(secret, 0)); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = os.Chmod(secret, 0o700) })

	tree := nytetest.New(t).Owner().Watch("files.watch", params{"folder": folder})
	tree.Next().Equals("files", []string{"secret/"}).Equals("unreadable", []string{"secret/"})

	if err := os.Chmod(secret, 0o700); err != nil {
		t.Fatal(err)
	}
	tree.Next().Equals("files", []string{"secret/key.txt"}).Missing("unreadable")
}

func TestFilesWatchTellsWhenAnEmptyFolderCannotBeRead(t *testing.T) {
	t.Parallel()
	folder := realTempDir(t)
	empty := filepath.Join(folder, "empty")
	if err := os.Mkdir(empty, 0o700); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = os.Chmod(empty, 0o700) })

	tree := nytetest.New(t).Owner().Watch("files.watch", params{"folder": folder})
	tree.Next().Equals("files", []string{"empty/"}).Missing("unreadable")

	if err := os.Chmod(empty, 0); err != nil {
		t.Fatal(err)
	}
	tree.Next().Missing("files").Equals("unreadable", []string{"empty/"})

	if err := os.Chmod(empty, 0o700); err != nil {
		t.Fatal(err)
	}
	tree.Next().Missing("files").Missing("unreadable")
}

func TestAHomeFolderListsItsLibraryWithoutReadingIt(t *testing.T) {
	home := realTempDir(t)
	t.Setenv("HOME", home)
	for path, text := range map[string]string{"notes.txt": "needle\n", "work/a.txt": "needle\n", "Library/Caches/app/cache.txt": "needle\n", ".Trash/old.txt": "needle\n"} {
		if err := errors.Join(os.MkdirAll(filepath.Dir(filepath.Join(home, path)), 0o700), os.WriteFile(filepath.Join(home, path), []byte(text), 0o600)); err != nil {
			t.Fatal(err)
		}
	}
	server := nytetest.New(t).Owner()

	tree := server.Watch("files.watch", params{"folder": home})
	tree.Next().Equals("files", []string{"notes.txt", "work/", "work/a.txt"}).Equals("ignored", []string{".Trash/", "Library/"})

	searches := func(t *testing.T) {
		t.Helper()

		search := server.Watch("files.search", params{"folder": home, "query": "needle"})
		found := []string{search.Next().Decode[string]("path"), search.Next().Decode[string]("path")}
		search.End().AssertOK()
		slices.Sort(found)
		if !slices.Equal(found, []string{"notes.txt", "work/a.txt"}) {
			t.Errorf("a search of the home folder found %q, want only the owner's files", found)
		}
	}
	t.Run("ripgrep", func(t *testing.T) { //nolint:paralleltest // Its parent sets HOME with t.Setenv.
		if _, err := exec.LookPath("rg"); err != nil {
			t.Skip("this machine has no ripgrep")
		}
		searches(t)
	})
	t.Run("git grep", func(t *testing.T) {
		t.Setenv("PATH", t.TempDir())
		searches(t)
	})

	library := server.Watch("files.watch", params{"folder": filepath.Join(home, "Library")})
	library.Next().Equals("files", []string{"Caches/", "Caches/app/", "Caches/app/cache.txt"}).Missing("ignored")

	tree.Cancel()
	if out, err := exec.CommandContext(t.Context(), "git", "init", "-q", home).CombinedOutput(); err != nil {
		t.Fatalf("git init: %v\n%s", err, out)
	}
	nytetest.New(t).Owner().Watch("files.watch", params{"folder": home}).Next().Equals("files", []string{"notes.txt", "work/", "work/a.txt"}).Equals("ignored", []string{".Trash/", "Library/"})
}
