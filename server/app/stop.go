package app

import (
	"context"
	"fmt"
	"strings"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/chats"
)

type stopParams struct {
	api.Object

	IfSafe bool `json:"if_safe,omitzero" jsonschema:"stop only when that loses nothing server.work reports: no external run, no run in a tool call, no terminal command that doesn't resume, and no document with unsaved text; otherwise the call fails with conflict and the server carries on"`
}

// checked is called once stopIfSafe has found nothing to lose and before it
// pauses the runs. Tests start work there.
var checked = func(context.Context, *services) {}

// stopIfSafe stops the server if that loses nothing, and otherwise returns a
// conflict that names what it would lose. It looks once before it touches
// anything, then pauses the runs, so none is claimed and none opens a tool
// call, and looks again. Unless it stops the server, it leaves the runs as it
// found them: resumed, or still paused when the machine is asleep. It holds
// pausing throughout, so going to sleep and waking wait for it.
func (s *services) stopIfSafe(ctx context.Context, opts Options) error {
	s.pausing.Lock()
	defer s.pausing.Unlock()

	work, err := s.work(ctx)
	if err != nil {
		return err
	}

	paths := make([]string, len(work.Documents))
	for i, document := range work.Documents {
		paths[i] = document.Path
	}

	if err := refuse(lostRuns(work.Runs), lostTerminals(work.Terminals), lostDocuments(paths)); err != nil {
		return err
	}

	checked(ctx, s)

	// The caller going away must not leave the runs half paused.
	lasting := context.WithoutCancel(ctx)
	stopped := false

	defer func() {
		if stopped || s.asleep {
			return
		}

		if err := s.chats.Resume(lasting); err != nil && opts.Log != nil {
			opts.Log.Error("couldn't resume every run after the server didn't stop", "error", err)
		}
	}()

	if err := s.chats.Pause(lasting); err != nil {
		return err
	}

	// Terminals come first, because nothing holds them still. The runs and
	// the documents then stay as they are looked at until the server stops.
	terminals := lostTerminals(s.workTerminals())

	return s.files.Stopping(func(unsaved []string) error {
		err := s.chats.DrainIf(lasting, func(going []chats.Going) error {
			if err := ctx.Err(); err != nil {
				return err
			}

			return refuse(lostRuns(workRuns(going)), terminals, lostDocuments(unsaved))
		})
		if err != nil {
			return err
		}

		opts.Stop()

		stopped = true

		return nil
	})
}

// refuse returns a conflict that names everything in lost, or nil when there
// is nothing.
func refuse(lost ...[]string) error {
	var all []string
	for _, some := range lost {
		all = append(all, some...)
	}

	if len(all) == 0 {
		return nil
	}

	return &api.Error{Code: api.CodeConflict, Message: "stopping the server now would lose work: " + strings.Join(all, "; ")}
}

func lostRuns(runs []WorkRun) []string {
	var lost []string

	for _, run := range runs {
		chat := fmt.Sprintf("the chat %q", run.Title)
		if run.Title == "" {
			chat = "the untitled chat " + run.Chat.String()
		}

		switch run.Fate {
		case FateFails:
			lost = append(lost, "the run in "+chat+" can't pause and would fail")
		case FateWaits:
			lost = append(lost, "the run in "+chat+" has a tool call open")
		case FateResumes, FateStops:
		}
	}

	return lost
}

func lostTerminals(terminals []WorkTerminal) []string {
	var lost []string

	for _, terminal := range terminals {
		switch {
		case terminal.Resumes:
		case terminal.Name == "":
			lost = append(lost, "the command in terminal "+terminal.ID.String()+" would end")
		default:
			lost = append(lost, fmt.Sprintf("the terminal %q would end", terminal.Name))
		}
	}

	return lost
}

func lostDocuments(paths []string) []string {
	var lost []string

	for _, path := range paths {
		lost = append(lost, path+" has unsaved text")
	}

	return lost
}
