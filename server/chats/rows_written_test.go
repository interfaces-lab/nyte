package chats_test

import (
	"database/sql"
	"fmt"
	"path/filepath"
	"strings"
	"testing"

	"github.com/interfaces-lab/nyte/server/internal/gittest"
	"github.com/interfaces-lab/nyte/server/internal/nytetest/enginetest"
)

// entryCeiling is the most a tool result's entry may hold: its text, cut at
// 64 KiB, and 256 edits of up to about 450 bytes, paths of 250 included.
// The owner's paths average 60 bytes.
const entryCeiling = 192 << 10

// rows reads every entry's body from the server's database, by ID.
func rows(t *testing.T, s *scene) map[string]string {
	t.Helper()

	db, err := sql.Open("sqlite", "file:"+filepath.Join(s.Home(), "nyte.db")+"?mode=ro")
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	read, err := db.QueryContext(t.Context(), "SELECT id, body FROM entries")
	if err != nil {
		t.Fatal(err)
	}
	bodies := map[string]string{}
	for read.Next() {
		var entry, body string
		if err := read.Scan(&entry, &body); err != nil {
			t.Fatal(err)
		}
		bodies[entry] = body
	}
	if err := read.Err(); err != nil {
		t.Fatal(err)
	}
	return bodies
}

func TestAMessageStreamedInPiecesIsSavedAsOneNewEntry(t *testing.T) {
	t.Parallel()

	s := play(t)
	s.say("go", "steer")
	s.claims()
	before := rows(t, s)

	var said strings.Builder
	for i := range 40 {
		fmt.Fprintf(&said, "piece %d of what the model says. ", i)
		s.held.Progress("said", "text", said.String())
	}
	saved := s.held.Reply(said.String())

	after := rows(t, s)
	for entry, body := range before {
		if after[entry] != body {
			t.Errorf("streaming a message changed entry %s; entries are only added", entry)
		}
	}
	if len(after) != len(before)+1 || after[saved] == "" {
		t.Errorf("streaming a message in 40 pieces left %d entries of %d, and the message saved is %q; want exactly one new entry, written once when it was saved", len(after), len(before), after[saved])
	}
}

func TestAToolResultThatRewroteATreeKeepsItsEntrySmall(t *testing.T) {
	t.Parallel()

	repo := gittest.New(t)
	s := start(t)
	s.chat = newID("chat")
	s.Owner().Call("chats.create", params{"id": s.chat, "folder": repo.Dir}).AssertOK()
	turn := s.say("format everything", "steer")
	s.claims()

	// Each file kept is a git hash-object, so the result writes new files,
	// one blob each, and not many more than the entry keeps.
	const wrote = 280
	edits := make([]params, wrote)
	for i := range edits {
		path := filepath.Join(repo.Dir, "src", strings.Repeat("deep/", 30), fmt.Sprintf("file%04d.go", i))
		edits[i] = params{"path": path, "new_text": fmt.Sprintf("package a // %d\n", i)}
	}
	s.held.Append(enginetest.ToolCall("format", "shell", params{"command": "gofmt -w ."})).AssertOK()
	result := s.held.Call("runs.result", params{"call": "format", "text": strings.Repeat("formatted\n", 10_000), "edits": edits}).JSON().Decode[struct {
		Entry struct {
			ID string `json:"id"`
		} `json:"entry"`
	}]("")

	body := rows(t, s)[result.Entry.ID]
	if len(body) > entryCeiling {
		t.Errorf("a tool result that wrote %d files takes %d bytes in its entry, over the %d it may: cap what grows with the result, as editRecords in chats/calls.go caps its edits", wrote, len(body), entryCeiling)
	}
	if kept := strings.Count(body, `"status":`); kept != 256 || !strings.Contains(body, fmt.Sprintf(`"more_edits":%d`, wrote-256)) {
		t.Errorf("the result's entry keeps %d edits; want the first 256 and more_edits %d", kept, wrote-256)
	}

	steps := s.Owner().Call("work.list", params{"chat": s.chat, "turn": turn}).Decode[[]map[string]any]("steps")
	if more := steps[len(steps)-1]["more_edits"]; more == nil || more.(float64) < wrote-256 {
		t.Errorf("the step says more_edits %v; want at least the %d files the entry left out", more, wrote-256)
	}
}
