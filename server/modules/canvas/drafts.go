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
	changed map[id.Chat]chan struct{}
	next    uint64
}

// stream is text streaming in that a draft is compiled from at most every
// draftEvery, the last time after the text stops growing. Its fields are
// guarded by drafts.mu.
type stream struct {
	chat  id.Chat
	run   id.Run
	order uint64

	// text is the longest text heard, and compiled its length when it was
	// last compiled.
	text     string
	compiled int
	last     time.Time
	timer    *time.Timer
	busy     bool
	done     bool
}

// schedule runs compile once draftEvery has passed since the last compile
// started, unless one is waiting or running or the text hasn't grown.
func (s *stream) schedule(compile func()) {
	if s.done || s.timer != nil || s.busy || len(s.text) == s.compiled {
		return
	}
	s.timer = time.AfterFunc(max(draftEvery-time.Since(s.last), 0), compile)
}

// start begins a compile, and answers with the text to compile, or false
// once the stream is stopped.
func (s *stream) start() (string, bool) {
	s.timer = nil
	if s.done {
		return "", false
	}
	s.busy, s.last = true, time.Now()
	return s.text, true
}

// finish ends the compile of text, and reports whether the stream goes on.
func (s *stream) finish(text string) bool {
	s.busy, s.compiled = false, len(text)
	return !s.done
}

// stop ends the stream, and reports false when it had ended already.
func (s *stream) stop() bool {
	if s.done {
		return false
	}
	s.done = true
	if s.timer != nil {
		s.timer.Stop()
		s.timer = nil
	}
	return true
}

// callDraft is one call's draft as its input streams in.
type callDraft struct {
	stream
	call string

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
		d.next++
		draft = &callDraft{chat: in.Chat, run: in.Run, order: d.next, call: in.Call}
		d.calls[in.Call] = draft
		context.AfterFunc(in.Ended, func() {
			d.mu.Lock()
			defer d.mu.Unlock()
			d.forget(draft)
		})
	}
	if len(in.Input) > len(draft.text) {
		draft.text = in.Input
		draft.schedule(func() { d.compile(draft) })
	}
}

func (d *drafts) compile(draft *callDraft) {
	d.mu.Lock()
	input, ok := draft.start()
	canvas, before := draft.canvas, draft.before
	d.mu.Unlock()
	if !ok {
		return
	}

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
		if code, runtime, errs := CompileDraft(in.source, in.files); len(errs) == 0 {
			view = &DraftView{
				Run: draft.run, Call: draft.call, Canvas: canvas, Title: in.title, Code: code, Runtime: runtime,
				Height: before.Height, State: api.JSONObject(before.State),
			}
		}
	}

	d.mu.Lock()
	defer d.mu.Unlock()
	draft.canvas, draft.before = canvas, before
	if !draft.finish(input) {
		return
	}
	if view != nil {
		draft.view = view
		d.wake(draft.chat)
	}
	draft.schedule(func() { d.compile(draft) })
}

// drop forgets call's draft.
func (d *drafts) drop(call string) {
	d.mu.Lock()
	defer d.mu.Unlock()
	if draft := d.calls[call]; draft != nil {
		d.forget(draft)
	}
}

// forget drops draft. The caller holds d.mu.
func (d *drafts) forget(draft *callDraft) {
	if !draft.stop() {
		return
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
