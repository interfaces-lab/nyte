package chats

import (
	"context"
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
	work    *working
	release func()
	child   *id.Chat
	edits   []Edit
	writes  []Write
	direct  bool
}

func (c *Chats) StartCall(ctx context.Context, engine api.Engine, run id.Run, call string) (*ToolCall, error) {
	saved, work, err := c.requireClaimed(ctx, c.store, run, engine)
	if err != nil {
		return nil, err
	}
	work.writeMu.RLock()
	defer work.writeMu.RUnlock()

	part, answer, err := c.findRunCall(ctx, c.store, saved, work, call)
	if err != nil {
		return nil, err
	}
	if answer != nil {
		return nil, apiErrf(api.CodeConflict, "tool call %q already has a result", call)
	}
	return c.bindTool(ctx, work, &ToolCall{Part: part, Folder: work.folder, chats: c, run: saved, work: work})
}

func (c *Chats) StartTool(ctx context.Context, engine api.Engine, run id.Run, call, name string) (*ToolCall, error) {
	saved, work, err := c.requireClaimed(ctx, c.store, run, engine)
	if err != nil {
		return nil, err
	}
	if !saved.External {
		if writeErr := c.store.Write(ctx, func(tx *store.Tx) error {
			if saved, work, err = c.requireClaimed(ctx, tx, run, engine); err != nil || saved.External {
				return err
			}
			return store.SetRunExternal(ctx, tx, run)
		}); writeErr != nil {
			return nil, writeErr
		}
	}
	started := &ToolCall{Folder: work.folder, chats: c, run: saved, work: work, direct: true}
	started.Part = Part{Type: PartToolCall, ID: call, Name: name}
	return c.bindTool(ctx, work, started)
}

func (c *Chats) bindTool(ctx context.Context, work *working, started *ToolCall) (*ToolCall, error) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if work.ending {
		return nil, ended(started.run.ID, "ending")
	}
	if !started.direct {
		if _, running := work.calls[started.ID]; running {
			return nil, apiErrf(api.CodeConflict, "the server already started tool call %q", started.ID)
		}
		work.calls[started.ID] = struct{}{}
	}
	work.tools.Add(1)

	running, cancel := context.WithCancel(ctx)
	unhook := context.AfterFunc(work.ended, cancel)
	started.Context = running
	started.release = sync.OnceFunc(func() {
		unhook()
		cancel()
		if !started.direct || started.ID != "" {
			c.mu.Lock()
			if !started.direct {
				delete(work.calls, started.ID)
			}
			work.draft.forget(started.ID)
			c.mu.Unlock()
			c.store.Wake(started.run.Chat)
		}
		work.tools.Done()
	})
	return started, nil
}

func (t *ToolCall) Chat() id.Chat   { return t.run.Chat }
func (t *ToolCall) Run() id.Run     { return t.run.ID }
func (t *ToolCall) Writes() []Write { return t.writes }
func (t *ToolCall) Release()        { t.release() }

func (t *ToolCall) Progress(output string) {
	if t.ID != "" {
		t.chats.extendDraft(t.run, t.ID, LiveTool, output)
	}
}

func (t *ToolCall) Wrote(write Write) {
	if t.direct {
		t.writes = append(t.writes, write)
		return
	}
	t.edits = append(t.edits, t.chats.record(context.WithoutCancel(t.Context), t.Folder, []Write{write})...)
}

func (t *ToolCall) Finish(text string, outcome Outcome) (Entry, error) {
	defer t.release()

	var entry Entry
	ctx := context.WithoutCancel(t.Context)
	t.work.writeMu.Lock()
	err := t.chats.store.Write(ctx, func(tx *store.Tx) error {
		run, err := requireRun(ctx, tx, t.run.ID)
		if err != nil {
			return err
		}
		if run.Status != store.RunRunning && run.Status != store.RunStopping {
			return ended(run.ID, string(run.Status))
		}
		message := resultMessage(t.Part, text, outcome, t.edits)
		message.Child = t.child
		entry, err = t.chats.appendToRun(ctx, tx, run, t.work, nil, id.NewEntry(), message)
		return err
	})
	if err == nil {
		t.chats.commitEntry(t.work, t.work, entry, "")
	}
	t.work.writeMu.Unlock()
	return entry, err
}

func resultMessage(call Part, text string, outcome Outcome, edits []Edit) Message {
	msg := textMessage(RoleTool, text)
	msg.Call, msg.Name, msg.Outcome, msg.Edits = call.ID, call.Name, outcome, edits
	return msg
}

func findCall(ctx context.Context, from store.Reader, run store.Run, call string) (Part, *Entry, error) {
	written, err := store.RunEntries[Message](ctx, from, run.ID)
	if err != nil {
		return Part{}, nil, err
	}
	var made Part
	found := false
	for _, node := range written {
		if node.Body.Role == RoleAssistant {
			for _, part := range node.Body.Parts {
				if part.Type == PartToolCall && part.ID == call {
					made, found = part, true
				}
			}
		} else if node.Body.Role == RoleTool && node.Body.Call == call && found {
			return made, new(entryFrom(node)), nil
		}
	}
	if !found {
		return Part{}, nil, apiErrf(api.CodeNotFound, "run %s made no tool call %q", run.ID, call)
	}
	return made, nil, nil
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
		switch node.Body.Role {
		case RoleAssistant:
			for _, part := range node.Body.Parts {
				if part.Type == PartToolCall {
					made, open = append(made, part), append(open, part)
				}
			}
		case RoleTool:
			open = slices.DeleteFunc(open, func(call Part) bool { return call.ID == node.Body.Call })
		}
	}
	return made, open
}
