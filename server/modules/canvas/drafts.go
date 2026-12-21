package canvas

import (
	"cmp"
	"context"
	"slices"
	"sync"
	"time"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/chats"
	"github.com/interfaces-lab/nyte/server/internal/id"
	"github.com/interfaces-lab/nyte/server/store"
)

const (
	// renderTool is the tool whose streaming input is drawn as a draft.
	renderTool = "canvas_render"
	// draftEvery is the least time between two compiles of a call's draft.
	draftEvery = 200 * time.Millisecond
)

// DraftView is a canvas still streaming in at a canvas_render call that
// hasn't finished, as canvas.watch lists it. It is compiled from the input
// so far, and replaced as more arrives.
type DraftView struct {
	Run     id.Run         `json:"run"`
	Call    string         `json:"call" jsonschema:"the canvas_render call it streams in at, where it is shown"`
	Canvas  string         `json:"canvas,omitzero" jsonschema:"the canvas the call adds a version to, once its input names one"`
	Title   string         `json:"title,omitzero" jsonschema:"the title as far as it has come"`
	Code    string         `json:"code" jsonschema:"precompiled ES module JavaScript ready to load in the canvas shell as a draft"`
	Runtime int            `json:"runtime" jsonschema:"minimum canvas shell runtime version required"`
	Height  int            `json:"height,omitzero" jsonschema:"with canvas, the height its latest version drew at, in pixels"`
	State   api.JSONObject `json:"state,omitzero" jsonschema:"with canvas, the state the owner left in its latest version, which the draft starts from"`
}

// drafts keeps the latest draft that compiled of each canvas_render call
// whose input is streaming, and of each ui island in a streaming reply, in
// memory only.
type drafts struct {
	records *store.Store

	mu      sync.Mutex
	calls   map[string]*callDraft
	replies map[string]*replyDraft
	runs    map[id.Run]bool
	changed map[id.Chat]chan struct{}
	next    uint64
}

// callDraft is one call's draft as its input streams in.
type callDraft struct {
	chat  id.Chat
	run   id.Run
	call  string
	order uint64

	// input is the longest input heard, and compiled its length when it
	// was last compiled.
	input    string
	compiled int
	last     time.Time
	timer    *time.Timer
	busy     bool
	done     bool

	// canvas is the canvas the input names, and before its latest version,
	// read once.
	canvas string
	before store.Canvas
	view   *DraftView
}

// ToolInput takes the input of a canvas_render call so far, and compiles a
// draft from it at most every 200 ms, the last one after the input stops
// growing. The draft is dropped when canvas.render for the call finishes or
// the run ends.
func (s *Service) ToolInput(in chats.ToolInput) {
	if in.Name != renderTool {
		return
	}
	d := &s.drafts
	d.mu.Lock()
	defer d.mu.Unlock()
	draft := d.calls[in.Call]
	if draft == nil {
		if d.calls == nil {
			d.calls = map[string]*callDraft{}
		}
		d.next++
		draft = &callDraft{chat: in.Chat, run: in.Run, call: in.Call, order: d.next}
		d.calls[in.Call] = draft
		if d.runs == nil {
			d.runs = map[id.Run]bool{}
		}
		if !d.runs[in.Run] && in.Ended != nil {
			d.runs[in.Run] = true
			run := in.Run
			context.AfterFunc(in.Ended, func() { d.dropRun(run) })
		}
	}
	if len(in.Input) <= len(draft.input) {
		return
	}
	draft.input = in.Input
	d.schedule(draft)
}

// schedule compiles draft once draftEvery has passed since it last did,
// unless a compile is waiting or running. The caller holds d.mu.
func (d *drafts) schedule(draft *callDraft) {
	if draft.done || draft.timer != nil || draft.busy || len(draft.input) == draft.compiled {
		return
	}
	wait := max(draftEvery-time.Since(draft.last), 0)
	draft.timer = time.AfterFunc(wait, func() { d.compile(draft) })
}

func (d *drafts) compile(draft *callDraft) {
	d.mu.Lock()
	draft.timer = nil
	if draft.done {
		d.mu.Unlock()
		return
	}
	draft.busy, draft.last = true, time.Now()
	input, canvas, before := draft.input, draft.canvas, draft.before
	d.mu.Unlock()

	in := readPartialInput(input)
	if in.canvas != "" && in.canvas != canvas {
		canvas, before = in.canvas, store.Canvas{}
		ctx := context.Background()
		_ = d.records.Read(ctx, func(from *store.Snapshot) (err error) {
			before, _, err = store.GetCanvas(ctx, from, draft.chat, canvas, 0)
			return err
		})
	}
	var view *DraftView
	if in.started {
		if compiled, err := CompileDraft(in.source, in.files); err == nil {
			view = &DraftView{Run: draft.run, Call: draft.call, Canvas: canvas, Title: in.title, Code: compiled.Code, Runtime: compiled.Runtime}
			if canvas != "" {
				view.Height, view.State = before.Height, api.JSONObject(before.State)
			}
		}
	}

	d.mu.Lock()
	defer d.mu.Unlock()
	draft.busy, draft.compiled = false, len(input)
	draft.canvas, draft.before = canvas, before
	if draft.done {
		return
	}
	if view != nil {
		draft.view = view
		d.wake(draft.chat)
	}
	d.schedule(draft)
}

// drop forgets call's draft.
func (d *drafts) drop(call string) {
	d.mu.Lock()
	defer d.mu.Unlock()
	if draft := d.calls[call]; draft != nil {
		d.forget(draft)
	}
}

// dropRun forgets the drafts of run's calls and replies.
func (d *drafts) dropRun(run id.Run) {
	d.mu.Lock()
	defer d.mu.Unlock()
	delete(d.runs, run)
	for _, draft := range d.calls {
		if draft.run == run {
			d.forget(draft)
		}
	}
	for _, reply := range d.replies {
		if reply.run == run {
			d.forgetReply(reply)
		}
	}
}

// forget drops draft. The caller holds d.mu.
func (d *drafts) forget(draft *callDraft) {
	draft.done = true
	if draft.timer != nil {
		draft.timer.Stop()
		draft.timer = nil
	}
	delete(d.calls, draft.call)
	if draft.view != nil {
		d.wake(draft.chat)
	}
}

// wake tells chat's watches its drafts changed. The caller holds d.mu.
func (d *drafts) wake(chat id.Chat) {
	if changed := d.changed[chat]; changed != nil {
		close(changed)
		delete(d.changed, chat)
	}
}

// read answers with chat's drafts, oldest call first, the islands of its
// streaming replies, and a channel closed when either changes.
func (d *drafts) read(chat id.Chat) ([]*DraftView, []*IslandView, <-chan struct{}) {
	d.mu.Lock()
	defer d.mu.Unlock()
	changed := d.changed[chat]
	if changed == nil {
		if d.changed == nil {
			d.changed = map[id.Chat]chan struct{}{}
		}
		changed = make(chan struct{})
		d.changed[chat] = changed
	}
	var shown []*callDraft
	for _, draft := range d.calls {
		if draft.chat == chat && draft.view != nil {
			shown = append(shown, draft)
		}
	}
	slices.SortFunc(shown, func(a, b *callDraft) int { return cmp.Compare(a.order, b.order) })
	views := make([]*DraftView, len(shown))
	for i, draft := range shown {
		views[i] = draft.view
	}
	return views, d.readIslands(chat), changed
}
