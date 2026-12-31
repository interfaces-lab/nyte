package chats

import (
	"cmp"
	"context"
	"errors"
	"fmt"
	"slices"
	"sync"
	"time"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/internal/id"
	"github.com/interfaces-lab/nyte/server/store"
)

const (
	editRecords   = 256
	nestedRecords = 256
	nestedInput   = 2 << 10
	nestedText    = 2 << 10
)

type ToolCall struct {
	Part
	Folder  string
	Context context.Context

	chats   *Chats
	work    *working
	release func()
	cancel  context.CancelFunc
	child   *id.Chat
	direct  bool
	saved   bool

	parent   *ToolCall
	recorded *unsavedCalls
	record   int

	edits     []Edit
	moreEdits int
	writes    []Write
	nest      nesting
	imaged    int
	images    []Part
}

type nesting struct {
	unsavedCalls
	closed bool
	inside sync.WaitGroup
}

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
	child *id.Chat
}

func (c *Chats) StartCall(ctx context.Context, engine api.Engine, run id.Run, call string) (*ToolCall, error) {
	work, err := c.claimed(ctx, run, engine)
	if err != nil {
		return nil, err
	}
	// A result on its way answers the call, so wait for it.
	work.write.Lock()
	defer work.write.Unlock()
	c.mu.Lock()
	part, answer, made := work.made(call)
	c.mu.Unlock()
	switch {
	case !made:
		return nil, apiErrf(api.CodeNotFound, "run %s made no tool call %q", run, call)
	case answer != nil:
		return nil, apiErrf(api.CodeConflict, "tool call %q already has a result", call)
	}
	return c.bindTool(ctx, work, &ToolCall{Part: part, Folder: work.folder, chats: c, work: work})
}

func (c *Chats) StartTool(ctx context.Context, engine api.Engine, run id.Run, call Part, parent string) (*ToolCall, error) {
	work, err := c.claimed(ctx, run, engine)
	if err != nil {
		return nil, err
	}
	if err := c.goExternal(ctx, work); err != nil {
		return nil, err
	}
	started := &ToolCall{Part: call, Folder: work.folder, chats: c, work: work, direct: true}
	if parent != "" {
		c.mu.Lock()
		work.keep(parent).add(started, parent)
		c.mu.Unlock()
	}
	return c.bindTool(ctx, work, started)
}

func (u *unsavedCalls) add(call *ToolCall, parent string) {
	call.ID = fmt.Sprintf("%s:%d", parent, len(u.calls)+u.more)
	if len(u.calls) == nestedRecords {
		u.more++
		return
	}
	kept := NestedCall{ID: call.ID, Name: call.Name, At: time.Now().UTC()}
	if len(call.Input) <= nestedInput {
		kept.Input = call.Input
	}
	call.recorded, call.record = u, len(u.calls)
	u.calls = append(u.calls, kept)
}

func (w *working) keep(call string) *unsavedCalls {
	kept := w.unsaved[call]
	if kept == nil {
		kept = &unsavedCalls{}
		w.unsaved[call] = kept
	}
	return kept
}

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

	started := &ToolCall{Folder: outer.Folder, chats: c, work: work, parent: outer}
	started.Part = Part{Type: PartToolCall, Name: name, Input: input}
	if _, err := c.bindTool(ctx, work, started); err != nil {
		return nil, err
	}
	c.store.Wake(work.chat)
	return started, nil
}

func (c *Chats) bindTool(ctx context.Context, work *working, started *ToolCall) (*ToolCall, error) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if work.ending {
		return nil, ended(work.run, "ending")
	}
	outer := started.parent
	if outer != nil {
		if outer.nest.closed {
			return nil, apiErrf(api.CodeConflict, "tool call %q is finishing, so it runs no more calls inside it", outer.ID)
		}
		outer.nest.add(started, outer.ID)
	}
	if !started.direct && work.calls[started.ID] != nil {
		return nil, apiErrf(api.CodeConflict, "the server already started tool call %q", started.ID)
	}
	registered := started.ID != "" && work.calls[started.ID] == nil
	if registered {
		work.calls[started.ID] = started
	}
	if outer != nil {
		outer.nest.inside.Add(1)
	}
	work.tools.Add(1)

	running, end := context.WithCancelCause(ctx)
	cancel := func() { end(nil) }
	unhook := context.AfterFunc(work.ended, cancel)
	unhookOuter := func() bool { return false }
	if outer != nil {
		unhookOuter = context.AfterFunc(outer.Context, func() { end(context.Cause(outer.Context)) })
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
				work.unsaved[started.ID] = &started.nest.unsavedCalls
				nestedChanged = true
			}
			forgot := work.draft.forget(started.ID)
			c.mu.Unlock()
			if forgot || nestedChanged || !started.saved {
				c.store.Wake(work.chat)
			}
		}
		if outer != nil {
			outer.nest.inside.Done()
		}
		work.tools.Done()
	})
	return started, nil
}

func (t *ToolCall) closeNest() {
	t.chats.mu.Lock()
	t.nest.closed = true
	t.chats.mu.Unlock()
	t.cancel()
	t.nest.inside.Wait()
}

func (t *ToolCall) delegatedTo(child id.Chat) {
	t.chats.mu.Lock()
	t.child = &child
	switch {
	case t.recorded != nil:
		t.recorded.calls[t.record].Child = t.child
	case t.direct && t.ID != "":
		t.work.keep(t.ID).child = t.child
	}
	t.chats.mu.Unlock()
	t.chats.store.Wake(t.work.chat)
}

var waitStarted = func(id.Run) {}

func (t *ToolCall) waitOn(child id.Chat) (*wait, func()) {
	waiting := &wait{call: t.ID, chat: child, state: waitActive}
	t.chats.mu.Lock()
	t.work.waits = append(t.work.waits, waiting)
	t.chats.mu.Unlock()
	t.chats.store.Wake(t.work.chat)
	waitStarted(t.work.run)
	return waiting, func() {
		t.chats.mu.Lock()
		t.work.waits = slices.DeleteFunc(t.work.waits, func(held *wait) bool { return held == waiting })
		t.chats.mu.Unlock()
		t.chats.store.Wake(t.work.chat)
	}
}

// A call stays visible until its write commits. A second call leaving in the
// same batch must already know it cannot hand the wait back to this one.
func (t *ToolCall) nextWait(leaving *wait) *wait {
	t.chats.mu.Lock()
	defer t.chats.mu.Unlock()
	leaving.state = waitLeaving
	for _, other := range t.work.waits {
		if other.chat == leaving.chat && other.state != waitLeaving {
			return other
		}
	}
	return nil
}

func (t *ToolCall) Chat() id.Chat { return t.work.chat }

func (t *ToolCall) Run() id.Run { return t.work.run }

func (t *ToolCall) Release() { t.release() }

func (t *ToolCall) Writes() []Write { return t.writes }

func (t *ToolCall) Progress(output string) {
	if t.ID == "" || t.parent != nil || t.recorded != nil {
		return
	}
	c := t.chats
	c.mu.Lock()
	work := c.working[t.work.run]
	if work == nil {
		c.mu.Unlock()
		return
	}
	_ = work.draft.append(work.head, progressParams{Item: t.ID, Kind: LiveTool, Text: output})
	c.mu.Unlock()
	c.store.Wake(t.work.chat)
}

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
	t.chats.review(t.Context, t.work.chat, []Write{write})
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

func (t *ToolCall) Settle(text string, outcome Outcome) {
	defer t.release()
	if t.recorded == nil {
		return
	}
	from, _ := tail(text, nestedText)
	t.chats.mu.Lock()
	kept := &t.recorded.calls[t.record]
	kept.Outcome, kept.Text, kept.Child = outcome, text[from:], t.child
	t.chats.mu.Unlock()
}

// CutOff says why a call ended before its tool did, for its result.
func CutOff(ctx context.Context) string {
	if errors.Is(context.Cause(ctx), api.ErrStopping) {
		return "The Nyte server stopped before this finished, so it was cut off partway. Check what it did before you run it again."
	}
	return "Stopped before it finished."
}

func settledCalls(running []NestedCall) []NestedCall {
	kept := slices.Clone(running)
	for i := range kept {
		kept[i].Outcome = cmp.Or(kept[i].Outcome, OutcomeUnknown)
	}
	return kept
}

func (t *ToolCall) Finish(text string, outcome Outcome) (Entry, error) {
	defer t.release()
	t.closeNest()

	message := resultMessage(t.Part, text, outcome, t.edits, t.moreEdits)
	t.chats.mu.Lock()
	message.Child = t.child
	message.Calls, message.MoreCalls = settledCalls(t.nest.calls), t.nest.more
	message.Parts = append(message.Parts, t.images...)
	t.chats.mu.Unlock()

	t.work.write.Lock()
	defer t.work.write.Unlock()
	// A stop waits for the tools it ends, so a result still finds its run.
	added, err := t.chats.add(context.WithoutCancel(t.Context), t.work, id.NewEntry(), message, func(*working) error { return nil })
	t.saved = err == nil
	return entryFrom(added), err
}

func resultMessage(call Part, text string, outcome Outcome, edits []Edit, moreEdits int) Message {
	msg := textMessage(RoleTool, text)
	msg.Call, msg.Name, msg.Outcome, msg.Edits, msg.MoreEdits = call.ID, call.Name, outcome, edits, moreEdits
	return msg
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
