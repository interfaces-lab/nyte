package app

import (
	"cmp"
	"context"
	"errors"
	"fmt"
	"strings"
	"sync"
	"time"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/chats"
	"github.com/interfaces-lab/nyte/server/workspace"
)

type stopParams struct {
	api.Object

	IfSafe  bool `json:"if_safe,omitzero" jsonschema:"stop only when that loses nothing server.work reports: no external run, no run in a tool call, no terminal command that doesn't resume, no subagent an agent runs itself, no program under a debugger, and no document with unsaved text; otherwise the call fails with conflict and the server carries on"`
	IfSaved bool `json:"if_saved,omitzero" jsonschema:"stop only when no open document has unsaved text; otherwise the call fails with conflict and the server carries on"`
	IfKept  bool `json:"if_kept,omitzero" jsonschema:"stop only when all unsaved text could be kept for the next server; otherwise the call fails with conflict, naming the files, and the server carries on"`
}

// stopAsked knows since when the server is stopping. It is told before anything
// that can hang, so that a server which never gets to its end still says so.
type stopAsked struct {
	mu    sync.Mutex
	calls int
	at    time.Time
}

func (a *stopAsked) stop(do func() error) error {
	a.mu.Lock()
	if a.calls == 0 {
		a.at = time.Now().UTC()
	}
	a.calls++
	a.mu.Unlock()

	err := do()
	if err != nil {
		a.mu.Lock()
		a.calls--
		a.mu.Unlock()
	}

	return err
}

func (a *stopAsked) since() time.Time {
	a.mu.Lock()
	defer a.mu.Unlock()
	if a.calls == 0 {
		return time.Time{}
	}

	return a.at
}

type stopResult struct {
	api.Object

	Lost []string `json:"lost,omitzero" jsonschema:"the files whose unsaved text couldn't be written for the next server, which has it as the stop before this one left it, if at all"`
}

func (s *services) stop(ctx context.Context, p stopParams, opts Options) (stopResult, error) {
	var result stopResult
	// WARNING: documents take no more changes before the wait for the runs, or text typed in those seconds would be taken and then lost.
	if err := s.files.Stopping(func(unsaved []string, notKept error) error {
		if p.IfSaved {
			return refuse(nil, nil, nil, nil, unsaved)
		}
		if notKept != nil && p.IfKept {
			return &api.Error{Code: api.CodeConflict, Message: notKept.Error()}
		}
		if lost, ok := errors.AsType[*workspace.NotKeptError](notKept); ok {
			result.Lost = lost.Files
		}
		if notKept != nil && opts.Log != nil {
			opts.Log.Error("the server stops without all the unsaved text", "error", notKept)
		}
		return nil
	}); err != nil {
		return stopResult{}, err
	}
	if err := s.chats.Drain(context.WithoutCancel(ctx), pauseWithin); err != nil && opts.Log != nil {
		opts.Log.Error("couldn't pause every run before stopping; those still holding are cut off and resume", "error", err)
	}
	if err := s.broker.ReportLostSubagents(context.WithoutCancel(ctx)); err != nil && opts.Log != nil {
		opts.Log.Error("couldn't tell every chat which of its subagents the stop cuts off", "error", err)
	}
	opts.Stop()

	return result, nil
}

var checked = func(context.Context, *services) {}

func (s *services) stopIfSafe(ctx context.Context, opts Options) error {
	s.pausing.Lock()
	defer s.pausing.Unlock()

	going, err := s.chats.Going(ctx)
	if err != nil {
		return err
	}

	if err := refuse(going, s.workTerminals(), s.workSubagents(), s.workDebugging(), s.files.Unsaved()); err != nil {
		return err
	}

	checked(ctx, s)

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

	terminals, subagents, debugging := s.workTerminals(), s.workSubagents(), s.workDebugging()

	return s.files.Stopping(func(unsaved []string, _ error) error {
		err := s.chats.DrainIf(lasting, func(going []chats.Going) error {
			if err := ctx.Err(); err != nil {
				return err
			}

			return refuse(going, terminals, subagents, debugging, unsaved)
		})
		if err != nil {
			return err
		}

		opts.Stop()

		stopped = true

		return nil
	})
}

func refuse(going []chats.Going, terminals []WorkTerminal, subagents []WorkSubagent, debugging []WorkDebug, unsaved []string) error {
	var lost []string

	for _, run := range workRuns(going) {
		chat := fmt.Sprintf("the chat %q", run.Title)
		if run.Title == "" {
			chat = "the untitled chat " + run.Chat.String()
		}

		switch {
		case run.Fate == FateFails, run.Fate == FateWaits && run.External:
			lost = append(lost, "the run in "+chat+" can't pause and would be cut off")
		case run.Fate == FateWaits:
			lost = append(lost, "the run in "+chat+" has a tool call open")
		}
	}

	for _, terminal := range terminals {
		if !terminal.Resumes {
			lost = append(lost, fmt.Sprintf("the terminal %q would end", cmp.Or(terminal.Name, terminal.ID.String())))
		}
	}

	for _, subagent := range subagents {
		lost = append(lost, fmt.Sprintf("the subagent %q would be cut off", subagent.Name))
	}

	for _, program := range debugging {
		lost = append(lost, fmt.Sprintf("%q is under a debugger and would end", program.Target))
	}

	for _, path := range unsaved {
		lost = append(lost, path+" has unsaved text")
	}

	if len(lost) == 0 {
		return nil
	}

	return &api.Error{Code: api.CodeConflict, Message: "stopping the server now would lose work: " + strings.Join(lost, "; ")}
}
