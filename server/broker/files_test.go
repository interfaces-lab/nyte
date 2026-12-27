package broker_test

import (
	"fmt"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"testing"

	"github.com/interfaces-lab/nyte/server/internal/gittest"
	"github.com/interfaces-lab/nyte/server/internal/nytetest/enginetest"
)

func write(t *testing.T, folder string, files map[string]string) {
	t.Helper()
	for name, text := range files {
		path := filepath.Join(folder, name)
		if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(path, []byte(text), 0o600); err != nil {
			t.Fatal(err)
		}
	}
}

func numbered(from, through int, line func(int) string) string {
	lines := make([]string, 0, through-from+1)
	for n := from; n <= through; n++ {
		lines = append(lines, fmt.Sprintf("%d\t%s", n, line(n)))
	}
	return strings.Join(lines, "\n")
}

func TestReadAnswersWithTheFilesNumberedLines(t *testing.T) {
	t.Parallel()
	folder := realTempDir(t)
	long := "a" + strings.Repeat("é", 1500)
	wide := strings.Repeat("w", 1000)
	write(t, folder, map[string]string{
		"notes.txt": "one\ntwo\r\nthree",
		"empty.txt": "",
		"blank.txt": "\n",
		"long.txt":  long + "\nshort\n",
		"many.txt":  numberedText(2500, strconv.Itoa),
		"wide.txt":  numberedText(100, func(int) string { return wide }),
		"sub/a.txt": "a\n",
	})

	wideShown := 0
	for size := len(fmt.Sprintf("%d\t%s", 1, wide)); size <= 32<<10; size += 1 + len(fmt.Sprintf("%d\t%s", wideShown+1, wide)) {
		wideShown++
	}
	cases := []struct {
		name    string
		input   params
		outcome string
		says    string
	}{
		{name: "a file comes back as numbered lines", input: params{"path": "notes.txt"}, outcome: "ok", says: "1\tone\n2\ttwo\n3\tthree"},
		{name: "offset and limit pick the lines and say where to go on", input: params{"path": "notes.txt", "offset": 2, "limit": 1}, outcome: "ok", says: "2\ttwo\n… 1 more line; continue with offset 3."},
		{name: "an empty file says so", input: params{"path": "empty.txt"}, outcome: "ok", says: "empty.txt is empty."},
		{name: "a file of one empty line has one line", input: params{"path": "blank.txt"}, outcome: "ok", says: "1\t"},
		{name: "an offset past the end is an error", input: params{"path": "notes.txt", "offset": 9}, outcome: "error", says: "3 lines"},
		{name: "a file past 2000 lines is cut and says how to go on", input: params{"path": "many.txt"}, outcome: "ok", says: numbered(1, 2000, strconv.Itoa) + "\n… 500 more lines; continue with offset 2001."},
		{name: "reading on from where it was cut", input: params{"path": "many.txt", "offset": 2001}, outcome: "ok", says: numbered(2001, 2500, strconv.Itoa)},
		{name: "a file past 32 KB is cut at a whole line and says how to go on", input: params{"path": "wide.txt"}, outcome: "ok", says: numbered(1, wideShown, func(int) string { return wide }) + fmt.Sprintf("\n… %d more lines; continue with offset %d.", 100-wideShown, wideShown+1)},
		{name: "a long line is cut on a whole character and says how much", input: params{"path": "long.txt"}, outcome: "ok", says: "1\t" + long[:1999] + "… [1002 more bytes on this line]\n2\tshort"},
		{name: "a folder is an error that points to list", input: params{"path": "sub"}, outcome: "error", says: "list"},
	}

	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			t.Parallel()
			saved := calling(t, folder, "read", c.input).call().End().Decode[message]("entry.message")
			if saved.Outcome != c.outcome || !strings.Contains(saved.text(), c.says) {
				t.Errorf("read %v answered %s:\n%s\nwant %s with:\n%s", c.input, saved.Outcome, clip(saved.text()), c.outcome, clip(c.says))
			}
			if c.outcome == "ok" && saved.text() != c.says {
				t.Errorf("read %v answered:\n%s\nwant exactly:\n%s", c.input, clip(saved.text()), clip(c.says))
			}
		})
	}
}

func TestReadAndListReachPastTheChatsFolder(t *testing.T) {
	t.Parallel()
	folder, elsewhere := realTempDir(t), realTempDir(t)
	write(t, folder, map[string]string{"notes.txt": "mine\n"})
	write(t, elsewhere, map[string]string{"other.txt": "theirs\n", "sub/deep.txt": "deep\n", "debug.log": "log\n"})
	if err := os.Symlink(filepath.Join(elsewhere, "other.txt"), filepath.Join(folder, "link.txt")); err != nil {
		t.Fatal(err)
	}

	cases := []struct {
		name    string
		folder  string
		home    map[string]string
		tool    string
		input   params
		outcome string
		says    string
	}{
		{name: "an absolute path outside the folder reads", folder: folder, tool: "read", input: params{"path": filepath.Join(elsewhere, "other.txt")}, outcome: "ok", says: "1\ttheirs"},
		{name: "a relative path out of the folder reads", folder: folder, tool: "read", input: params{"path": "../" + filepath.Base(elsewhere) + "/other.txt"}, outcome: "ok", says: "1\ttheirs"},
		{name: "a link out of the folder reads where it leads", folder: folder, tool: "read", input: params{"path": "link.txt"}, outcome: "ok", says: "1\ttheirs"},
		{name: "~/ is the owner's home", folder: folder, home: map[string]string{"profile.txt": "at home\n"}, tool: "read", input: params{"path": "~/profile.txt"}, outcome: "ok", says: "1\tat home"},
		{name: "a chat with no folder reads relative to the home", home: map[string]string{"profile.txt": "at home\n"}, tool: "read", input: params{"path": "profile.txt"}, outcome: "ok", says: "1\tat home"},
		{name: "a missing file says the path as it was given", tool: "read", input: params{"path": "~/gone.txt"}, outcome: "error", says: "~/gone.txt"},
		{name: "an absolute folder outside a repository lists everything", folder: folder, tool: "list", input: params{"path": elsewhere}, outcome: "ok", says: "debug.log\nother.txt\nsub/"},
		{name: "a chat with no folder lists the home", home: map[string]string{"profile.txt": "at home\n", "notes/a.txt": "a\n"}, tool: "list", input: params{}, outcome: "ok", says: "notes/\nprofile.txt"},
		{name: "~ lists the home", folder: folder, home: map[string]string{"profile.txt": "at home\n"}, tool: "list", input: params{"path": "~"}, outcome: "ok", says: "profile.txt"},
	}

	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			t.Parallel()
			s := connect(t)
			write(t, s.app.UserHome(), c.home)
			create := params{}
			if c.folder != "" {
				create["folder"] = c.folder
			}
			made := s.start("go", create)
			made.makes(enginetest.ToolCall("c1", c.tool, c.input))
			saved := made.call().End().Decode[message]("entry.message")
			if saved.Outcome != c.outcome || !strings.Contains(saved.text(), c.says) || c.outcome == "ok" && saved.text() != c.says {
				t.Errorf("%s %v answered %s:\n%s\nwant %s:\n%s", c.tool, c.input, saved.Outcome, saved.text(), c.outcome, c.says)
			}
		})
	}
}

func numberedText(lines int, line func(int) string) string {
	var text strings.Builder
	for n := 1; n <= lines; n++ {
		text.WriteString(line(n) + "\n")
	}
	return text.String()
}

func clip(s string) string {
	if len(s) <= 400 {
		return s
	}
	return s[:200] + "\n[…]\n" + s[len(s)-200:]
}

func TestListShowsAFolderAndLeavesOutWhatGitIgnores(t *testing.T) {
	t.Parallel()
	r := gittest.New(t)
	r.Write(".gitignore", "build/\n*.log\n")
	r.Write("README.md", "hi\n")
	r.Write("src/main.go", "package main\n")
	r.Write("src/gen/out.go", "package gen\n")
	r.Write("src/.gitignore", "gen/\n")
	r.Write("build/app", "binary\n")
	r.Write("build/cache/x", "x\n")
	r.Write("debug.log", "log\n")
	r.Commit("start")
	if err := os.Mkdir(filepath.Join(r.Dir, "empty"), 0o755); err != nil {
		t.Fatal(err)
	}

	cases := []struct {
		name    string
		input   params
		outcome string
		says    string
	}{
		{name: "the chat's folder when no path is given", input: params{}, outcome: "ok", says: ".gitignore\nREADME.md\nempty/\nsrc/\nLeft out because git ignores them: build/, debug.log."},
		{name: "a folder below, with its own ignore file", input: params{"path": "src"}, outcome: "ok", says: ".gitignore\nmain.go\nLeft out because git ignores them: gen/."},
		{name: "a folder git ignores lists everything in it and says so", input: params{"path": "build"}, outcome: "ok", says: "app\ncache/\ngit ignores this folder and everything in it."},
		{name: "a folder inside an ignored folder says so too", input: params{"path": "build/cache"}, outcome: "ok", says: "x\ngit ignores this folder and everything in it."},
		{name: "limit cuts the entries and says how many are left", input: params{"limit": 2}, outcome: "ok", says: ".gitignore\nREADME.md\n… 2 more entries; pass a larger limit to see them.\nLeft out because git ignores them: build/, debug.log."},
		{name: "an empty folder says so", input: params{"path": "empty"}, outcome: "ok", says: "empty is empty."},
		{name: "a file is an error that points to read", input: params{"path": "README.md"}, outcome: "error", says: "read"},
		{name: "a missing folder is an error", input: params{"path": "gone"}, outcome: "error", says: "gone"},
	}

	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			t.Parallel()
			saved := calling(t, r.Dir, "list", c.input).call().End().Decode[message]("entry.message")
			if saved.Outcome != c.outcome || !strings.Contains(saved.text(), c.says) {
				t.Errorf("list %v answered %s:\n%s\nwant %s with:\n%s", c.input, saved.Outcome, saved.text(), c.outcome, c.says)
			}
			if c.outcome == "ok" && saved.text() != c.says {
				t.Errorf("list %v answered:\n%s\nwant exactly:\n%s", c.input, saved.text(), c.says)
			}
		})
	}
}

func TestEditReplacesAFileWithoutOldAndTakesTheLinesReadShows(t *testing.T) {
	t.Parallel()

	cases := []struct {
		name  string
		has   string
		input params
		left  string
		says  string
	}{
		{name: "an empty file takes the whole text", input: params{"new": "one\n"}, left: "one\n", says: "Replaced all of "},
		{name: "lines of a CRLF file are found as read shows them, and keep its line ends", has: "one\r\ntwo\r\nthree\r\n", input: params{"old": "one\ntwo", "new": "1\n2"}, left: "1\r\n2\r\nthree\r\n", says: "Edited "},
		{name: "without old the whole file is replaced", has: "one\ntwo\n", input: params{"new": "three\n"}, left: "three\n", says: "Replaced all of "},
		{name: "a CRLF file replaced whole keeps its line ends", has: "one\r\ntwo\r\n", input: params{"new": "1\n2\n"}, left: "1\r\n2\r\n", says: "Replaced all of "},
		{name: "a file that isn't text is not replaced", has: "a\xffb", input: params{"new": "two\n"}, left: "a\xffb", says: "Couldn't edit "},
	}

	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			t.Parallel()

			folder := realTempDir(t)
			write(t, folder, map[string]string{"notes.txt": c.has})
			c.input["path"] = "notes.txt"
			saved := calling(t, folder, "edit", c.input).call().End().Decode[message]("entry.message")
			left, err := os.ReadFile(filepath.Join(folder, "notes.txt"))
			if err != nil || string(left) != c.left || !strings.HasPrefix(saved.text(), c.says) {
				t.Errorf("edit answered %q (%s) and left %q, %v; want %q and %q", saved.text(), saved.Outcome, left, err, c.says, c.left)
			}
		})
	}
}

func TestReplacingAWholeFileRecordsItsChange(t *testing.T) {
	t.Parallel()

	folder := realTempDir(t)
	write(t, folder, map[string]string{"notes.txt": "one\ntwo\n"})
	edits := calling(t, folder, "edit", params{"path": "notes.txt", "new": "one\nthree\nfour\n"}).call().End().Decode[[]struct {
		Status  string `json:"status"`
		Added   int    `json:"added"`
		Removed int    `json:"removed"`
	}]("entry.message.edits")
	if len(edits) != 1 || edits[0].Status != "modified" || edits[0].Added != 2 || edits[0].Removed != 1 {
		t.Errorf("replacing a file recorded %+v, want it modified with 2 lines added and 1 removed", edits)
	}
}
