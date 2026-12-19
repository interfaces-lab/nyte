package chats

import (
	"cmp"
	"context"
	"fmt"
	"slices"
	"sync"
	"time"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/internal/id"
	"github.com/interfaces-lab/nyte/server/store"
)

const (
	// editRecords is how many of the files a tool result wrote its entry
	// keeps, so one result that rewrote a whole tree stays a small row: an
	// edit takes about 160 bytes, and the most one result wrote was 4,252.
	editRecords   = 256
	nestedRecords = 256
	nestedInput   = 2 << 10
	nestedText    = 2 << 10
)

// ToolCall is a call of a tool the server runs for a run. [Chats.StartCall],
// [Chats.StartTool] and [Chats.StartNested] start one, and it holds the run
// open until Finish, Settle or Release lets it go. Its methods are safe for
// concurrent use.
type ToolCall struct {
	Part
	// Folder is the folder the tool runs in, the run's chat's.
	Folder string
	// Context ends when the call is let go, when its run ends, or when the
	// call it runs inside ends.
	Context context.Context

	chats   *Chats
	run     store.Run
	work    *working
	release func()
	cancel  context.CancelFunc
	child   *id.Chat
	direct  bool
	saved   bool

	// parent is the call this one runs inside, and record its place in
	// parent's nest.calls, or -1 when it is only counted.
	parent *ToolCall
	record int

	// Guarded by chats.mu, since the calls nested in it write to them.
	// moreEdits counts the files written past the editRecords kept.
	edits     []Edit
	moreEdits int
	writes    []Write
	nest      nesting
	// imaged counts the images taken for the result, kept and still being
	// kept; images are those kept.
	imaged int
	images []Part
}

// nesting is what a call holds of the calls made inside it.
type nesting struct {
	calls  []NestedCall
	more   int
	made   int
	closed bool
	inside sync.WaitGroup
}

// NestedCall is the record of a call a tool made inside its own call with
// tools.nest, kept on the parent's result.
type NestedCall struct {
	ID      string         `json:"id" jsonschema:"the parent call's ID, a colon and the call's number among its nested calls, from 0"`
	Name    string         `json:"name"`
	Input   api.JSONObject `json:"input,omitzero" jsonschema:"left out when over 2 KB"`
	Outcome Outcome        `json:"outcome"`
	Text    string         `json:"text,omitzero" jsonschema:"the last 2 KB of its result"`
	Child   *id.Chat       `json:"child,omitzero" jsonschema:"the chat it delegated to"`
	At      time.Time      `json:"at"`
}

type unsavedCalls struct {
	calls []NestedCall
	more  int
}

// StartCall starts the server's run of call, a tool call run made that has no
// result yet. engine must hold run's claim. Save the result with Finish, and
// call Release when done in every case: it does nothing after Finish. It
// returns a not-found error when run made no such call, and a conflict error
// when the call already has a result or the server already started it.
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

// StartTool starts a call of the tool name for an engine that saves the call
// and its result itself, as an external harness does, and marks run external.
// call is the engine's ID for the call. engine must hold run's claim. The
// result is the engine's to save: call Release when the tool is done, then
// read what it wrote with Writes.
func (c *Chats) StartTool(ctx context.Context, engine api.Engine, run id.Run, call, name string) (*ToolCall, error) {
	saved, work, err := c.requireClaimed(ctx, c.store, run, engine)
	if err != nil {
		return nil, err
	}
	if !saved.External {
		if err := c.store.Write(ctx, func(tx *store.Tx) error {
			if saved, work, err = c.requireClaimed(ctx, tx, run, engine); err != nil || saved.External {
				return err
			}
			return store.SetRunExternal(ctx, tx, run)
		}); err != nil {
			return nil, err
		}
	}
	started := &ToolCall{Folder: work.folder, chats: c, run: saved, work: work, direct: true}
	started.Part = Part{Type: PartToolCall, ID: call, Name: name}
	return c.bindTool(ctx, work, started)
}

// StartNested starts a call of the tool name inside parent, a call the
// server is running for run now, as tools.nest does. The caller must hold
// run's claim or, as answers tells by parent's tool, be answering parent.
// Settle records the call's result on parent's, not as an entry.
func (c *Chats) StartNested(ctx context.Context, engine api.Engine, run id.Run, parent, name string, input api.JSONObject, answers func(tool string) bool) (*ToolCall, error) {
	saved, err := requireRun(ctx, c.store, run)
	if err != nil {
		return nil, err
	}
	c.mu.Lock()
	work := c.working[run]
	var outer *ToolCall
	if work != nil {
		outer = work.calls[parent]
	}
	c.mu.Unlock()

	switch {
	case saved.Status == store.RunQueued:
		return nil, apiErrf(api.CodeConflict, "run %s hasn't been claimed yet", run)
	case saved.Status != store.RunRunning || work == nil:
		return nil, ended(run, string(saved.Status))
	case outer == nil:
		return nil, apiErrf(api.CodeNotFound, "run %s is running no tool call %q", run, parent)
	case outer.parent != nil:
		return nil, apiErrf(api.CodeConflict, "tool call %q runs inside %q, and a call made inside a nested call is refused", parent, outer.parent.ID)
	case work.connection != engine.Connection && !answers(outer.Name):
		return nil, apiErrf(api.CodeDenied, "only the connection holding run %s's claim, or the one answering %q, can run tools inside it", run, parent)
	}

	started := &ToolCall{Folder: outer.Folder, chats: c, run: saved, work: work, parent: outer, record: -1}
	started.Part = Part{Type: PartToolCall, Name: name, Input: input}
	if _, err := c.bindTool(ctx, work, started); err != nil {
		return nil, err
	}
	c.store.Wake(saved.Chat)
	return started, nil
}

func (c *Chats) bindTool(ctx context.Context, work *working, started *ToolCall) (*ToolCall, error) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if work.ending {
		return nil, ended(started.run.ID, "ending")
	}
	outer := started.parent
	if outer != nil {
		if outer.nest.closed {
			return nil, apiErrf(api.CodeConflict, "tool call %q is finishing, so it runs no more calls inside it", outer.ID)
		}
		started.ID = fmt.Sprintf("%s:%d", outer.ID, outer.nest.made)
	}
	if !started.direct && work.calls[started.ID] != nil {
		return nil, apiErrf(api.CodeConflict, "the server already started tool call %q", started.ID)
	}
	registered := started.ID != "" && work.calls[started.ID] == nil
	if registered {
		work.calls[started.ID] = started
	}
	if outer != nil {
		outer.nest.made++
		if len(outer.nest.calls) < nestedRecords {
			kept := NestedCall{ID: started.ID, Name: started.Name, At: time.Now().UTC()}
			if len(started.Input) <= nestedInput {
				kept.Input = started.Input
			}
			started.record = len(outer.nest.calls)
			outer.nest.calls = append(outer.nest.calls, kept)
		} else {
			outer.nest.more++
		}
		outer.nest.inside.Add(1)
		work.nestedGen.Add(1)
	}
	work.tools.Add(1)

	running, cancel := context.WithCancel(ctx)
	unhook := context.AfterFunc(work.ended, cancel)
	unhookOuter := func() bool { return false }
	if outer != nil {
		unhookOuter = context.AfterFunc(outer.Context, cancel)
	}
	started.Context, started.cancel = running, cancel
	started.release = sync.OnceFunc(func() {
		started.closeNest()
		unhook()
		unhookOuter()
		cancel()
		if !started.direct || started.ID != "" {
			c.mu.Lock()
			if registered {
				delete(work.calls, started.ID)
			}
			nestedChanged := outer != nil || started.child != nil
			if !started.direct && !started.saved && len(started.nest.calls)+started.nest.more > 0 {
				work.unsaved[started.ID] = unsavedCalls{calls: started.nest.calls, more: started.nest.more}
				nestedChanged = true
			}
			if nestedChanged {
				work.nestedGen.Add(1)
			}
			forgot := work.draft.forget(started.ID)
			c.mu.Unlock()
			if forgot || nestedChanged || !started.saved {
				c.store.Wake(started.run.Chat)
			}
		}
		if outer != nil {
			outer.nest.inside.Done()
		}
		work.tools.Done()
	})
	return started, nil
}

// closeNest refuses calls inside t from now on, cancels those running and
// waits for them to end.
func (t *ToolCall) closeNest() {
	t.chats.mu.Lock()
	t.nest.closed = true
	t.chats.mu.Unlock()
	t.cancel()
	t.nest.inside.Wait()
}

// delegatedTo records the chat the call works with, so its step links to it
// while the call runs. A nested call's record links to it too.
func (t *ToolCall) delegatedTo(child id.Chat) {
	t.chats.mu.Lock()
	t.child = &child
	if t.record >= 0 && t.parent != nil {
		t.parent.nest.calls[t.record].Child = t.child
	}
	t.work.nestedGen.Add(1)
	t.chats.mu.Unlock()
	t.chats.store.Wake(t.run.Chat)
}

// waitOn says the call's run is waiting on child until the call releases it.
func (t *ToolCall) waitOn(child id.Chat) func() {
	waiting := &wait{call: t.ID, chat: child}
	t.chats.mu.Lock()
	t.work.waits = append(t.work.waits, waiting)
	t.chats.mu.Unlock()
	t.chats.store.Wake(t.run.Chat)
	return func() {
		t.chats.mu.Lock()
		t.work.waits = slices.DeleteFunc(t.work.waits, func(held *wait) bool { return held == waiting })
		t.chats.mu.Unlock()
		t.chats.store.Wake(t.run.Chat)
	}
}

// Chat is the chat the call's run belongs to.
func (t *ToolCall) Chat() id.Chat { return t.run.Chat }

// Run is the run that made the call.
func (t *ToolCall) Run() id.Run { return t.run.ID }

// Release lets go of the call: it cancels the calls running inside it, waits
// for them to end, and ends Context. A call released before Finish saves no
// result. Calling it again does nothing.
func (t *ToolCall) Release() { t.release() }

// Writes are the files a call tools.run started wrote, itself and inside
// it. Read them once the call is released.
func (t *ToolCall) Writes() []Write { return t.writes }

// Progress adds output to the call's live output, which turns.watch shows
// until the result lands. A nested call, a call without an ID, or a call
// whose run has ended shows nothing.
func (t *ToolCall) Progress(output string) {
	if t.ID == "" || t.parent != nil {
		return
	}
	c := t.chats
	c.mu.Lock()
	work := c.working[t.run.ID]
	if work == nil {
		c.mu.Unlock()
		return
	}
	_ = work.draft.append(work.head, progressParams{Item: t.ID, Kind: LiveTool, Text: output})
	c.mu.Unlock()
	c.store.Wake(t.run.Chat)
}

// Wrote records a file the call wrote. A nested call's writes are its
// parent's. A call StartTool started keeps the write for Writes. Any other
// call tells [Chats.Review] of it and keeps the edit for its result, up to
// 256 files, counting the rest.
func (t *ToolCall) Wrote(write Write) {
	if t.parent != nil {
		t.parent.Wrote(write)
		return
	}
	if t.direct {
		t.chats.mu.Lock()
		defer t.chats.mu.Unlock()
		t.writes = append(t.writes, write)
		return
	}
	t.chats.review(t.Context, t.run.Chat, []Write{write})
	t.chats.mu.Lock()
	kept := len(t.edits)
	t.chats.mu.Unlock()
	var recorded []Edit
	var more int
	if kept < editRecords {
		recorded, more = t.chats.record(context.WithoutCancel(t.Context), t.Folder, []Write{write})
	} else if write.OldText == nil || write.NewText == nil || *write.OldText != *write.NewText {
		more = 1
	}
	t.chats.mu.Lock()
	defer t.chats.mu.Unlock()
	if room := editRecords - len(t.edits); len(recorded) > room {
		recorded, more = recorded[:room], more+len(recorded)-room
	}
	t.edits, t.moreEdits = append(t.edits, recorded...), t.moreEdits+more
}

// Settle records a nested call's result on its parent and lets the call go.
func (t *ToolCall) Settle(text string, outcome Outcome) {
	defer t.release()
	if t.record < 0 {
		return
	}
	from, _ := tail([]byte(text), nestedText)
	t.chats.mu.Lock()
	kept := &t.parent.nest.calls[t.record]
	kept.Outcome, kept.Text, kept.Child = outcome, text[from:], t.child
	t.work.nestedGen.Add(1)
	t.chats.mu.Unlock()
}

func settledCalls(running []NestedCall) []NestedCall {
	kept := slices.Clone(running)
	for i := range kept {
		kept[i].Outcome = cmp.Or(kept[i].Outcome, OutcomeUnknown)
	}
	return kept
}

// Finish saves the call's result after the run's latest entry and lets the
// call go. The result holds text and outcome, the files the call wrote, the
// calls made inside it and the images it took. It returns an error when the
// run has ended.
func (t *ToolCall) Finish(text string, outcome Outcome) (Entry, error) {
	defer t.release()
	t.closeNest()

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
		message := resultMessage(t.Part, text, outcome, t.edits, t.moreEdits)
		message.Child = t.child
		t.chats.mu.Lock()
		message.Calls, message.MoreCalls = settledCalls(t.nest.calls), t.nest.more
		message.Parts = append(message.Parts, t.images...)
		t.chats.mu.Unlock()
		node, err := t.chats.appendToRun(ctx, tx, run, t.work, nil, id.NewEntry(), message)
		if err != nil {
			return err
		}
		entry = entryFrom(node)
		t.chats.commitEntry(tx, t.work, t.work, node, t.ID, nil)
		return nil
	})
	if err == nil {
		t.saved = true
	}
	t.work.writeMu.Unlock()
	return entry, err
}

func resultMessage(call Part, text string, outcome Outcome, edits []Edit, moreEdits int) Message {
	msg := textMessage(RoleTool, text)
	msg.Call, msg.Name, msg.Outcome, msg.Edits, msg.MoreEdits = call.ID, call.Name, outcome, edits, moreEdits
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
