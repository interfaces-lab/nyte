package chats

import (
	"context"
	"slices"
	"time"

	"github.com/interfaces-lab/nyte/server/internal/id"
	"github.com/interfaces-lab/nyte/server/store"
)

// foldedRead is how much of a turn's steps is read to fold them. A longer turn
// comes with earlier_steps, as it does whole.
const foldedRead = 8 * stepBytes

// folding is what says which of a page's turns can be folded.
type folding map[id.Run]store.Run

func foldingOf(ctx context.Context, from store.Reader, page pageResult) (folding, error) {
	runs, err := store.GetRuns(ctx, from, page.named())
	if err != nil {
		return nil, err
	}
	byID := make(folding, len(runs))
	for _, run := range runs {
		byID[run.ID] = run
	}
	return byID, nil
}

// folds says whether a chat can hide a turn's ordinary progress updates. It
// draws them all when the run failed, was stopped or goes on, and more than one
// when another run went on from the reply of the first.
func (f folding) folds(turn *Turn, page turnPage) bool {
	return turn.Answer != nil && len(page.runs) == 1 && f[turn.Run].Status == store.RunCompleted
}

// fold leaves of an ended turn's steps those a chat draws: its agents, canvases,
// questions with their preceding text, and compactions.
// One step without its text stands for the others
// between two of them, so they stay apart, and for those before the answer. The
// answer's own text stays without its text, which the turn's answer has. Every
// step keeps its key, so a client names its rows as it does for the whole turn.
func fold(steps []*Step, answer id.Entry, run store.Run) []*Step {
	if slices.ContainsFunc(steps, func(step *Step) bool { return step.Kind == StepText && saidAt(step).Before(run.CreatedAt) }) {
		// The run was tried again after it had said something, which is drawn.
		return steps
	}
	folded := []*Step{}
	var hidden *Step
	show := func(step *Step) {
		if hidden != nil {
			folded = append(folded, standIn(hidden, StepThinking))
			hidden = nil
		}
		folded = append(folded, step)
	}
	for i := 0; i < len(steps); i++ {
		step := steps[i]
		switch {
		case step.Kind == StepText && step.Entry == answer:
			show(standIn(step, StepText))
		case step.Kind == StepText:
			start := i
			for i+1 < len(steps) && steps[i+1].Kind == StepText && steps[i+1].Entry != answer {
				i++
			}
			if i+1 < len(steps) && questionCall(steps[i+1]) {
				for _, text := range steps[start : i+1] {
					show(text)
				}
			} else {
				hidden = steps[i]
			}
		case drawn(step):
			show(step)
		case hidden == nil || step.Entry != answer:
			hidden = step
		}
	}
	return folded
}

func saidAt(step *Step) time.Time {
	if step.StartedAt.IsZero() {
		return step.CreatedAt
	}
	return step.StartedAt
}

func standIn(step *Step, kind StepKind) *Step {
	return &Step{CreatedAt: step.CreatedAt, Sequence: step.Sequence, Key: step.Key, Entry: step.Entry, Kind: kind}
}

func questionCall(step *Step) bool {
	return step.Kind == StepTool && (step.Name == "question" || step.Name == "ask_question" || step.Name == "AskUserQuestion")
}

// unlistedDrawn are the tools a chat draws that clients know by name when the
// server no longer lists them.
var unlistedDrawn = []string{"delegate", "task", "create", "canvas_render"}

func drawn(step *Step) bool {
	switch step.Kind {
	case StepText, StepThinking:
		return false
	case StepTool:
		if step.Child != nil || len(step.Calls) > 0 || questionCall(step) {
			return true
		}
		if step.Tool == nil {
			return slices.Contains(unlistedDrawn, step.Name)
		}
		return step.Tool.Kind == ToolDelegate || step.Tool.Kind == ToolRender || step.Tool.Kind == ToolAsk
	default:
		return true
	}
}
