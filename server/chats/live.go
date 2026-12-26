package chats

import (
	"cmp"
	"context"
	"slices"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/google/jsonschema-go/jsonschema"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/internal/id"
	"github.com/interfaces-lab/nyte/server/store"
)

type LiveKind string

const (
	LiveText       LiveKind = "text"
	LiveThinking   LiveKind = "thinking"
	LiveTool       LiveKind = "tool"
	LiveToolInput  LiveKind = "tool_input"
	LiveRetry      LiveKind = "retry"
	LiveCompaction LiveKind = "compaction"
)

func (LiveKind) JSONSchema() *jsonschema.Schema {
	return &jsonschema.Schema{Type: "string", Enum: []any{LiveText, LiveThinking, LiveTool, LiveToolInput, LiveRetry, LiveCompaction}}
}

type Live struct {
	Run   id.Run     `json:"run"`
	Items []LiveItem `json:"items"`
}

type LiveItem struct {
	ID     string         `json:"id"`
	Kind   LiveKind       `json:"kind"`
	Offset int            `json:"offset,omitzero"`
	Text   string         `json:"text"`
	Name   string         `json:"name,omitzero" jsonschema:"a tool item's tool, when the engine runs it before saving its call; a tool_input item's tool"`
	Label  string         `json:"label,omitzero" jsonschema:"with name, a line saying what the tool does, as a step's label"`
	Tool   *ToolView      `json:"tool,omitzero" jsonschema:"with name, how the tool presents itself, as a step's tool"`
	Input  api.JSONObject `json:"input,omitzero" jsonschema:"with name, the tool's input when it takes at most 2 KB"`
	Child  *id.Chat       `json:"child,omitzero" jsonschema:"with name, the chat the tool delegated to, as a step's child"`
	Calls  []CallView     `json:"calls,omitzero" jsonschema:"with name, the server's tools the agent ran inside the call, as a step's calls"`
}

type ToolInput struct {
	Chat  id.Chat
	Run   id.Run
	Call  string
	Name  string
	Input string
	Ended context.Context
}

type ReplyText struct {
	Chat  id.Chat
	Run   id.Run
	Item  string
	Entry id.Entry
	Items []string
	Text  string
	Ended context.Context
}

type Retry struct {
	Attempt int       `json:"attempt" jsonschema:"the attempt that failed, from 1"`
	Until   time.Time `json:"until" jsonschema:"when the next attempt starts"`
	Reason  string    `json:"reason" jsonschema:"why the attempt failed, as the provider said"`
}

type progressParams struct {
	api.Object
	Run     id.Run         `json:"run"`
	Item    string         `json:"item"`
	Kind    LiveKind       `json:"kind"`
	Text    string         `json:"text,omitzero"`
	Name    string         `json:"name,omitzero" jsonschema:"with kind tool, the tool the engine is running before it saves the call, so the run shows it while it runs; with kind tool_input, the tool the model is calling"`
	Input   api.JSONObject `json:"input,omitzero" jsonschema:"with name, the tool's input"`
	Attempt int            `json:"attempt,omitzero" jsonschema:"with kind retry, the attempt that failed, from 1"`
	Until   time.Time      `json:"until,omitzero" jsonschema:"with kind retry, when the next attempt starts"`
}

type draft struct {
	after id.Entry
	reply []*draftItem
	tools []*draftItem
}

type draftItem struct {
	id           string
	kind         LiveKind
	text         *strings.Builder // whose String shares what was written, so each view of it is free
	fenced       bool             // whether text holds a code fence
	from, size   int              // where the last liveLimit of text start, and their size in JSON
	dropped      int
	start, until time.Time
	name         string
	input        api.JSONObject
	attempt      int
	next         time.Time
}

type shown struct {
	after id.Entry
	text  []Part
}

func (c *Chats) progress(ctx context.Context, engine api.Engine, p progressParams) (api.None, error) {
	switch {
	case p.Item == "" || p.Text == "" && p.Name == "" && p.Kind != LiveCompaction:
		return api.None{}, apiErr(api.CodeBadRequest, "runs.progress: item and text can't be empty")
	case jsonSize(p.Item) > nameLimit || jsonSize(p.Name) > nameLimit:
		return api.None{}, apiErrf(api.CodeBadRequest, "runs.progress: item and name take at most %d bytes written out", nameLimit)
	case p.Name != "" && p.Kind != LiveTool && p.Kind != LiveToolInput:
		return api.None{}, apiErr(api.CodeBadRequest, "runs.progress: only a tool's item and a tool_input item take name")
	case len(p.Input) > 0 && p.Kind != LiveTool:
		return api.None{}, apiErr(api.CodeBadRequest, "runs.progress: only a tool's item takes input")
	case (p.Attempt != 0 || !p.Until.IsZero()) && p.Kind != LiveRetry:
		return api.None{}, apiErr(api.CodeBadRequest, "runs.progress: only a retry notice takes attempt and until")
	case p.Attempt < 0:
		return api.None{}, apiErr(api.CodeBadRequest, "runs.progress: attempt counts from 1")
	}

	c.mu.Lock()
	if work := c.working[p.Run]; work != nil && !work.ending && work.connection == engine.Connection {
		chat := work.chat
		was, did := work.retry(), work.doing()
		item := work.draft.append(work.head, p)
		moved := (was == nil) != (work.retry() == nil) || (work.parent != nil && !work.doing().same(did))
		var input *ToolInput
		if item != nil && item.kind == LiveToolInput {
			input = &ToolInput{Chat: chat, Run: p.Run, Call: p.Item, Name: item.name, Input: item.text.String(), Ended: work.ended}
		}
		var reply *ReplyText
		if item != nil && item.kind == LiveText && item.fenced {
			reply = &ReplyText{Chat: chat, Run: p.Run, Item: p.Item, Text: item.text.String(), Ended: work.ended}
		}
		c.mu.Unlock()
		if item == nil {
			return api.None{}, apiErrf(api.CodeBadRequest, "runs.progress: a run shows at most %d items at once; save one with runs.append or runs.result first", liveItems)
		}
		if input != nil {
			c.toolInput(*input)
		}
		if reply != nil {
			c.replyText(*reply)
		}
		c.store.Wake(chat)
		if moved {
			c.store.WakeList(chat)
		}
		return api.None{}, nil
	}
	c.mu.Unlock()

	_, err := c.claimed(ctx, p.Run, engine)
	return api.None{}, cmp.Or(err, ended(p.Run, "ending"))
}

func (w *working) retry() *Retry {
	if w.draft.after != w.head || len(w.draft.reply) == 0 {
		return nil
	}
	last := w.draft.reply[len(w.draft.reply)-1]
	if last.kind != LiveRetry {
		return nil
	}
	return &Retry{Attempt: last.attempt, Until: last.next, Reason: last.text.String()}
}

func (d *draft) append(head id.Entry, p progressParams) *draftItem {
	item, kind := p.Item, p.Kind
	items := &d.tools
	shelved := kind == LiveTool || kind == LiveToolInput
	if kind != LiveCompaction && d.after == head {
		d.reply = slices.DeleteFunc(d.reply, func(existing *draftItem) bool {
			return existing.kind == LiveCompaction
		})
	}
	if !shelved {
		items = &d.reply
		if d.after != head {
			d.after, d.reply = head, nil
		}
	}
	last := len(d.reply) - 1
	retrying := last >= 0 && d.reply[last].kind == LiveRetry
	switch {
	case kind == LiveRetry:
		if retrying {
			d.reply = d.reply[:last]
		}
		d.tools = slices.DeleteFunc(d.tools, func(call *draftItem) bool {
			return call.name != "" && len(call.input) == 0
		})
	case retrying && (!shelved || p.Name != "" && len(p.Input) == 0):
		d.reply = nil
	}
	at := slices.IndexFunc(*items, func(existing *draftItem) bool {
		return existing.id == item && (existing.kind == LiveToolInput) == (kind == LiveToolInput)
	})
	if at < 0 {
		if len(d.reply)+len(d.tools) >= liveItems {
			return nil
		}
		*items = append(*items, &draftItem{id: item, kind: kind, text: &strings.Builder{}, start: time.Now().UTC()})
		at = len(*items) - 1
	}
	shown := (*items)[at]
	before := shown.text.Len()
	shown.text.WriteString(p.Text)
	text := shown.text.String()
	if added := text[max(0, before-len("``")):]; strings.Contains(added, "```") || strings.Contains(added, "~~~") {
		shown.fenced = true
	}
	for shown.size += jsonSize(p.Text); shown.size > liveLimit; {
		r, width := utf8.DecodeRuneInString(text[shown.from:])
		shown.from, shown.size = shown.from+width, shown.size-runeJSONSize(r)
	}
	if kind == LiveTool && shown.from > liveLimit {
		shown.text = &strings.Builder{}
		shown.text.WriteString(text[shown.from:])
		shown.dropped, shown.from = shown.dropped+shown.from, 0
	}
	shown.until = time.Now().UTC()
	if p.Name != "" {
		shown.name, shown.input = p.Name, p.Input
	}
	if kind == LiveRetry {
		shown.attempt, shown.next = p.Attempt, p.Until
	}
	return shown
}

func (d *draft) spans(head id.Entry, parts []Part) []Span {
	if d.after != head {
		return nil
	}
	var spans []Span
	next := map[LiveKind]int{}
	for i, part := range parts {
		kind := LiveText
		switch part.Type {
		case PartText:
		case PartThinking:
			kind = LiveThinking
		default:
			continue
		}
		for next[kind] < len(d.reply) && d.reply[next[kind]].kind != kind {
			next[kind]++
		}
		if next[kind] == len(d.reply) {
			continue
		}
		item := d.reply[next[kind]]
		next[kind]++
		spans = append(spans, Span{Part: i, Start: item.start, End: item.until})
	}
	return spans
}

func (d *draft) textItems(head id.Entry) []string {
	if d.after != head {
		return nil
	}
	var items []string
	for _, item := range d.reply {
		if item.kind == LiveText {
			items = append(items, item.id)
		}
	}
	return items
}

func (d *draft) forget(call string) bool {
	before := len(d.tools)
	d.tools = slices.DeleteFunc(d.tools, func(item *draftItem) bool { return item.id == call })
	return len(d.tools) != before
}

func (d *draft) read() shown {
	read := shown{after: d.after}
	for _, item := range d.reply {
		if item.kind == LiveText {
			read.text = append(read.text, Part{Type: PartText, Text: item.text.String()})
		}
	}
	return read
}

// snapshotLive is what the run shows and hasn't saved, with the text of each
// item cut to its end once they take more than liveLimit together.
func (c *Chats) snapshotLive(run store.Run, head *id.Entry, detail stepDetail) *Live {
	live := &Live{Run: run.ID}
	if run.Compact != nil && *head != run.Compact.ID {
		live.Items = append(live.Items, LiveItem{ID: run.Compact.ID.String(), Kind: LiveCompaction})
	}

	type unsaved struct {
		draftItem
		said   string
		inside []NestedCall
		child  *id.Chat
	}
	var items []unsaved
	c.mu.Lock()
	if work := c.working[run.ID]; work != nil {
		drafts := work.draft.tools
		if work.draft.after == *head {
			drafts = slices.Concat(work.draft.reply, work.draft.tools)
		}
		for _, item := range drafts {
			shown := unsaved{draftItem: *item, said: item.text.String()}
			shown.inside, _, shown.child = work.inside(item.id)
			items = append(items, shown)
		}
	}
	c.mu.Unlock()

	budget := liveLimit
	for _, item := range items {
		shown := LiveItem{ID: item.id, Kind: item.kind, Name: item.name}
		switch {
		case item.kind == LiveToolInput:
			if detail == stepBrief {
				continue
			}
			shown.Text = item.said
		case detail == stepFull || item.kind == LiveText || item.kind == LiveRetry:
			offset, used := item.from, item.size
			if used > budget {
				offset, used = tail(item.said, budget)
			}
			budget -= used
			shown.Offset, shown.Text = item.dropped+offset, item.said[offset:]
		}
		if item.name != "" && item.kind == LiveTool {
			shown.Tool, shown.Label = c.present(item.name, item.input)
			if len(item.input) <= stepLimit {
				shown.Input = item.input
			}
			shown.Child = item.child
			shown.Calls, _ = c.callViews(item.inside, 0, detail)
		}
		live.Items = append(live.Items, shown)
	}
	if len(live.Items) == 0 {
		return nil
	}
	return live
}
