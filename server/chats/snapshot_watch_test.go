package chats_test

import (
	"slices"
	"strconv"
	"testing"

	"github.com/interfaces-lab/nyte/server/nytetest"
	"github.com/interfaces-lab/nyte/server/nytetest/enginetest"
)

// snapshot fails the test unless the event is a whole snapshot: it has every
// key a client replaces what it holds with, and none of the delta keys the
// feeds sent before.
func snapshot(j *nytetest.JSON, required ...string) {
	j.Missing("snapshot").Missing("deleted")

	for _, key := range required {
		j.Has(key)
	}

	if j.Decode[workChange]("").Live == nil {
		return
	}

	j.Missing("live.whole")

	for i := range j.Decode[[]any]("live.items") {
		j.Missing("live.items." + strconv.Itoa(i) + ".fresh")
	}
}

// first reads the first snapshot a new connection's watch sends.
func (s *scene) first(method string, input params) *nytetest.JSON {
	s.t.Helper()

	fresh := s.Owner().Dial()
	defer fresh.Close()

	return fresh.Watch(method, input).Next()
}

// reconnects fails the test unless a watch opened again starts from latest,
// the last event a watcher that stayed got.
func (s *scene) reconnects(label string, latest *nytetest.JSON, method string, input params) {
	s.t.Helper()

	if again := s.first(method, input); string(again.Raw("")) != string(latest.Raw("")) {
		s.t.Errorf("%s: a %s opened again first sent\n%s\nbut the watcher that stayed holds\n%s", label, method, again.Raw(""), latest.Raw(""))
	}
}

func TestChatsWatchReconnectMatchesLatestSnapshot(t *testing.T) {
	t.Parallel()

	s := start(t)
	w := s.Owner().Watch("chats.watch", params{})
	until := func(label string, match func(rows []row) bool) {
		t.Helper()

		latest := w.Until(func(j *nytetest.JSON) bool {
			snapshot(j, "chats")

			return match(j.Decode[[]row]("chats"))
		})
		s.reconnects(label, latest, "chats.watch", params{})
	}

	until("initial empty", func(rows []row) bool { return rows != nil && len(rows) == 0 })

	chatA := s.create()
	until("after create A", func(rows []row) bool { return slices.Equal(ids(rows), []string{chatA}) })

	chatB := s.create()
	until("after create B", func(rows []row) bool { return slices.Equal(ids(rows), []string{chatB, chatA}) })

	s.send(chatA, "go", "")
	until("after send A", func(rows []row) bool { return len(rows) == 2 && rows[0].ID == chatA && rows[0].Status == "queued" })

	s.Owner().Call("chats.update", params{"chat": chatA, "title": "Alpha"}).AssertOK()
	until("after rename A", func(rows []row) bool { return len(rows) == 2 && rows[0].ID == chatA && rows[0].Title == "Alpha" })

	s.claims()
	s.held.Append(enginetest.ToolCall("c1", "delegate", params{"task": "subtask", "background": true})).AssertOK()

	child := delegated(t, s.held.Call("tools.call", params{"call": "c1"}))
	s.held.Finish()

	until("with busy subagent", func(rows []row) bool {
		return len(rows) > 0 && rows[0].ID == chatA && rows[0].Status == "" && slices.Contains(ids(rows), child)
	})

	s.Owner().Call("chats.archive", params{"chat": chatB, "archived": true}).AssertOK()
	until("after archive B", func(rows []row) bool { return !slices.Contains(ids(rows), chatB) && slices.Contains(ids(rows), child) })

	s.Owner().Call("runs.stop", params{"chat": child, "run": s.read(child).Runs[0].ID}).AssertOK()
	until("after subagent stopped", func(rows []row) bool { return slices.Equal(ids(rows), []string{chatA}) })

	s.Owner().Call("chats.archive", params{"chat": chatB, "archived": false}).AssertOK()
	until("after unarchive B", func(rows []row) bool { return slices.Equal(ids(rows), []string{chatB, chatA}) })

	s.Owner().Call("chats.delete", params{"chat": chatA}).AssertOK()
	until("after delete A", func(rows []row) bool { return slices.Equal(ids(rows), []string{chatB}) })
}

func TestTurnsWatchReconnectMidStreamMatchesLatestSnapshot(t *testing.T) {
	t.Parallel()

	s := play(t)
	input := params{"chat": s.chat}
	w := s.Owner().Watch("turns.watch", input)
	until := func(label string, match func(got change) bool) {
		t.Helper()

		latest := w.Until(func(j *nytetest.JSON) bool {
			snapshot(j, "chat", "turns", "runs", "inbox")

			got := j.Decode[change]("")
			for _, tr := range got.Turns {
				if tr.Text == "" {
					t.Errorf("turn %s has no text in a snapshot: %s", tr.ID, j.Raw(""))
				}
			}

			return got.Chat.ID == s.chat && match(got)
		})
		s.reconnects(label, latest, "turns.watch", input)
	}

	until("initial empty", func(change) bool { return true })

	s.say("first prompt", "")
	until("after send turn 1", func(got change) bool {
		return len(got.Turns) == 1 && len(got.Runs) == 1 && got.Runs[0].Status == "queued"
	})

	s.claims()
	until("after claim", func(got change) bool { return len(got.Runs) == 1 && got.Runs[0].Status == "running" })

	s.held.Progress("r1", "text", "partial")
	s.held.Progress("retry_1", "retry", "overloaded")
	s.held.Progress("retry_2", "retry", "rate limited")
	until("latest retry while keeping the draft", func(got change) bool {
		return got.Live != nil && len(got.Live.Items) == 2 && got.Live.Items[0].Text == "partial" &&
			got.Live.Items[1].Kind == "retry" && got.Live.Items[1].Text == "rate limited"
	})

	s.held.Progress("t1", "thinking", "pondering")
	until("mid-stream thinking", func(got change) bool {
		return got.Live != nil && len(got.Live.Items) == 1 && got.Live.Items[0].Kind == "thinking" && got.Live.Items[0].Text == ""
	})

	s.held.Progress("r1", "text", "Hel")
	until("mid-stream text part 1", func(got change) bool {
		return got.Live != nil && len(got.Live.Items) == 2 && got.Live.Items[1].Text == "Hel"
	})

	s.held.Progress("r1", "text", "lo")
	until("mid-stream text part 2", func(got change) bool {
		return got.Live != nil && len(got.Live.Items) == 2 && got.Live.Items[1].Text == "Hello" && got.Live.Items[1].Offset == 0
	})

	s.call("c1")
	until("after tool call append", func(got change) bool {
		return got.Live == nil && len(got.Turns) == 1 && got.Turns[0].Work.Steps == 1 && got.Turns[0].Work.Last != ""
	})

	s.held.Progress("c1", "tool", "reading file...")
	until("mid-stream tool progress", func(got change) bool {
		return got.Live != nil && len(got.Live.Items) == 1 && got.Live.Items[0].Kind == "tool" && got.Live.Items[0].Text == ""
	})

	s.held.Respond("c1", "contents")
	until("after tool result", func(got change) bool {
		return got.Live == nil && len(got.Turns) == 1 && got.Turns[0].Work.Calls == 1
	})

	s.say("steer mid-run", "steer")
	until("with steer in inbox", func(got change) bool {
		return got.Waiting == 1 && len(got.Inbox) == 1 && got.Inbox[0].Text == "steer mid-run"
	})

	s.takes()
	until("after steer landed", func(got change) bool { return len(got.Turns) == 2 && got.Waiting == 0 && len(got.Inbox) == 0 })

	s.held.Progress("r2", "text", "Final answer")
	until("mid-stream final answer", func(got change) bool {
		return got.Live != nil && len(got.Live.Items) == 1 && got.Live.Items[0].Text == "Final answer"
	})

	s.held.Reply("Final answer")
	until("after final answer commit", func(got change) bool {
		return got.Live == nil && len(got.Turns) == 2 && got.Turns[1].Answer != nil && got.Turns[1].Answer.Text == "Final answer"
	})

	s.held.Finish()
	until("after finish", func(got change) bool { return len(got.Runs) == 1 && got.Runs[0].Status == "completed" })
}

func TestWorkWatchReconnectMidStreamMatchesLatestSnapshot(t *testing.T) {
	t.Parallel()

	s := play(t)
	turn := s.say("inspect", "")
	s.claims()

	input := params{"chat": s.chat, "turn": turn}
	w := s.Owner().Watch("work.watch", input)

	var latest *nytetest.JSON

	until := func(label string, match func(got workChange) bool) {
		t.Helper()

		latest = w.Until(func(j *nytetest.JSON) bool {
			snapshot(j, "steps")

			return match(j.Decode[workChange](""))
		})
		s.reconnects(label, latest, "work.watch", input)
	}

	until("initial empty", func(got workChange) bool { return got.Steps != nil && len(got.Steps) == 0 })

	s.held.Progress("th1", "thinking", "step 1")
	until("mid-stream thinking part 1", func(got workChange) bool {
		return got.Live != nil && len(got.Live.Items) == 1 && got.Live.Items[0].Text == "step 1"
	})

	s.held.Progress("th1", "thinking", " + step 2")
	until("mid-stream thinking part 2", func(got workChange) bool {
		return got.Live != nil && len(got.Live.Items) == 1 && got.Live.Items[0].Text == "step 1 + step 2" && got.Live.Items[0].Offset == 0
	})

	s.held.Progress("tx1", "text", "checking")
	until("mid-stream thinking + text", func(got workChange) bool {
		return got.Live != nil && len(got.Live.Items) == 2 && got.Live.Items[1].Text == "checking"
	})

	s.held.Append(params{"type": "thinking", "text": "step 1 + step 2"}, enginetest.Text("checking"), called("c1", "read")).AssertOK()
	until("after append thinking+text+call", func(got workChange) bool {
		return got.Live == nil && len(got.Steps) == 3 && got.Steps[2].Key == "call:c1"
	})

	s.held.Progress("c1", "tool", "line 1\n")
	until("mid-stream tool output part 1", func(got workChange) bool {
		return got.Live != nil && len(got.Live.Items) == 1 && got.Live.Items[0].Text == "line 1\n" && len(got.Steps) == 3
	})

	s.held.Progress("c1", "tool", "line 2\n")
	until("mid-stream tool output part 2", func(got workChange) bool {
		return got.Live != nil && len(got.Live.Items) == 1 && got.Live.Items[0].Text == "line 1\nline 2\n" && got.Live.Items[0].Offset == 0
	})

	s.held.Respond("c1", "line 1\nline 2\ndone")
	until("after tool result", func(got workChange) bool {
		return got.Live == nil && len(got.Steps) == 3 && got.Steps[2].Outcome == "ok" && got.Steps[2].Text == "line 1\nline 2\ndone"
	})

	s.held.Progress("tx2", "text", "all set")
	until("mid-stream final text", func(got workChange) bool {
		return got.Live != nil && len(got.Live.Items) == 1 && got.Live.Items[0].Text == "all set" && len(got.Steps) == 3
	})

	s.held.Reply("all set")
	until("after final append", func(got workChange) bool {
		return got.Live == nil && len(got.Steps) == 4 && got.Steps[3].Text == "all set"
	})

	s.held.Finish()
	s.reconnects("after finish", latest, "work.watch", input)
}

func TestSnapshotWatchMultiWatcherConsistency(t *testing.T) {
	t.Parallel()

	const watchers = 4

	s := start(t)
	clients := make([]*nytetest.Client, watchers)

	for i := range clients {
		clients[i] = s.Owner().Dial()
	}

	watch := func(method string, input params) []*nytetest.Stream {
		streams := make([]*nytetest.Stream, watchers)

		for i, c := range clients {
			streams[i] = c.Watch(method, input)
		}

		return streams
	}

	quiet := func(label, method string, input params, streams []*nytetest.Stream, match func(*nytetest.JSON) bool) *nytetest.JSON {
		t.Helper()

		fresh := s.first(method, input)
		if !match(fresh) {
			t.Fatalf("%s: a fresh %s snapshot missed committed state: %s", label, method, fresh.Raw(""))
		}

		for i, w := range streams {
			if got := w.Until(match); string(got.Raw("")) != string(fresh.Raw("")) {
				t.Errorf("%s: watcher %d's %s snapshot differs from a fresh one\nwatcher: %s\nfresh:   %s", label, i, method, got.Raw(""), fresh.Raw(""))
			}
		}

		return fresh
	}

	listing, turnsOf := func(match func(rows []row) bool) func(*nytetest.JSON) bool {
		return func(j *nytetest.JSON) bool { return match(j.Decode[[]row]("chats")) }
	}, func(match func(got change) bool) func(*nytetest.JSON) bool {
		return func(j *nytetest.JSON) bool { return match(j.Decode[change]("")) }
	}
	working := func(match func(got workChange) bool) func(*nytetest.JSON) bool {
		return func(j *nytetest.JSON) bool { return match(j.Decode[workChange]("")) }
	}

	lists := watch("chats.watch", params{})
	quiet("initial empty list", "chats.watch", params{}, lists, listing(func(rows []row) bool { return rows != nil && len(rows) == 0 }))

	chat := s.create()
	quiet("after chats.create", "chats.watch", params{}, lists, listing(func(rows []row) bool { return slices.Equal(ids(rows), []string{chat}) }))

	chatInput := params{"chat": chat}
	turnWatchers := watch("turns.watch", chatInput)
	quiet("initial empty turns", "turns.watch", chatInput, turnWatchers, turnsOf(func(got change) bool {
		return got.Chat.ID == chat && len(got.Turns) == 0 && len(got.Runs) == 0
	}))

	turn := s.send(chat, "multi-watcher", "")
	quiet("after chats.send (list)", "chats.watch", params{}, lists, listing(func(rows []row) bool {
		return len(rows) == 1 && rows[0].ID == chat && rows[0].Status == "queued"
	}))
	quiet("after chats.send (turns)", "turns.watch", chatInput, turnWatchers, turnsOf(func(got change) bool {
		return len(got.Turns) == 1 && got.Turns[0].ID == turn && len(got.Runs) == 1 && got.Runs[0].Status == "queued"
	}))

	workInput := params{"chat": chat, "turn": turn}
	workWatchers := watch("work.watch", workInput)
	quiet("initial empty work", "work.watch", workInput, workWatchers, working(func(got workChange) bool {
		return got.Steps != nil && len(got.Steps) == 0 && got.Live == nil
	}))

	s.claims()
	quiet("after runs.claim (list)", "chats.watch", params{}, lists, listing(func(rows []row) bool {
		return len(rows) == 1 && rows[0].ID == chat && rows[0].Status == "running"
	}))
	quiet("after runs.claim (turns)", "turns.watch", chatInput, turnWatchers, turnsOf(func(got change) bool {
		return len(got.Runs) == 1 && got.Runs[0].Status == "running"
	}))

	s.held.Progress("th1", "thinking", "step 1")
	quiet("mid-stream thinking (turns)", "turns.watch", chatInput, turnWatchers, turnsOf(func(got change) bool {
		return got.Live != nil && len(got.Live.Items) == 1 && got.Live.Items[0].Kind == "thinking" && got.Live.Items[0].Text == ""
	}))
	quiet("mid-stream thinking (work)", "work.watch", workInput, workWatchers, working(func(got workChange) bool {
		return got.Live != nil && len(got.Live.Items) == 1 && got.Live.Items[0].Kind == "thinking" && got.Live.Items[0].Text == "step 1"
	}))

	s.held.Progress("tx1", "text", "draft ")
	s.held.Progress("tx1", "text", "reply")
	quiet("mid-stream text (turns)", "turns.watch", chatInput, turnWatchers, turnsOf(func(got change) bool {
		return got.Live != nil && len(got.Live.Items) == 2 && got.Live.Items[1].Text == "draft reply"
	}))
	quiet("mid-stream text (work)", "work.watch", workInput, workWatchers, working(func(got workChange) bool {
		return got.Live != nil && len(got.Live.Items) == 2 && got.Live.Items[1].Text == "draft reply"
	}))

	s.held.Append(params{"type": "thinking", "text": "step 1"}, enginetest.Text("draft reply"), called("c1", "read")).AssertOK()
	quiet("after runs.append call (turns)", "turns.watch", chatInput, turnWatchers, turnsOf(func(got change) bool {
		return got.Live == nil && len(got.Turns) == 1 && got.Turns[0].Work.Steps == 1 && got.Turns[0].Work.Last != ""
	}))
	quiet("after runs.append call (work)", "work.watch", workInput, workWatchers, working(func(got workChange) bool {
		return got.Live == nil && len(got.Steps) == 3 && got.Steps[2].Key == "call:c1"
	}))

	s.held.Progress("c1", "tool", "line 1\n")
	s.held.Progress("c1", "tool", "line 2\n")
	quiet("mid-stream tool (turns)", "turns.watch", chatInput, turnWatchers, turnsOf(func(got change) bool {
		return got.Live != nil && len(got.Live.Items) == 1 && got.Live.Items[0].Kind == "tool" && got.Live.Items[0].Text == ""
	}))
	quiet("mid-stream tool (work)", "work.watch", workInput, workWatchers, working(func(got workChange) bool {
		return got.Live != nil && len(got.Live.Items) == 1 && got.Live.Items[0].Text == "line 1\nline 2\n"
	}))

	s.held.Respond("c1", "line 1\nline 2\ndone")
	quiet("after runs.result (turns)", "turns.watch", chatInput, turnWatchers, turnsOf(func(got change) bool {
		return got.Live == nil && len(got.Turns) == 1 && got.Turns[0].Work.Calls == 1
	}))
	quiet("after runs.result (work)", "work.watch", workInput, workWatchers, working(func(got workChange) bool {
		return got.Live == nil && len(got.Steps) == 3 && got.Steps[2].Outcome == "ok" && got.Steps[2].Text == "line 1\nline 2\ndone"
	}))

	s.held.Reply("all done")
	quiet("after final runs.append (turns)", "turns.watch", chatInput, turnWatchers, turnsOf(func(got change) bool {
		return got.Live == nil && len(got.Turns) == 1 && got.Turns[0].Answer != nil && got.Turns[0].Answer.Text == "all done"
	}))
	finalWork := quiet("after final runs.append (work)", "work.watch", workInput, workWatchers, working(func(got workChange) bool {
		return got.Live == nil && len(got.Steps) == 4 && got.Steps[3].Text == "all done"
	}))

	s.held.Finish()
	quiet("after runs.finish (list)", "chats.watch", params{}, lists, listing(func(rows []row) bool {
		return len(rows) == 1 && rows[0].ID == chat && rows[0].Status == "" && rows[0].Unread
	}))
	quiet("after runs.finish (turns)", "turns.watch", chatInput, turnWatchers, turnsOf(func(got change) bool {
		return len(got.Runs) == 1 && got.Runs[0].Status == "completed"
	}))
	s.reconnects("after runs.finish (work)", finalWork, "work.watch", workInput)
}
