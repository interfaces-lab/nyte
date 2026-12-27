package workspace_test

import (
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"github.com/interfaces-lab/nyte/server/internal/gittest"
	"github.com/interfaces-lab/nyte/server/internal/nytetest"
	"github.com/interfaces-lab/nyte/server/workspace"
)

type skippedFile struct {
	Path    string `json:"path"`
	Reason  string `json:"reason"`
	Message string `json:"message"`
}

// searchFor answers with the files a search finds, which are files many, by path.
func searchFor(server *nytetest.Client, query params, files int) []workspace.Found {
	search := server.Watch("files.search", query)
	found := make([]workspace.Found, files)
	for i := range found {
		found[i] = search.Next().Decode[workspace.Found]("")
	}
	search.End().AssertOK()
	slices.SortFunc(found, func(a, b workspace.Found) int { return strings.Compare(a.Path, b.Path) })
	return found
}

func assertText(t *testing.T, dir, path, want string) {
	t.Helper()

	got, err := os.ReadFile(filepath.Join(dir, path))
	if err != nil || string(got) != want {
		t.Errorf("%s holds %q (%v), want %q", path, got, err, want)
	}
}

func TestReplacingChangesTheMatchesASearchFound(t *testing.T) {
	t.Parallel()

	r := gittest.New(t)
	r.Write("a.txt", "Hello world\n😀 say hello\n")
	r.Write("b.txt", "nothing\nhello\n")
	r.Write("c.go", "v := getName(user)\nw := getAge(user)\n")
	server := nytetest.New(t).Owner()

	plain := params{"folder": r.Dir, "query": "hello"}
	found := searchFor(server, plain, 2)
	server.Call("files.replace", params{"folder": r.Dir, "query": "hello", "replacement": "bye $1", "files": found}).AssertOK().JSON().
		Equals("replaced", 3).Equals("files", 2).Missing("skipped")
	assertText(t, r.Dir, "a.txt", "bye $1 world\n😀 say bye $1\n")
	assertText(t, r.Dir, "b.txt", "nothing\nbye $1\n")

	pattern := params{"folder": r.Dir, "query": `get(?P<field>\w+)\((\w+)\)`, "regex": true, "case_sensitive": true}
	found = searchFor(server, pattern, 1)
	server.Call("files.replace", params{"folder": r.Dir, "query": pattern["query"], "regex": true, "case_sensitive": true, "replacement": "$2.${field}$$", "files": found}).AssertOK().JSON().
		Equals("replaced", 2).Equals("files", 1)
	assertText(t, r.Dir, "c.go", "v := user.Name$\nw := user.Age$\n")
}

func TestReplacingChangesEveryMatchOfALine(t *testing.T) {
	t.Parallel()
	if _, err := exec.LookPath("rg"); err != nil {
		t.Skip("this machine has no ripgrep")
	}

	r := gittest.New(t)
	r.Write("a.txt", "foo = foo + 1\n")
	server := nytetest.New(t).Owner()

	found := searchFor(server, params{"folder": r.Dir, "query": "foo"}, 1)
	server.Call("files.replace", params{"folder": r.Dir, "query": "foo", "replacement": "bar", "files": found}).AssertOK().JSON().
		Equals("replaced", 2).Equals("files", 1)
	assertText(t, r.Dir, "a.txt", "bar = bar + 1\n")
}

func TestReplacingChangesUnsavedTextWhereItIs(t *testing.T) {
	t.Parallel()

	r := gittest.New(t)
	r.Write("a.txt", "one\nhello\n")
	app := nytetest.New(t)
	typeIn(app, r.Dir, "a.txt", "one\nhello\ntyped\n")

	found := searchFor(app.Owner(), params{"folder": r.Dir, "query": "hello"}, 1)
	app.Owner().Call("files.replace", params{"folder": r.Dir, "query": "hello", "replacement": "bye", "files": found}).AssertOK().JSON().Equals("replaced", 1)

	readIn(app, r.Dir, "a.txt").Equals("text", "one\nbye\ntyped\n").Equals("dirty", true)
	assertText(t, r.Dir, "a.txt", "one\nhello\n")
}

func TestReplacingLeavesAFileThatChangedSinceTheSearch(t *testing.T) {
	t.Parallel()

	r := gittest.New(t)
	for _, path := range []string{"a.txt", "b.txt", "c.txt"} {
		r.Write(path, "hello\n")
	}
	server := nytetest.New(t).Owner()

	found := searchFor(server, params{"folder": r.Dir, "query": "hello"}, 3)
	r.Write("a.txt", "first\nhello\n")
	found[2].Matches[0].Length = 3

	got := server.Call("files.replace", params{"folder": r.Dir, "query": "hello", "replacement": "bye", "files": found}).AssertOK().JSON().
		Equals("replaced", 1).Equals("files", 1).Decode[[]skippedFile]("skipped")
	want := []skippedFile{
		{Path: "a.txt", Reason: "changed", Message: "line 1 of a.txt changed since the search"},
		{Path: "c.txt", Reason: "failed", Message: "the query doesn't match at line 1, column 1 of c.txt as the search found"},
	}
	if !slices.Equal(got, want) {
		t.Errorf("the replace skipped %+v, want %+v", got, want)
	}
	assertText(t, r.Dir, "a.txt", "first\nhello\n")
	assertText(t, r.Dir, "b.txt", "bye\n")
	assertText(t, r.Dir, "c.txt", "hello\n")
}

func TestReplacingLeavesTheMatchesLeftOut(t *testing.T) {
	t.Parallel()

	r := gittest.New(t)
	r.Write("a.txt", "hello\nhello\n")
	r.Write("b.txt", "hello\n")
	server := nytetest.New(t).Owner()

	found := searchFor(server, params{"folder": r.Dir, "query": "hello"}, 2)
	kept := []workspace.Found{{Path: "a.txt", Matches: found[0].Matches[1:]}}
	server.Call("files.replace", params{"folder": r.Dir, "query": "hello", "replacement": "bye", "files": kept}).AssertOK().JSON().
		Equals("replaced", 1).Equals("files", 1)

	assertText(t, r.Dir, "a.txt", "hello\nbye\n")
	assertText(t, r.Dir, "b.txt", "hello\n")
}

func TestReplacingLeavesWhatTheSearchDidNotShow(t *testing.T) {
	t.Parallel()

	r := gittest.New(t)
	long := strings.Repeat("a", 1200)
	r.Write("empty.txt", "\u00a0x\n")
	r.Write("long.txt", long+" two // foo\n")
	r.Write("crlf.txt", "one;two\r\nthree\r\n")
	server := nytetest.New(t).Owner()

	// ripgrep finds an empty match before the no-break space, where Go's \S matches it.
	empty := params{"folder": r.Dir, "query": `\S*`, "regex": true, "include": []string{"empty.txt"}}
	server.Call("files.replace", params{"folder": r.Dir, "query": `\S*`, "regex": true, "replacement": "> ", "files": searchFor(server, empty, 1)}).AssertOK()
	if got, _ := os.ReadFile(filepath.Join(r.Dir, "empty.txt")); !strings.HasSuffix(string(got), "\u00a0x\n") {
		t.Errorf("empty.txt holds %q, which lost text the search matched none of", got)
	}

	// A line is shown cut, so a change past the cut can't be seen.
	found := searchFor(server, params{"folder": r.Dir, "query": "foo"}, 1)
	r.Write("long.txt", long+" six // foo\n")
	server.Call("files.replace", params{"folder": r.Dir, "query": "foo", "replacement": "bar", "files": found}).AssertOK().JSON().Equals("replaced", 0)
	assertText(t, r.Dir, "long.txt", long+" six // foo\n")

	server.Call("files.replace", params{"folder": r.Dir, "query": ";", "replacement": "\n", "files": searchFor(server, params{"folder": r.Dir, "query": ";"}, 1)}).AssertOK()
	assertText(t, r.Dir, "crlf.txt", "one\r\ntwo\r\nthree\r\n")
}
