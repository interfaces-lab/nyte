package imports_test

import (
	"database/sql"
	_ "embed"
	"fmt"
	"log/slog"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"github.com/interfaces-lab/nyte/server/internal/nytetest"
	"github.com/interfaces-lab/nyte/server/modules/imports"
)

const (
	toolsChat    = "218e1a0e-9fe5-4d17-b3b1-1a27f69a91ca"
	archivedChat = "1c5a2af6-6895-4890-b375-07220d7145a1"
	forkedChat   = "441c280f-e13f-4b4b-a351-3c99dcb7ae78"
)

// nyte033 is what Nyte 0.3.3 itself wrote for a pinned chat whose run called
// two tools at once and then one that failed, a copy of it, an archived chat
// and a subagent's. The folder they ran in reads {folder}.
//
//go:embed testdata/nyte-0.3.3.sql
var nyte033 string

func TestTheChatsOfNyte03AreBroughtOverOnce(t *testing.T) {
	t.Parallel()

	app := nytetest.New(t)
	folder, path := t.TempDir(), filepath.Join(t.TempDir(), "nyte.db")
	old, err := sql.Open("sqlite", "file:"+path+"?_pragma=journal_mode(WAL)")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := old.ExecContext(t.Context(), strings.ReplaceAll(nyte033, "{folder}", folder)); err != nil {
		t.Fatal(err)
	}
	if err := old.Close(); err != nil {
		t.Fatal(err)
	}
	app.Engine().Call("engine.publish", params{"providers": []params{{
		"id": "test", "name": "Test", "kind": "api", "configured": true, "sign_in": []params{}, "accounts": []params{}, "models": []params{{"id": "model", "name": "Model"}},
	}}}).AssertOK()

	log := slog.New(slog.NewTextHandler(t.Output(), nil))
	app.Server().Port(t.Context(), path, log)

	chat := imports.ChatOf("nyte", toolsChat).String()
	type listed struct {
		ID     string `json:"id"`
		Title  string `json:"title"`
		Folder string `json:"folder"`
		Pinned bool   `json:"pinned"`
	}
	chats := app.Owner().Call("chats.list", params{}).Decode[[]listed]("chats")
	for _, want := range []listed{{chat, "The tools chat", folder, true}, {imports.ChatOf("nyte", forkedChat).String(), "The tools chat", folder, false}} {
		if !slices.Contains(chats, want) {
			t.Errorf("the chats are %+v, want %+v among them", chats, want)
		}
	}
	if len(chats) != 2 {
		t.Errorf("%d chats are listed, want the two that aren't archived or a subagent's", len(chats))
	}
	app.Owner().Call("chats.read", params{"chat": imports.ChatOf("nyte", archivedChat).String()}).JSON().
		Equals("chat.title", "An archived chat").Equals("chat.archived", true)
	app.Owner().Watch("workspaces.watch", params{}).Next().Count("workspaces", 1).Equals("workspaces.0.path", folder)

	app.Owner().Call("chats.send", params{"chat": chat, "id": nytetest.NewID("entry"), "text": "Go on"}).AssertOK()
	claimed := app.Engine().Watch("runs.claim", params{"wait": true}).Next()
	claimed.Equals("model.provider", "test").Equals("model.id", "model")
	var said []string
	for _, entry := range claimed.Decode[[]struct {
		Message struct {
			Role    string `json:"role"`
			Call    string `json:"call"`
			Outcome string `json:"outcome"`
			Parts   []struct {
				Type string `json:"type"`
				Text string `json:"text"`
				ID   string `json:"id"`
				Name string `json:"name"`
				Path string `json:"path"`
			} `json:"parts"`
		} `json:"message"`
	}]("history") {
		line := []string{entry.Message.Role + entry.Message.Call + entry.Message.Outcome}
		for _, part := range entry.Message.Parts {
			line = append(line, fmt.Sprintf("%s(%s%s%s)", part.Type, part.ID, part.Name, part.Text))
			if part.Type != "file" {
				continue
			}
			if content, err := os.ReadFile(part.Path); err != nil || string(content) != "png bytes" {
				t.Errorf("the file sent with the message reads %q, %v", content, err)
			}
		}
		said = append(said, strings.Join(line, " "))
	}
	want := []string{
		"user text(Use the tools on @src/a.ts) file(shot.png)",
		"assistant text(Looking.) tool_call(c1look) tool_call(c2look)",
		`toolc1ok text(saw {"path":"a"})`,
		`toolc2ok text(saw {"path":"b"})`,
		"assistant tool_call(c1_2broken)",
		"toolc1_2error text(It broke.)",
		"assistant text(All done.)",
		"user text(And again.)",
		"assistant text(Again.)",
		"user text(Go on)",
	}
	if !slices.Equal(said, want) {
		t.Errorf("the chat holds\n%s\nwant\n%s", strings.Join(said, "\n"), strings.Join(want, "\n"))
	}

	app.Owner().Call("chats.delete", params{"chat": chat, "stop": true}).AssertOK()
	app.Server().Port(t.Context(), path, log)
	app.Owner().Call("chats.list", params{}).JSON().Count("chats", 1)
}
