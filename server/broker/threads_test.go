package broker_test

import (
	"regexp"
	"strings"
	"testing"

	"github.com/interfaces-lab/nyte/server/internal/nytetest"
)

var startedChat = regexp.MustCompile(`^Started chat (chat_[0-9a-f-]{36})\.$`)

func TestThreadStartStartsATopLevelChatThatReportsToNoOne(t *testing.T) {
	t.Parallel()

	cases := []struct {
		name     string
		input    params
		title    string
		model    modelName
		thinking string
	}{
		{name: "with the caller's folder, model and thinking", input: params{"prompt": "fix the build\nCI is red."}, title: "fix the build", model: modelName{Provider: "acme", ID: "first"}, thinking: "high"},
		{name: "with its own title and model", input: params{"prompt": "fix the build", "title": "Build fix", "model": "acme/second"}, title: "Build fix", model: modelName{Provider: "acme", ID: "second"}},
	}

	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			t.Parallel()
			folder := realTempDir(t)
			r := connect(t)
			parent := r.start("go", params{"folder": folder, "model": params{"provider": "acme", "id": "first"}, "thinking": "high"})

			started := parent.used("thread_start", c.input)
			id := startedChat.FindStringSubmatch(started.text())
			if started.Outcome != "ok" || id == nil {
				t.Fatalf("thread_start answered %q (%s), want the chat it started", started.text(), started.Outcome)
			}
			parent.Reply("started it")
			parent.Finish()

			opened := r.next()
			read := opened.read()
			if opened.Chat != id[1] || opened.at.Parent != nil || opened.at.Folder != folder || opened.at.Model == nil || *opened.at.Model != c.model {
				t.Errorf("the started chat is %+v, want %s with no parent in %s with %+v", opened.at, id[1], folder, c.model)
			}
			if c.thinking == "" {
				opened.Missing("thinking")
			} else {
				opened.Equals("thinking", c.thinking)
			}
			if got := r.owner.Call("chats.read", params{"chat": opened.Chat}).String("chat.title"); got != c.title {
				t.Errorf("the started chat is titled %q, want %q", got, c.title)
			}
			if len(read.Turns) != 1 || read.Turns[0].Text != c.input["prompt"] || read.Turns[0].From != "" {
				t.Errorf("the started chat begins with %+v, want the prompt as the owner's message", read.Turns)
			}
		})
	}
}

func TestThreadStartRefusesWhatItCantStart(t *testing.T) {
	t.Parallel()

	cases := []struct {
		name  string
		input params
		says  string
	}{
		{name: "an empty prompt", input: params{"prompt": " "}, says: "prompt"},
		{name: "a model not named as provider/id", input: params{"prompt": "go", "model": "second"}, says: "second"},
		{name: "a folder that isn't there", input: params{"prompt": "go", "workspace": "/nowhere/at/all"}, says: "/nowhere/at/all"},
		{name: "a relative folder", input: params{"prompt": "go", "workspace": "."}, says: "No folder is ."},
	}

	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			t.Parallel()
			got := connect(t).start("go", nil).used("thread_start", c.input)
			if got.Outcome != "error" || !strings.Contains(got.text(), c.says) {
				t.Errorf("thread_start answered %q (%s), want an error saying %q", got.text(), got.Outcome, c.says)
			}
		})
	}
}

func TestThreadListShowsTheOtherTopLevelChatsInTheFolder(t *testing.T) {
	t.Parallel()

	here, there := realTempDir(t), realTempDir(t)
	r := connect(t)
	made := map[string]string{}
	for _, chat := range []struct{ title, folder string }{{"Logs here", here}, {"Docs \"there\"", there}, {"Cache here", here}} {
		id := nytetest.NewID("chat")
		r.owner.Call("chats.create", params{"id": id, "title": chat.title, "folder": chat.folder}).AssertOK()
		made[chat.title] = id
	}
	r.owner.Call("chats.send", params{"chat": made["Logs here"], "id": nytetest.NewID("entry"), "text": "read the logs"}).AssertOK()
	busy := r.next()

	caller := r.start("go", params{"folder": here})
	list := func(input params) string {
		t.Helper()
		got := caller.used("thread_list", input)
		if got.Outcome != "ok" {
			t.Fatalf("thread_list answered %q (%s), want ok", got.text(), got.Outcome)
		}
		return got.text()
	}

	row := regexp.MustCompile(`^- (chat_\S+) "(.*)" in (\S+), (working|idle), active \d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$`)
	lines := strings.Split(list(params{}), "\n")
	if len(lines) != 2 {
		t.Fatalf("thread_list listed %q, want the two other chats in %s", lines, here)
	}
	for i, want := range []struct{ title, state string }{{"Logs here", "working"}, {"Cache here", "idle"}} {
		got := row.FindStringSubmatch(lines[i])
		if len(got) < 5 || got[1] != made[want.title] || got[2] != want.title || got[3] != here || got[4] != want.state {
			t.Errorf("thread_list's row %d is %q, want %s %q in %s, %s", i, lines[i], made[want.title], want.title, here, want.state)
		}
	}

	if got := list(params{"everywhere": true, "query": "THERE"}); !strings.HasPrefix(got, "- "+made[`Docs "there"`]+` "Docs "there"" in `+there) || strings.Count(got, "\n") != 0 {
		t.Errorf("thread_list everywhere matching THERE listed %q, want only the chat in %s", got, there)
	}
	if got := list(params{"query": "nothing like it"}); got != "No other chats match." {
		t.Errorf("thread_list with a query nothing matches answered %q", got)
	}
	busy.Finish()
}

func TestThreadListFindsTheFoldersChatsBelowManyNewerOnes(t *testing.T) {
	t.Parallel()

	here, there := realTempDir(t), realTempDir(t)
	r := connect(t)
	caller := r.start("go", params{"folder": here})
	old := nytetest.NewID("chat")
	r.owner.Call("chats.create", params{"id": old, "title": "Old logs", "folder": here}).AssertOK()
	for range 201 {
		r.owner.Call("chats.create", params{"id": nytetest.NewID("chat"), "folder": there}).AssertOK()
	}

	if got := caller.used("thread_list", params{}); !strings.HasPrefix(got.text(), "- "+old+` "Old logs"`) || strings.Count(got.text(), "\n") != 0 {
		t.Errorf("thread_list listed %q, want the folder's one other chat", got.text())
	}
}
