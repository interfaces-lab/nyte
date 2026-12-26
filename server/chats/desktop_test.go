package chats_test

import (
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/interfaces-lab/nyte/server/internal/nytetest"
)

func TestChatSearchAndPinsSurviveRestart(t *testing.T) {
	t.Parallel()
	a := nytetest.New(t)
	owner := a.Owner()
	chat := nytetest.NewID("chat")
	owner.Call("chats.create", params{"id": chat, "title": "Morning notes"}).AssertOK()
	created := owner.Call("chats.list", params{}).String("chats.0.created_at")
	owner.Call("chats.create", params{"id": nytetest.NewID("chat"), "title": "Evening"}).AssertOK()
	accented := nytetest.NewID("chat")
	owner.Call("chats.create", params{"id": accented, "title": "Über ΟΔΟΣ"}).AssertOK()
	owner.Call("chats.update", params{"chat": chat, "pinned": true}).AssertOK()
	a.Restart()
	for _, query := range []string{"über", "ÜBER", "οδος"} {
		owner.Call("chats.list", params{"query": query}).JSON().Count("chats", 1).Equals("chats.0.id", accented)
	}
	owner.Call("chats.list", params{"query": "NOTES"}).JSON().Count("chats", 1).Equals("chats.0.id", chat).Equals("chats.0.created_at", created).Equals("chats.0.pinned", true)
	watching := owner.Watch("chats.watch", params{})
	watching.Next().Equals("chats.0.pinned", true)
	owner.Call("chats.update", params{"chat": chat, "pinned": false}).AssertOK()
	watching.Next().Equals("chats.0.id", chat).Missing("chats.0.pinned")
}

func TestAnInboxPreviewCanBeReadInFullBeforeEditing(t *testing.T) {
	t.Parallel()
	s := play(t)
	s.say("first", "")
	s.claims()
	path := filepath.Join(t.TempDir(), "notes.txt")
	if err := os.WriteFile(path, []byte("notes"), 0o600); err != nil {
		t.Fatal(err)
	}
	text := strings.Repeat("a", 1024) + " keep this suffix"
	entry := nytetest.NewID("entry")
	owner := s.Owner()
	owner.Call("chats.send", params{"chat": s.chat, "id": entry, "text": text, "files": []params{{"path": path}}, "delivery": "queue"}).AssertOK()
	seen := owner.Watch("turns.watch", params{"chat": s.chat})
	seen.Next().Equals("inbox.0.clipped", len(text)).Equals("inbox.0.files.0.path", path)
	owner.Call("chats.read", params{"chat": s.chat, "full_inbox": true}).JSON().Missing("inbox.0.clipped").Equals("inbox.0.text", text).Equals("inbox.0.files.0.path", path)
	s.held.Finish()
	seen.Until(func(j *nytetest.JSON) bool { return len(j.Decode[[]turn]("turns")) == 2 }).Equals("turns.1.files.0.path", path).Equals("turns.1.text", text).Has("turns.1.sequence")
}

func TestPinnedChatsRemainVisibleOutsideTheLatestPage(t *testing.T) {
	t.Parallel()
	owner := nytetest.New(t).Owner()
	pin := nytetest.NewID("chat")
	owner.Call("chats.create", params{"id": pin}).AssertOK()
	owner.Call("chats.update", params{"chat": pin, "pinned": true}).AssertOK()
	for range 2 {
		owner.Call("chats.create", params{"id": nytetest.NewID("chat")}).AssertOK()
	}
	owner.Watch("chats.watch", params{"limit": 1}).Next().Count("chats", 1).Equals("more", true).Equals("pinned.0.id", pin)
}
