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

type ToolCall struct {
	Part

	Folder  string
	Context context.Context

	chats   *Chats
	run     store.Run
	release func()

	edits  []Edit
	writes []Write
	direct bool
}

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

func (c *Chats) StartTool(ctx context.Context, engine api.Engine, run id.Run, call, name string) (*ToolCall, error) {
	started := &ToolCall{
		Part:   Part{Type: PartToolCall, ID: call, Name: name},
		chats:  c,
		direct: true,
	}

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

		chat, err := requireChat(ctx, from, saved.Chat)
		started.Folder = chat.Folder

		return err
	})
	if err != nil {
		return nil, err
	}

	c.mu.Lock()
	defer c.mu.Unlock()

	if work.ending {
		return nil, ended(run, "ending")
	}

	work.tools.Add(1)

	running, cancel := context.WithCancel(ctx)
	unhook := context.AfterFunc(work.ended, cancel)

	started.Context = running
	started.release = sync.OnceFunc(func() {
		unhook()
		cancel()

		if call != "" {
			c.mu.Lock()
			work.draft.forget(call)
			c.mu.Unlock()

			c.store.Wake(started.run.Chat)
		}

		work.tools.Done()
	})

	return started, nil
}

func (t *ToolCall) Chat() id.Chat { return t.run.Chat }

func (t *ToolCall) Run() id.Run { return t.run.ID }

func (t *ToolCall) Progress(output string) {
	if t.ID == "" {
		return
	}

	t.chats.extendDraft(t.run, t.ID, LiveTool, output)
}

func (t *ToolCall) Wrote(write Write) {
	if t.direct {
		t.writes = append(t.writes, write)

		return
	}

	t.edits = append(t.edits, t.chats.record(context.WithoutCancel(t.Context), t.Folder, []Write{write})...)
}

func (t *ToolCall) Writes() []Write {
	return t.writes
}

func (t *ToolCall) Finish(text string, outcome Outcome) (Entry, error) {
	defer t.release()

	var entry Entry

	ctx := context.WithoutCancel(t.Context)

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

func (t *ToolCall) Release() {
	t.release()
}

func resultMessage(call Part, text string, outcome Outcome, edits []Edit) Message {
	result := textMessage(RoleTool, text)
	result.Call, result.Name, result.Outcome, result.Edits = call.ID, call.Name, outcome, edits

	return result
}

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

func toolCalls(ctx context.Context, from store.Reader, run id.Run) (made, open []Part, err error) {
	written, err := store.RunEntries[Message](ctx, from, run)
	if err != nil {
		return nil, nil, err
	}

	made, open = calls(written)

	return made, open, nil
}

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
