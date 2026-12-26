package chats

import (
	"context"
	"fmt"
	"math/rand/v2"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/interfaces-lab/nyte/server/internal/id"
	"github.com/interfaces-lab/nyte/server/internal/storetest"
	"github.com/interfaces-lab/nyte/server/store"
)

type sideScene struct {
	*testing.T
	*Chats
	chat id.Chat
}

func besideChat(t *testing.T) *sideScene {
	t.Helper()

	db, err := store.Open(t.Context(), storetest.Database(t))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = db.Close() })
	s := &sideScene{T: t, Chats: &Chats{store: db}, chat: id.NewChat()}
	s.writes(func(ctx context.Context, tx *store.Tx) error {
		return store.InsertChat(ctx, tx, store.Chat{ID: s.chat, CreatedAt: time.Now()})
	})
	return s
}

func (s *sideScene) writes(write func(context.Context, *store.Tx) error) {
	s.Helper()
	ctx := context.WithoutCancel(s.Context())
	if err := s.store.Write(ctx, func(tx *store.Tx) error { return write(ctx, tx) }); err != nil {
		s.Fatal(err)
	}
}

// turn adds a completed run of messages after parent.
func (s *sideScene) turn(parent *id.Entry, messages ...Message) (store.Run, []id.Entry) {
	s.Helper()
	run := store.Run{ID: id.NewRun(), Chat: s.chat}
	added := make([]id.Entry, len(messages))
	s.writes(func(ctx context.Context, tx *store.Tx) error {
		for i, message := range messages {
			added[i] = id.NewEntry()
			if _, err := store.Append(ctx, tx, s.chat, added[i], parent, run.ID, message); err != nil {
				return err
			}
			parent = &added[i]
		}
		if err := store.AdmitRun(ctx, tx, run.ID, s.chat, added[0]); err != nil {
			return err
		}
		return store.SetRunStatus(ctx, tx, run, store.RunCompleted, "", "")
	})
	return run, added
}

func (s *sideScene) section(ctx context.Context, tip id.Entry) string {
	s.Helper()
	section, err := s.sideSection(ctx, store.Side{Chat: s.chat, Entry: &tip})
	if err != nil {
		s.Fatal(err)
	}
	return section.Text
}

// whole is what a side chat is told, found by reading every message to tip.
func (s *sideScene) whole(tip id.Entry) string {
	s.Helper()
	path, err := store.Path[Message](s.Context(), s.store, s.chat, tip)
	if err != nil {
		s.Fatal(err)
	}
	var lines []string
	for _, node := range path {
		lines = append(lines, sideLines(node.Body)...)
	}
	return sideFraming + "\n\n<main_chat>\n" + newestLines(lines, sideBudget) + "\n</main_chat>"
}

func (s *sideScene) same(what string, tip id.Entry) {
	s.Helper()
	if got, want := s.section(s.Context(), tip), s.whole(tip); got != want {
		s.Errorf("%s: the side chat is told %d bytes, and reading the whole chat finds %d:\n%.300q\n%.300q", what, len(got), len(want), got, want)
	}
}

// both compares what is told with the chat's outline read from SQLite, then
// with it held in memory.
func (s *sideScene) both(what string, tips ...id.Entry) {
	s.Helper()
	// Taking a run back drops the outline held.
	run, _ := s.turn(nil, says(RoleUser, "never mind"))
	s.takesBack(run, nil)
	for _, tip := range tips {
		s.same(what+", outline not held", tip)
	}
	s.holds(tips[len(tips)-1])
	for _, tip := range tips {
		s.same(what+", outline held", tip)
	}
}

func (s *sideScene) takesBack(run store.Run, head *id.Entry) {
	s.Helper()
	s.writes(func(ctx context.Context, tx *store.Tx) error { return store.TakeBack(ctx, tx, run, nil, head) })
}

func (s *sideScene) holds(tip id.Entry) {
	s.Helper()
	if _, err := store.Outline(s.Context(), s.store, s.chat, tip); err != nil {
		s.Fatal(err)
	}
}

func says(role Role, texts ...string) Message {
	message := Message{Role: role}
	for _, text := range texts {
		message.Parts = append(message.Parts, Part{Type: PartText, Text: text})
	}
	return message
}

func callsTool(name string) Message {
	return Message{Role: RoleAssistant, Parts: []Part{{Type: PartToolCall, ID: "c", Name: name}}}
}

func TestASideChatIsToldWhatReadingTheWholeChatFinds(t *testing.T) {
	t.Parallel()

	for seed := range uint64(8) {
		t.Run(fmt.Sprint("seed ", seed), func(t *testing.T) {
			t.Parallel()

			s := besideChat(t)
			random := rand.New(rand.NewPCG(seed, 1))
			// The longest text, so that some seeds spend the budget in a few
			// lines and others never do.
			longest := []int{8, 400, 4000, sideBudget + 100}[seed%4]
			text := func() string {
				return strings.Repeat([]string{"a", "é", "世", "🙂"}[random.IntN(4)], random.IntN(longest)/4)
			}
			step := func() Message {
				switch random.IntN(7) {
				case 0:
					return says(RoleAssistant, text())
				case 1:
					return Message{Role: RoleAssistant, Parts: []Part{{Type: PartThinking, Text: text()}, {Type: PartText, Text: text()}, {Type: PartToolCall, ID: "c", Name: "read"}, {Type: PartToolCall, ID: "d", Name: "shell"}}}
				case 2:
					return Message{Role: RoleAssistant, Parts: []Part{{Type: PartThinking, Text: text()}}}
				case 3:
					return says(RoleCompaction, text())
				case 4:
					return callsTool("list")
				default:
					return says(RoleTool, text())
				}
			}
			asks := func() Message {
				switch random.IntN(4) {
				case 0:
					return says(RoleUser, "")
				case 1:
					return Message{Role: RoleUser, Parts: []Part{{Type: PartFile, Path: "/a.png", Name: "a.png"}}}
				case 2:
					return Message{Role: RoleUser, Parts: []Part{{Type: PartText, Text: text()}, {Type: PartFile, Path: "/b.png", Name: "b.png"}, {Type: PartText, Text: text()}}}
				default:
					return says(RoleUser, text())
				}
			}

			var all []id.Entry
			for range 120 {
				var parent *id.Entry
				if len(all) > 0 {
					parent = &all[len(all)-1]
				}
				if len(all) > 0 && random.IntN(10) == 0 {
					parent = &all[random.IntN(len(all))]
				}
				messages := []Message{asks()}
				if random.IntN(15) == 0 {
					messages[0] = says(RoleCompaction, text())
				}
				for range random.IntN(8) {
					messages = append(messages, step())
				}
				_, added := s.turn(parent, messages...)
				all = append(all, added...)
			}
			tips := []id.Entry{all[0]}
			for range 20 {
				tips = append(tips, all[random.IntN(len(all))])
			}
			s.both("a random chat", append(tips, all[len(all)-1])...)
		})
	}
}

func TestASideChatIsToldTheWholeBudgetOfItsChat(t *testing.T) {
	t.Parallel()

	t.Run("lines around the budget", func(t *testing.T) {
		t.Parallel()

		s := besideChat(t)
		// The older line is "User: " and older, two bytes and the newest line.
		for left := range 16 {
			_, older := s.turn(nil, says(RoleUser, "oldest"), says(RoleAssistant, "older"), says(RoleTool, "result"))
			_, added := s.turn(&older[2], says(RoleUser, ""), says(RoleAssistant, strings.Repeat("x", sideBudget-len("Assistant: ")-left)))
			s.both(fmt.Sprint(left, " bytes left"), added[1])

			// The batch read first leaves room for the line before it, or doesn't.
			batch := slices.Repeat([]Message{says(RoleAssistant, "")}, 1+sideBatch)
			batch[0] = callsTool("x")
			spent := (sideBatch - 1) * (len("Assistant: ") + 2)
			batch[sideBatch] = says(RoleAssistant, strings.Repeat("z", sideBudget-left-spent-len("Assistant: ")-2))
			_, added = s.turn(nil, batch...)
			s.both(fmt.Sprint(left, " bytes left by a batch"), added[sideBatch])
		}
	})

	t.Run("a newest line over the budget, cut inside a character", func(t *testing.T) {
		t.Parallel()

		s := besideChat(t)
		for _, char := range []string{"é", "世", "🙂"} {
			for extra := range 4 {
				_, added := s.turn(nil, says(RoleUser, "older"), says(RoleAssistant, strings.Repeat(char, sideBudget/2)+strings.Repeat("x", extra)), says(RoleTool, "result"))
				s.both(fmt.Sprint(char, " and ", extra), added[2])
				if told := s.section(t.Context(), added[2]); !strings.Contains(told, "\n…"+char) {
					t.Errorf("a line of %s and %d more bytes isn't cut at a character: %.40q", char, extra, told[len(sideFraming):])
				}
			}
		}
	})

	t.Run("one huge turn, and many turns of calls", func(t *testing.T) {
		t.Parallel()

		s := besideChat(t)
		huge := []Message{says(RoleUser, "go")}
		for n := range 2500 {
			huge = append(huge, callsTool(fmt.Sprint("tool", n)), says(RoleTool, "result"))
		}
		_, added := s.turn(nil, huge...)
		last := added[len(added)-1]
		s.both("a huge turn", added[len(added)/8], last)

		for n := range 200 {
			_, added := s.turn(&last, says(RoleUser, fmt.Sprint("ask ", n)), callsTool("read"), says(RoleTool, "result"))
			last = added[2]
		}
		s.both("small turns after a huge one", last)
	})
}

func TestASideChatIsToldNothingOnceItsEntryIsGone(t *testing.T) {
	t.Parallel()

	nothing := sideFraming + "\n\n<main_chat>\n\n</main_chat>"
	gone := func(s *sideScene, tip id.Entry) {
		s.Helper()
		s.same("an entry that is gone", tip)
		if told := s.section(s.Context(), tip); told != nothing {
			s.Errorf("the side chat is told %.300q of an entry that is gone", told)
		}
	}

	t.Run("it never was", func(t *testing.T) {
		t.Parallel()

		s := besideChat(t)
		s.turn(nil, says(RoleUser, "one"))
		gone(s, id.NewEntry())
	})

	t.Run("its run was taken back", func(t *testing.T) {
		t.Parallel()

		s := besideChat(t)
		_, first := s.turn(nil, says(RoleUser, "one"), says(RoleAssistant, "done"))
		run, second := s.turn(&first[1], says(RoleUser, "two"))
		s.holds(second[0])
		s.takesBack(run, &first[1])
		gone(s, second[0])
	})

	t.Run("its chat is part deleted, and its outline is held again since", func(t *testing.T) {
		t.Parallel()

		s := besideChat(t)
		var last *id.Entry
		for range 3 {
			_, added := s.turn(last, slices.Repeat([]Message{says(RoleUser, "ask"), says(RoleAssistant, "done")}, 200)...)
			last = &added[len(added)-1]
		}
		s.writes(func(ctx context.Context, tx *store.Tx) error { return store.MarkDeleted(ctx, tx, []id.Chat{s.chat}) })
		s.holds(*last)
		s.same("a chat marked deleted", *last)
		s.writes(func(ctx context.Context, tx *store.Tx) error { return store.RemoveDeleted(ctx, tx, []id.Chat{s.chat}) })
		left, err := store.ChatOutline(t.Context(), s.store, s.chat)
		if err != nil || len(left) == 0 {
			t.Fatalf("%d entries are left, %v; want the oldest of them", len(left), err)
		}
		gone(s, *last)
	})
}

// interrupted does something the nth time the code given it asks after it.
type interrupted struct {
	context.Context
	left int
	do   func()
}

func (c *interrupted) asked() {
	if c.left--; c.left == 0 {
		c.do()
	}
}

func (c *interrupted) Done() <-chan struct{} { c.asked(); return c.Context.Done() }
func (c *interrupted) Err() error            { c.asked(); return c.Context.Err() }

// The database asks after a read's context around each of its statements, so
// this takes a run back at every place in the read where a write can come.
func TestASideChatIsToldOneMomentOfAChatWhoseRunIsTakenBackMeanwhile(t *testing.T) {
	t.Parallel()

	s := besideChat(t)
	_, first := s.turn(nil, says(RoleUser, "one"), says(RoleAssistant, "done"))
	before, after := 0, 0
	for at := 1; ; at++ {
		run, second := s.turn(&first[1], says(RoleUser, "two"), says(RoleAssistant, "done too"))
		tip := second[1]
		s.holds(tip)
		all, takenBack := s.whole(tip), false
		told := s.section(&interrupted{Context: context.WithoutCancel(t.Context()), left: at, do: func() {
			takenBack = true
			s.takesBack(run, &first[1])
		}}, tip)
		if !takenBack {
			break
		}
		switch told {
		case all:
			before++
		case s.whole(tip):
			after++
		default:
			t.Errorf("with the run taken back at place %d, the side chat is told neither the chat before nor after:\n%s", at, strings.TrimPrefix(told, sideFraming))
		}
	}
	if before == 0 || after == 0 {
		t.Errorf("the run was taken back too late for %d reads and in time for %d; want some of both", before, after)
	}
}
