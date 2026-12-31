package chats_test

import (
	"fmt"
	"reflect"
	"strings"
	"testing"

	"github.com/interfaces-lab/nyte/server/internal/nytetest/enginetest"
)

type foldedStep struct {
	Key   string `json:"key"`
	Entry string `json:"entry"`
	Kind  string `json:"kind"`
	Name  string `json:"name"`
	Text  string `json:"text"`
}

// drawnSteps are a turn's steps as a brief chat has them, and allSteps as
// work.list has them.
func (s *scene) drawnSteps(turn string) []foldedStep {
	s.t.Helper()

	turns := s.Owner().Call("chats.read", params{"chat": s.chat, "brief": true}).Decode[struct {
		Turns []struct {
			ID    string       `json:"id"`
			Steps []foldedStep `json:"steps"`
		} `json:"turns"`
	}]("").Turns
	for _, one := range turns {
		if one.ID == turn {
			return one.Steps
		}
	}
	s.t.Fatalf("chats.read has no turn %s", turn)
	return nil
}

func (s *scene) allSteps(turn string) []foldedStep {
	s.t.Helper()

	return s.Owner().Call("work.list", params{"chat": s.chat, "turn": turn, "brief": true}).Decode[struct {
		Steps []foldedStep `json:"steps"`
	}]("").Steps
}

func shapeOf(steps []foldedStep) []string {
	shape := make([]string, len(steps))
	for i, step := range steps {
		shape[i] = strings.TrimSpace(step.Kind + " " + step.Name)
	}
	return shape
}

// work has the run think, look and delegate twice, with a call between the two.
func (s *scene) work() {
	s.t.Helper()

	for i, name := range []string{"read", "delegate", "bash", "delegate", "read", "shell"} {
		call := fmt.Sprintf("%s%d", name, i)
		s.held.Append(
			params{"type": "thinking", "text": "Where is the page cut?"},
			enginetest.Text("I'll look."),
			enginetest.ToolCall(call, name, params{"path": "a.go", "command": "ls", "task": "look around"}),
		).AssertOK()
		s.held.Respond(call, "found it")
	}
}

func TestABriefChatKeepsOfAnEndedTurnWhatIsDrawnInTheChat(t *testing.T) {
	t.Parallel()

	s := play(t)
	first := s.say("fix the paging", "steer")
	s.claims()
	s.work()
	s.held.Append(params{"type": "thinking", "text": "Done."}, enginetest.Text("The page holds the turn now.")).AssertOK()
	s.held.Finish()

	whole := s.allSteps(first)
	if latest := s.drawnSteps(first); !reflect.DeepEqual(latest, whole) {
		t.Errorf("the latest turn has steps %v, want all of them: %v", shapeOf(latest), shapeOf(whole))
	}

	second := s.say("and the cursor", "steer")
	s.claims()
	s.work()

	folded := s.drawnSteps(first)
	if got, want := shapeOf(folded), []string{"thinking", "tool delegate", "thinking", "tool delegate", "thinking", "text"}; !reflect.DeepEqual(got, want) {
		t.Fatalf("the ended turn has steps %q, want %q: its delegates apart, and its answer's place", got, want)
	}
	at := 0
	for i, step := range folded {
		if step.Kind != "tool" && step.Text != "" {
			t.Errorf("step %d still says %q", i, step.Text)
		}
		for at < len(whole) && whole[at].Key != step.Key {
			at++
		}
		if at == len(whole) {
			t.Fatalf("step %d has key %s, which isn't one of the whole turn's in their order", i, step.Key)
		}
	}
	answer := len(whole) - 1
	if folded[5].Key != whole[answer].Key || folded[4].Key != whole[answer-2].Key {
		t.Errorf("the answer is %s after %s, want %s after %s, the last step of the message before, which a client names its row by",
			folded[5].Key, folded[4].Key, whole[answer].Key, whole[answer-2].Key)
	}
	if got, want := s.drawnSteps(second), s.allSteps(second); !reflect.DeepEqual(got, want) {
		t.Errorf("the going turn has steps %v, want all of them: %v", shapeOf(got), shapeOf(want))
	}
}

func TestABriefChatKeepsOnlyTheTextImmediatelyBeforeAQuestion(t *testing.T) {
	t.Parallel()

	for _, name := range []string{"question", "ask_question", "AskUserQuestion"} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			s := play(t)
			turn := s.say("pick a branch", "steer")
			s.claims()
			s.held.Append(enginetest.Text("I'll check."), enginetest.ToolCall("look", "read", params{"path": "a.go"})).AssertOK()
			s.held.Respond("look", "found it")
			s.held.Append(
				enginetest.Text("Both branches have the fix."),
				enginetest.Text("Only main has tests."),
				enginetest.ToolCall("branch", name, params{"question": "Which branch?"}),
			).AssertOK()
			s.held.Respond("branch", "main")
			s.held.Append(
				enginetest.Text("Checking the tests."),
				params{"type": "thinking", "text": "Which suite?"},
				enginetest.ToolCall("suite", name, params{"question": "Which tests?"}),
			).AssertOK()
			s.held.Respond("suite", "all")
			s.held.Reply("All passed on main.")
			s.held.Finish()
			s.say("go on", "steer")

			folded := s.drawnSteps(turn)
			want := []string{"thinking", "text", "text", "tool " + name, "thinking", "tool " + name, "text"}
			if got := shapeOf(folded); !reflect.DeepEqual(got, want) {
				t.Fatalf("folded steps %q, want %q", got, want)
			}
			whole := s.allSteps(turn)
			if !reflect.DeepEqual(folded[1:4], whole[2:5]) || folded[5] != whole[7] {
				t.Errorf("folding changed the explanation or questions: %v, whole %v", folded, whole)
			}
			if folded[0].Text != "" || folded[4].Text != "" || folded[6].Text != "" {
				t.Errorf("folding kept progress or repeated the answer: %v", folded)
			}
		})
	}
}

func TestABriefChatLeavesWholeATurnWhoseTextsAreDrawn(t *testing.T) {
	t.Parallel()

	for _, end := range []struct {
		name string
		run  func(s *scene)
	}{
		{"it failed after a reply", func(s *scene) {
			s.held.Reply("Half of it is done.")
			s.held.Fail("overloaded")
		}},
		{"it ended without a reply", func(s *scene) { s.held.Finish() }},
		{"it was tried again after a reply", func(s *scene) {
			s.held.Reply("Half of it is done.")
			run := s.live()
			s.held.Fail("overloaded")
			s.Owner().Call("runs.retry", params{"chat": s.chat, "run": run}).AssertOK()
			s.claims()
			s.held.Reply("Done.")
			s.held.Finish()
		}},
		{"a steer joined before it replied", func(s *scene) {
			s.say("faster", "steer")
			s.held.Call("runs.take", params{"after": s.read(s.chat).Head}).AssertOK()
			s.held.Reply("Done.")
			s.held.Finish()
		}},
	} {
		t.Run(end.name, func(t *testing.T) {
			t.Parallel()

			s := play(t)
			turn := s.say("fix the paging", "steer")
			s.claims()
			s.work()
			end.run(s)
			s.say("go on", "steer")

			if got, want := s.drawnSteps(turn), s.allSteps(turn); !reflect.DeepEqual(got, want) {
				t.Errorf("the turn has steps %q, want all of them: %q", shapeOf(got), shapeOf(want))
			}
		})
	}
}
