package chats

import (
	"context"
	"fmt"
	"slices"
	"sync"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/id"
	"github.com/interfaces-lab/nyte/server/store"
)

// ToolCall is a tool call the server is running for a run. Context ends when
// the request does or when the run is asked to end, whichever comes first,
// and is what must end the tool's processes.
type ToolCall struct {
	Part

	// Folder is the folder of the chat the call was made in.
	Folder  string
	Context context.Context

	chats   *Chats
	run     store.Run
	release func()

	// edits are the records of what the tool wrote, saved with its result.
	edits []Edit
}

// StartCall begins one of the run's open tool calls for the server to run,
// for the engine connection that holds the run. Until the call is released
// the engine can't record a result for it itself, and the run can't end: an
// end asked for meanwhile waits for it.
func (c *Chats) StartCall(ctx context.Context, engine api.Engine, run id.Run, call string) (*ToolCall, error) {
	started := &ToolCall{chats: c}

	var work *working

	err := c.store.Read(ctx, func(from *store.Snapshot) error {
		saved, err := requireRun(ctx, from, run)
		if err != nil {
			return err
		}

		started.run = saved

		if work, err = c.requireClaim(saved, engine); err != nil {
			return err
		}

		var answer *Entry

		if started.Part, answer, err = findCall(ctx, from, saved, call); err != nil {
			return err
		}

		if answer != nil {
			return &api.Error{Code: api.CodeConflict, Message: fmt.Sprintf("tool call %q already has a result", call)}
		}

		chat, err := requireChat(ctx, from, saved.Chat)
		started.Folder = chat.Folder

		return err
	})
	if err != nil {
		return nil, err
	}

	c.mu.Lock()
	defer c.mu.Unlock()

	// The run may have been asked to end since the read. Checked under the
	// lock that an end takes, a call can never start after its run was told
	// to end.
	if work.ending {
		return nil, ended(run, "ending")
	}

	if _, running := work.calls[call]; running {
		return nil, &api.Error{Code: api.CodeConflict, Message: fmt.Sprintf("the server already started tool call %q", call)}
	}

	work.calls[call] = struct{}{}
	work.tools.Add(1)

	running, cancel := context.WithCancel(ctx)
	unhook := context.AfterFunc(work.ended, cancel)

	started.Context = running
	started.release = sync.OnceFunc(func() {
		unhook()
		cancel()

		c.mu.Lock()
		delete(work.calls, call)
		work.draft.forget(call)
		c.mu.Unlock()

		c.store.Wake(started.run.Chat)
		work.tools.Done()
	})

	return started, nil
}

// Progress shows what the tool has printed so far to the chat's watchers.
func (t *ToolCall) Progress(output string) {
	t.chats.extendDraft(t.run, t.ID, LiveTool, output)
}

// Wrote records a write the tool made to a file, as an edit record saved
// with the call's result. Call it as each write happens, while both texts are
// at hand. The file is written by then, so the record is kept even when the
// run is being stopped.
func (t *ToolCall) Wrote(write Write) {
	t.edits = append(t.edits, t.chats.record(context.WithoutCancel(t.Context), t.Folder, []Write{write})...)
}

// Finish saves the tool's result and releases the call. The request that
// started the tool may be gone by now, so the write doesn't depend on it.
func (t *ToolCall) Finish(text string, outcome Outcome) (Entry, error) {
	defer t.release()

	var entry Entry

	ctx := context.WithoutCancel(t.Context)

	// The tool has finished, so the folder holds what it did.
	snapshot := t.chats.snapshot(ctx, t.Folder)

	err := t.chats.store.Write(ctx, func(tx *store.Tx) error {
		run, err := requireRun(ctx, tx, t.run.ID)
		if err != nil {
			return err
		}

		if run.Status != store.RunRunning && run.Status != store.RunStopping {
			return ended(run.ID, string(run.Status))
		}

		entry, err = appendToRun(ctx, tx, run, id.NewEntry(), resultMessage(t.Part, text, outcome, t.edits), snapshot)
		if err == nil {
			t.chats.setHead(run.ID, entry.ID)
		}

		return err
	})

	return entry, err
}

// Release lets go of a call that Finish never saved, as after a panic in the
// tool. The call stays open, and gets a result with the outcome unknown when
// its run ends.
func (t *ToolCall) Release() {
	t.release()
}

func resultMessage(call Part, text string, outcome Outcome, edits []Edit) Message {
	result := textMessage(RoleTool, text)
	result.Call, result.Name, result.Outcome, result.Edits = call.ID, call.Name, outcome, edits

	return result
}

// findCall finds one of the run's tool calls, and its result if it has one.
func findCall(ctx context.Context, from store.Reader, run store.Run, call string) (Part, *Entry, error) {
	written, err := store.RunEntries[Message](ctx, from, run.ID)
	if err != nil {
		return Part{}, nil, err
	}

	made, _ := calls(written)

	at := slices.IndexFunc(made, func(part Part) bool { return part.ID == call })
	if at < 0 {
		return Part{}, nil, &api.Error{Code: api.CodeNotFound, Message: fmt.Sprintf("run %s made no tool call %q", run.ID, call)}
	}

	for _, node := range written {
		if node.Body.Role == RoleTool && node.Body.Call == call {
			return made[at], new(entryFrom(node)), nil
		}
	}

	return made[at], nil, nil
}

// toolCalls lists the calls the run's assistant messages made, and those among
// them without a result. Only the run's own entries are read: every run ends
// with its calls closed, so earlier runs can't leave one open.
func toolCalls(ctx context.Context, from store.Reader, run id.Run) (made, open []Part, err error) {
	written, err := store.RunEntries[Message](ctx, from, run)
	if err != nil {
		return nil, nil, err
	}

	made, open = calls(written)

	return made, open, nil
}

// calls lists the tool calls the entries make, and those among them that no
// later entry answers.
func calls(entries []store.Node[Message]) (made, open []Part) {
	for _, node := range entries {
		for _, part := range node.Body.Parts {
			if node.Body.Role == RoleAssistant && part.Type == PartToolCall {
				made, open = append(made, part), append(open, part)
			}
		}

		if node.Body.Role == RoleTool {
			open = slices.DeleteFunc(open, func(call Part) bool { return call.ID == node.Body.Call })
		}
	}

	return made, open
}
