package workspace_test

import (
	"bufio"
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json/jsontext"
	"encoding/json/v2"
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
	"testing"
	"time"
	"unicode/utf16"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/gittest"
	"github.com/interfaces-lab/nyte/server/workspace"
)

// onDisk is what a folder holds, read with no memory of what it held
// before: git status says what matches an ignore rule, and the rest is
// walked.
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

// TestTheListingFollowsRandomChanges makes random changes to a folder, in a
// repository and in none, and after each batch compares the listing the
// server kept up to date with one read from the disk.
func TestTheListingFollowsRandomChanges(t *testing.T) {
	t.Parallel()

	seed := uint64(time.Now().UnixNano())

	if replay, err := strconv.ParseUint(os.Getenv("NYTE_WALK_SEED"), 10, 64); err == nil {
		seed = replay
	}

	server := start(t, newPlace(t))

	walk := func(t *testing.T, dir string, r *gittest.Repo) {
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

			got := call[workspace.Listed](t, server, "files.list", params{"folder": dir})
			files, ignored := onDisk(t, dir, r)

			if !slices.Equal(got.Files, files) || !slices.Equal(got.Ignored, ignored) {
				t.Fatalf("seed %d, batch %d, after\n%s\nfiles.list says\n%q\nignoring\n%q\nthe disk has\n%q\nignoring\n%q", seed, batch, strings.Join(done, "\n"), got.Files, got.Ignored, files, ignored)
			}
		}
	}

	t.Run("in a repository", func(t *testing.T) {
		r := gittest.New(t)
		walk(t, r.Dir, r)
	})

	t.Run("in no repository", func(t *testing.T) {
		walk(t, realTempDir(t), nil)
	})
}

// follow opens a stream. Its events come on the channel, which closes when
// the call ends.
func follow[E any](t *testing.T, r *rig, method string, input params) <-chan E {
	t.Helper()

	events := make(chan E)
	ended := make(chan struct{})

	go func() {
		defer close(ended)
		defer close(events)

		_ = r.owner.Stream(t.Context(), method, input, func(event jsontext.Value) error {
			var got E

			if err := json.Unmarshal(event, &got); err != nil {
				return err
			}

			select {
			case events <- got:
				return nil
			case <-t.Context().Done():
				return t.Context().Err()
			}
		}, nil)
	}()

	t.Cleanup(func() { <-ended })

	return events
}

// TestFilesAreWrittenOnlyOverWhatWasRead writes, moves and removes files
// through the API, and follows them with files.watch.
func TestFilesAreWrittenOnlyOverWhatWasRead(t *testing.T) {
	// The Trash is the user's own, and a test has no business in it: this
	// trash moves what it is given into a folder of the test's.
	bin, trashed := t.TempDir(), t.TempDir()

	if err := os.WriteFile(filepath.Join(bin, "trash"), []byte("#!/bin/sh\nexec mv \"$@\" "+trashed+"\n"), 0o755); err != nil {
		t.Fatal(err)
	}

	t.Setenv("PATH", bin+string(os.PathListSeparator)+os.Getenv("PATH"))

	r := gittest.New(t)
	r.Write("kept.txt", "kept\n")
	r.Commit("first")

	server := start(t, newPlace(t))
	events := follow[workspace.Listed](t, server, "files.watch", params{"folder": r.Dir})

	// held is what a watcher holds after the events so far.
	var held []string

	seen := func(what string, cursor workspace.Cursor, want ...string) {
		t.Helper()

		deadline := time.After(within)

		for {
			select {
			case event := <-events:
				held = slices.DeleteFunc(append(held, event.Files...), func(path string) bool { return slices.Contains(event.Removed, path) })
				slices.Sort(held)

				if !slices.Equal(held, want) {
					continue
				}

				if event.Cursor > cursor {
					t.Errorf("the event with %s has the cursor %d, after %d, which the write answered", what, event.Cursor, cursor)
				}

				return
			case <-deadline:
				t.Fatalf("no event within %v with %s: the watcher holds %q, want %q", within, what, held, want)
			}
		}
	}

	type written struct {
		Cursor  workspace.Cursor `json:"cursor"`
		Version string           `json:"version"`
		Before  string           `json:"before"`
	}

	seen("the first listing", ^workspace.Cursor(0), "kept.txt")

	made := call[written](t, server, "files.write", params{"folder": r.Dir, "path": "src/new.txt", "text": "one\r\n", "expect": "absent"})
	seen("the new file and its folder", made.Cursor, "kept.txt", "src/", "src/new.txt")

	read := call[workspace.Content](t, server, "files.read", params{"folder": r.Dir, "path": "src/new.txt"})
	if read.Text != "one\r\n" || read.Version != made.Version || read.Size != 5 {
		t.Errorf("files.read answered %+v, want the text as written with the version %s", read, made.Version)
	}

	for what, input := range map[string]params{
		"a file that must be absent and isn't":  {"folder": r.Dir, "path": "src/new.txt", "text": "two", "expect": "absent"},
		"a file with an older version":          {"folder": r.Dir, "path": "src/new.txt", "text": "two", "expect": strings.Repeat("0", 32)},
		"a file that is gone since it was read": {"folder": r.Dir, "path": "src/gone.txt", "text": "two", "expect": made.Version},
	} {
		if refusal := refused(t, server, "files.write", input); refusal.Code != api.CodeConflict {
			t.Errorf("a write over %s was refused with %s %q, want a conflict", what, refusal.Code, refusal.Message)
		}
	}

	if err := os.Symlink(t.TempDir(), filepath.Join(r.Dir, "link")); err != nil {
		t.Fatal(err)
	}

	for what, input := range map[string]params{
		"a path above the folder":      {"folder": r.Dir, "path": "../out.txt", "text": "out"},
		"a path through a link out":    {"folder": r.Dir, "path": "link/out.txt", "text": "out"},
		"a folder that isn't absolute": {"folder": "relative", "path": "out.txt", "text": "out"},
	} {
		if refusal := refused(t, server, "files.write", input); refusal.Code != api.CodeBadRequest {
			t.Errorf("a write to %s was refused with %s %q, want a bad_request", what, refusal.Code, refusal.Message)
		}
	}

	// A file touched without a change is still the file that was read.
	if err := os.Chtimes(filepath.Join(r.Dir, "src", "new.txt"), time.Now(), time.Now().Add(time.Hour)); err != nil {
		t.Fatal(err)
	}

	bytes := []byte{0, 1, 2, 0xff}
	saved := call[written](t, server, "files.write", params{"folder": r.Dir, "path": "src/new.txt", "base64": base64.StdEncoding.EncodeToString(bytes), "expect": made.Version})

	if got, err := os.ReadFile(filepath.Join(r.Dir, "src", "new.txt")); err != nil || !slices.Equal(got, bytes) {
		t.Errorf("after a write of bytes the file holds %v (%v), want %v", got, err, bytes)
	}

	if read := call[workspace.Content](t, server, "files.read", params{"folder": r.Dir, "path": "src/new.txt"}); !read.Binary || read.Text != "" || read.Version != saved.Version {
		t.Errorf("files.read of bytes answered %+v, want binary with the version %s", read, saved.Version)
	}

	if read := call[workspace.Content](t, server, "files.read", params{"folder": r.Dir, "path": "src/new.txt", "base64": true}); read.Base64 != base64.StdEncoding.EncodeToString(bytes) {
		t.Errorf("files.read with base64 answered %+v, want the bytes", read)
	}

	if refusal := refused(t, server, "files.move", params{"folder": r.Dir, "from": "src/new.txt", "to": "kept.txt"}); refusal.Code != api.CodeConflict {
		t.Errorf("a move onto a file was refused with %s %q, want a conflict", refusal.Code, refusal.Message)
	}

	moved := call[written](t, server, "files.move", params{"folder": r.Dir, "from": "src", "to": "lib/src"})
	seen("the folder moved", moved.Cursor, "kept.txt", "lib/", "lib/src/", "lib/src/new.txt", "link")

	folder := call[written](t, server, "files.mkdir", params{"folder": r.Dir, "path": "empty/inside"})
	seen("the empty folders", folder.Cursor, "empty/", "empty/inside/", "kept.txt", "lib/", "lib/src/", "lib/src/new.txt", "link")

	gone := call[written](t, server, "files.remove", params{"folder": r.Dir, "paths": []string{"lib", "kept.txt"}})
	seen("the removed files gone", gone.Cursor, "empty/", "empty/inside/", "link")

	if left, err := os.ReadDir(trashed); err != nil || len(left) != 2 {
		t.Errorf("the trash holds %v (%v), want lib and kept.txt", left, err)
	}

	call[written](t, server, "git.restore", params{"folder": r.Dir, "to": gone.Before})

	if got, err := os.ReadFile(filepath.Join(r.Dir, "lib", "src", "new.txt")); err != nil || !slices.Equal(got, bytes) {
		t.Errorf("after git.restore to what files.remove answered as before, the removed file holds %v (%v), want %v", got, err, bytes)
	}
}

// TestSearchFindsTheSameWithEitherTool searches one folder with ripgrep and
// with git grep, which the server falls back to on a machine without
// ripgrep.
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

	server := start(t, newPlace(t))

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
			{Path: "dir/b.md", Matches: []workspace.Match{match(1, 6, "😀 a needle after two units, and a needle again")}},
			{Path: "untracked.txt", Matches: []workspace.Match{match(1, 1, "needle")}},
		}},
		"text in its own case, in some files": {params{"query": "Needle", "case_sensitive": true, "include": []string{"*.txt"}}, []workspace.Found{
			{Path: "a.txt", Matches: []workspace.Match{match(2, 5, "the Needle is here")}},
		}},
		"a line too long to show": {params{"query": "needle", "include": []string{"long.txt"}}, []workspace.Found{
			{Path: "long.txt", Matches: []workspace.Match{match(1, 3002, strings.Repeat("x", 1000))}},
		}},
	}

	search := func(t *testing.T) {
		t.Helper()

		for what, query := range queries {
			query.params["folder"] = r.Dir

			var got []workspace.Found

			for found := range follow[workspace.Found](t, server, "files.search", query.params) {
				got = append(got, found)
			}

			slices.SortFunc(got, func(a, b workspace.Found) int { return strings.Compare(a.Path, b.Path) })

			if !slices.EqualFunc(got, query.want, func(a, b workspace.Found) bool { return a.Path == b.Path && slices.Equal(a.Matches, b.Matches) }) {
				t.Errorf("a search for %s found\n%+v\nwant\n%+v", what, got, query.want)
			}
		}
	}

	t.Run("ripgrep", func(t *testing.T) {
		if _, err := exec.LookPath("rg"); err != nil {
			t.Skip("this machine has no ripgrep")
		}

		search(t)
	})

	t.Run("git grep", func(t *testing.T) {
		// git is found before the PATH is emptied, and is then started
		// directly.
		call[workspace.Change](t, server, "git.status", params{"folder": r.Dir})
		t.Setenv("PATH", t.TempDir())

		search(t)
	})
}

// TestAFollowedFileIsSentWhenItHoldsSomethingElse follows one file through
// an edit, a rewrite with the same bytes, a removal and a return.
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

	server := start(t, newPlace(t))

	// until reads events up to the one wanted. A file caught halfway
	// through a write is an event too, so others may come first, but never
	// one of unwanted.
	until := func(events <-chan workspace.Content, what string, wanted func(workspace.Content) bool, unwanted ...string) workspace.Content {
		t.Helper()

		deadline := time.After(within)

		for {
			select {
			case event := <-events:
				if wanted(event) {
					return event
				}

				if slices.Contains(unwanted, event.Text) {
					t.Fatalf("waiting for %s, the follower was sent %q again", what, event.Text)
				}
			case <-deadline:
				t.Fatalf("no event within %v with %s", within, what)
			}
		}
	}

	holds := func(text string) func(workspace.Content) bool {
		return func(event workspace.Content) bool { return event.Text == text && event.Version != "" }
	}

	events := follow[workspace.Content](t, server, "files.follow", params{"folder": dir, "path": "a.txt"})
	until(events, "the file as it is", holds("one\n"))

	// The same bytes at a later time are no change.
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

	// A follower that comes with the version it holds is sent nothing until
	// the file differs from it.
	resumed := follow[workspace.Content](t, server, "files.follow", params{"folder": dir, "path": "a.txt", "version": back.Version})

	write("four\n")
	until(resumed, "the file after the version held", holds("four\n"), "three\n")
}

// TestFileBytesAreServedOverHTTP puts a file larger than a frame may be and
// gets a range of it back.
func TestFileBytesAreServedOverHTTP(t *testing.T) {
	t.Parallel()

	dir := realTempDir(t)
	server := start(t, newPlace(t))

	local := &http.Client{Transport: &http.Transport{DialContext: func(ctx context.Context, _, _ string) (net.Conn, error) {
		return (&net.Dialer{}).DialContext(ctx, "unix", server.socket)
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

	// More than files.write takes, with every byte value in it.
	data := make([]byte, 9<<20)
	for i := range data {
		data[i] = byte(i * 7)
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

// TestADocumentIsOneTextToEveryoneWhoHasItOpen changes one document from
// two followers, saves it, and changes its file under it.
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

	server := start(t, newPlace(t))

	// text is a follower's copy of the document: it applies what it is
	// sent, as a client would.
	type copied struct {
		workspace.Revision

		text string
	}

	follower := func() func(what string, wanted func(copied) bool) copied {
		events := follow[workspace.Revision](t, server, "documents.open", at)

		var held copied

		return func(what string, wanted func(copied) bool) copied {
			t.Helper()

			deadline := time.After(within)

			for !wanted(held) || held.Version == 0 {
				select {
				case event := <-events:
					if held.Version != 0 && !event.Snapshot && len(event.Changes) > 0 && event.Version != held.Version+1 {
						t.Fatalf("a follower at version %d was sent the changes of version %d", held.Version, event.Version)
					}

					text := held.text
					if event.Snapshot {
						text = event.Text
					}

					for _, edit := range event.Changes {
						text = spliced(text, edit)
					}

					held = copied{Revision: event, text: text}
				case <-deadline:
					t.Fatalf("no event within %v with %s; the follower holds %+v", within, what, held)
				}
			}

			return held
		}
	}

	first, second := follower(), follower()
	opened := first("the file's text", func(copied) bool { return true })

	if opened.text != "one\ntwo 😀 smile\nthree\n" || opened.Dirty || opened.Conflict {
		t.Fatalf("a document opens as %+v, want the file's text, saved", opened)
	}

	// A change after the emoji lands where an editor that counts UTF-16
	// units put it.
	changed := call[workspace.Revision](t, server, "documents.change", with(params{
		"version": opened.Version, "origin": "first",
		"changes": []params{{"range": params{"start": params{"line": 1, "character": 7}, "end": params{"line": 1, "character": 12}}, "text": "grin"}},
	}))

	const edited = "one\ntwo 😀 grin\nthree\n"

	for name, wait := range map[string]func(string, func(copied) bool) copied{"the one who changed it": first, "the other": second} {
		if got := wait("the change", func(held copied) bool { return held.Version == changed.Version }); got.text != edited || got.Origin != "first" || !got.Dirty {
			t.Errorf("after a change, %s holds %+v, want %q from first, unsaved", name, got, edited)
		}
	}

	if refusal := refused(t, server, "documents.change", with(params{"version": opened.Version, "changes": []params{{"text": "late"}}})); refusal.Code != api.CodeConflict {
		t.Errorf("a change against an older version was refused with %s %q, want a conflict", refusal.Code, refusal.Message)
	}

	call[jsontext.Value](t, server, "documents.save", at)
	second("the save", func(held copied) bool { return !held.Dirty })

	if saved, err := os.ReadFile(file); err != nil || string(saved) != edited {
		t.Errorf("after a save the file holds %q (%v), want %q", saved, err, edited)
	}

	// The file changes under a document with nothing unsaved: it follows.
	if err := os.WriteFile(file, []byte("one\ntwo 😀 grin\nthree\nfour\n"), 0o644); err != nil {
		t.Fatal(err)
	}

	followed := second("the file's change", func(held copied) bool { return strings.HasSuffix(held.text, "four\n") })
	if followed.Origin != "disk" || followed.Dirty {
		t.Errorf("after the file changed under a saved document, a follower holds %+v, want the file's text from disk", followed)
	}

	// The file changes under unsaved text: a conflict, which a merge
	// settles keeping both.
	call[workspace.Revision](t, server, "documents.change", with(params{
		"version": followed.Version,
		"changes": []params{{"range": params{"start": params{"line": 0, "character": 0}, "end": params{"line": 0, "character": 3}}, "text": "ONE"}},
	}))

	if err := os.WriteFile(file, []byte("one\ntwo 😀 grin\nthree\nFOUR\n"), 0o644); err != nil {
		t.Fatal(err)
	}

	second("the conflict", func(held copied) bool { return held.Conflict })

	if refusal := refused(t, server, "documents.save", at); refusal.Code != api.CodeConflict {
		t.Errorf("a save over a file that changed was refused with %s %q, want a conflict", refusal.Code, refusal.Message)
	}

	call[workspace.Revision](t, server, "documents.reload", with(params{"merge": true}))

	const merged = "ONE\ntwo 😀 grin\nthree\nFOUR\n"

	if got := second("the merge", func(held copied) bool { return held.Origin == "merge" }); got.text != merged || got.Conflict || !got.Dirty {
		t.Errorf("after a merge a follower holds %+v, want %q, unsaved and without a conflict", got, merged)
	}

	call[jsontext.Value](t, server, "documents.save", at)

	if saved, err := os.ReadFile(file); err != nil || string(saved) != merged {
		t.Errorf("after the merge was saved the file holds %q (%v), want %q", saved, err, merged)
	}
}

// spliced applies an edit to a text the way a JavaScript client would:
// by UTF-16 units.
func spliced(text string, edit workspace.Edit) string {
	if edit.Range == nil {
		return edit.Text
	}

	lines := strings.SplitAfter(text, "\n")

	at := func(p workspace.Position) int {
		return len(utf16.Encode([]rune(strings.Join(lines[:p.Line], "")))) + p.Character
	}

	units := utf16.Encode([]rune(text))

	return string(utf16.Decode(units[:at(edit.Range.Start)])) + edit.Text + string(utf16.Decode(units[at(edit.Range.End):]))
}

// uploading sends the head of a PUT of a.txt's bytes in dir on a
// connection of its own, so a test can send the body as slowly, as brokenly
// or as largely as it likes, and read the answer itself.
func uploading(t *testing.T, server *rig, dir, head string) (net.Conn, *bufio.Reader) {
	t.Helper()

	conn, err := (&net.Dialer{}).DialContext(t.Context(), "unix", server.socket)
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

// unchanged fails the test unless dir holds a.txt as it was and nothing
// else.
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

// TestABrokenUploadLeavesTheFileAsItWas sends part of a file's new bytes
// and then something that isn't the rest of them.
func TestABrokenUploadLeavesTheFileAsItWas(t *testing.T) {
	t.Parallel()

	dir := realTempDir(t)
	was := []byte("what the file held before\n")

	if err := os.WriteFile(filepath.Join(dir, "a.txt"), was, 0o644); err != nil {
		t.Fatal(err)
	}

	server := start(t, newPlace(t))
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

// TestAStalledUploadHoldsUpNoOtherWrite starts an upload that stops
// sending partway, and writes another file meanwhile.
func TestAStalledUploadHoldsUpNoOtherWrite(t *testing.T) {
	t.Parallel()

	dir := realTempDir(t)
	was := []byte("what the file held before\n")

	if err := os.WriteFile(filepath.Join(dir, "a.txt"), was, 0o644); err != nil {
		t.Fatal(err)
	}

	server := start(t, newPlace(t))
	conn, answers := uploading(t, server, dir, "Content-Length: 100000\r\nExpect: 100-continue\r\n")

	// The server asks for the body once it starts reading it.
	asked, err := http.ReadResponse(answers, nil)
	if err != nil || asked.StatusCode != http.StatusContinue {
		t.Fatalf("the upload was answered %v (%v), want 100 Continue", asked, err)
	}

	_ = asked.Body.Close()

	if _, err = fmt.Fprint(conn, "partial!!\n"); err != nil {
		t.Fatal(err)
	}

	ctx, cancel := context.WithTimeout(t.Context(), within)
	defer cancel()

	err = server.owner.Call(ctx, "files.write", params{"folder": dir, "path": "b.txt", "text": "an agent's edit\n"}, nil)
	if err != nil {
		t.Fatalf("files.write of another file while an upload stalled: %v", err)
	}

	now, err := os.ReadFile(filepath.Join(dir, "a.txt"))
	if err != nil || !bytes.Equal(now, was) {
		t.Errorf("while its upload stalls, a.txt holds %q (%v), want %q as it was", now, err, was)
	}
}

// TestAnOversizedUploadIsRefused sends more than a file may be over HTTP,
// once saying so up front and once without saying.
func TestAnOversizedUploadIsRefused(t *testing.T) {
	t.Parallel()

	// limit is the most a file sent over HTTP may hold.
	const limit = 100 << 20

	dir := realTempDir(t)
	was := []byte("what the file held before\n")

	if err := os.WriteFile(filepath.Join(dir, "a.txt"), was, 0o644); err != nil {
		t.Fatal(err)
	}

	server := start(t, newPlace(t))

	_, answers := uploading(t, server, dir, fmt.Sprintf("Content-Length: %d\r\n", limit+1))

	answer, err := http.ReadResponse(answers, nil)
	if err != nil || answer.StatusCode != http.StatusRequestEntityTooLarge {
		t.Fatalf("an upload that says it is over the limit was answered %v (%v), want 413", answer, err)
	}

	_ = answer.Body.Close()

	unchanged(t, dir, was, "an upload that says it is over the limit")

	conn, answers := uploading(t, server, dir, "Transfer-Encoding: chunked\r\n")

	// The body stops a little past the limit, so a server without one
	// answers too.
	go func() {
		chunk := make([]byte, 1<<20)

		for range limit>>20 + 2 {
			if _, failed := fmt.Fprintf(conn, "%x\r\n%s\r\n", len(chunk), chunk); failed != nil {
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

	server := start(t, newPlace(t))

	call[struct{}](t, server, "files.write", params{"folder": dir, "path": "link.txt", "text": "through the link\n"})
	call[struct{}](t, server, "files.write", params{"folder": dir, "path": "shared.txt", "text": "through one name\n"})

	if info, err := os.Lstat(filepath.Join(dir, "link.txt")); err != nil || info.Mode()&fs.ModeSymlink == 0 {
		t.Errorf("after a write through it, link.txt is %v, %v; want it still a symlink", info, err)
	}

	for name, want := range map[string]string{"target.txt": "through the link\n", "other-name.txt": "through one name\n"} {
		if got, err := os.ReadFile(filepath.Join(dir, name)); err != nil || string(got) != want {
			t.Errorf("%s holds %q, %v; want %q", name, got, err, want)
		}
	}
}
