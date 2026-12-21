package chats

import (
	"bytes"
	"context"
	"slices"
	"time"
	"unicode/utf8"

	"github.com/google/jsonschema-go/jsonschema"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/internal/id"
	"github.com/interfaces-lab/nyte/server/store"
)

// LiveKind is what a live item shows.
type LiveKind string

// The kinds of live item: the reply being written, thinking, a tool's output,
// the input of a call the model is writing, a provider error the run waits
// out, and a summary of the chat being written.
const (
	LiveText     LiveKind = "text"
	LiveThinking LiveKind = "thinking"
	LiveTool     LiveKind = "tool"
	// LiveToolInput is the JSON input of a call the model is still writing,
	// for a tool whose manifest has streams_input. Its ID is the call's, it
	// names the tool, and it carries the whole input so far.
	LiveToolInput LiveKind = "tool_input"
	LiveRetry     LiveKind = "retry"
	// LiveCompaction is a run summarizing the chat: until the compaction
	// lands for a run chats.compact started, and for as long as its engine
	// shows it for a run that compacts in the middle of its work.
	LiveCompaction LiveKind = "compaction"
)

// JSONSchema describes a LiveKind as a string that takes one of the kinds.
func (LiveKind) JSONSchema() *jsonschema.Schema {
	return &jsonschema.Schema{Type: "string", Enum: []any{LiveText, LiveThinking, LiveTool, LiveToolInput, LiveRetry, LiveCompaction}}
}

// Live is a going run's unsaved work, as turns.watch and work.watch carry it.
type Live struct {
	Run   id.Run     `json:"run"`
	Items []LiveItem `json:"items"`
}

// LiveItem is one piece of a run's unsaved work. Text is the item's text, or
// its tail when long, and Offset is the byte where Text starts in the whole.
// A tool_input item's Text is always whole.
type LiveItem struct {
	ID     string   `json:"id"`
	Kind   LiveKind `json:"kind"`
	Offset int      `json:"offset,omitzero"`
	Text   string   `json:"text"`
	// A tool's item names the tool when its engine runs it before saving the
	// call, as an external harness does. A tool_input item names the tool
	// the model is calling.
	Name  string         `json:"name,omitzero" jsonschema:"a tool item's tool, when the engine runs it before saving its call; a tool_input item's tool"`
	Label string         `json:"label,omitzero" jsonschema:"with name, a line saying what the tool does, as a step's label"`
	Tool  *ToolView      `json:"tool,omitzero" jsonschema:"with name, how the tool presents itself, as a step's tool"`
	Input api.JSONObject `json:"input,omitzero" jsonschema:"with name, the tool's input when it takes at most 2 KB"`
}

// ToolInput is the input of a call to a tool that streams it, as far as the
// model has written it, which [Chats.ToolInput] hears.
type ToolInput struct {
	Chat id.Chat
	Run  id.Run
	Call string
	Name string
	// Input is the call's JSON input so far, a prefix of the whole.
	Input string
	// Ended is done once the run ends.
	Ended context.Context
}

// ReplyText is the text of a reply as far as the model has written it, or
// whole once its message is saved, which [Chats.ReplyText] hears.
type ReplyText struct {
	Chat id.Chat
	Run  id.Run
	// Item is the live text item the reply streams as, and Text its whole
	// text so far. Once the message is saved, Item is empty, Entry names
	// the message, Text is its text parts joined by a blank line, as its
	// turn's answer shows them, and Items lists the live text items it
	// streamed as.
	Item  string
	Entry id.Entry
	Items []string
	Text  string
	// Ended is done once the run ends.
	Ended context.Context
}

// Retry is the provider error a run is waiting out before it tries again.
type Retry struct {
	Attempt int       `json:"attempt" jsonschema:"the attempt that failed, from 1"`
	Until   time.Time `json:"until" jsonschema:"when the next attempt starts"`
	Reason  string    `json:"reason" jsonschema:"why the attempt failed, as the provider said"`
}

// liveDetail is how much of an item's text a snapshot of live work carries.
type liveDetail uint8

const (
	// liveBrief carries the text of a reply and of a retry notice, and only
	// the kind of thinking and of tools' output, as a watch with brief does.
	// It leaves tool_input items out.
	liveBrief liveDetail = iota
	// liveFull carries the text of every item.
	liveFull
)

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
	id   string
	kind LiveKind
	text []byte
	// jsonLen is text's length written out in JSON, or -1 once text isn't
	// valid UTF-8. dropped counts the bytes cut from the start of a tool's
	// output to keep it within liveLimit.
	jsonLen      int
	dropped      int
	start, until time.Time
	// name and input are a tool's the engine runs before saving its call;
	// attempt and next are a retry notice's.
	name    string
	input   api.JSONObject
	attempt int
	next    time.Time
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
		taken := work.draft.append(work.head, p)
		moved := (was == nil) != (work.retry() == nil) || (work.isChild && !work.doing().same(did))
		var input *ToolInput
		if taken && p.Kind == LiveToolInput && c.ToolInput != nil {
			input = work.draft.toolInput(p.Item)
			input.Chat, input.Run, input.Ended = chat, p.Run, work.ended
		}
		var reply *ReplyText
		if taken && p.Kind == LiveText && c.ReplyText != nil {
			if text, fenced := work.draft.fencedText(p.Item); fenced {
				reply = &ReplyText{Chat: chat, Run: p.Run, Item: p.Item, Text: text, Ended: work.ended}
			}
		}
		c.mu.Unlock()
		if !taken {
			return api.None{}, apiErrf(api.CodeBadRequest, "runs.progress: a run shows at most %d items at once; save one with runs.append or runs.result first", liveItems)
		}
		if input != nil {
			c.ToolInput(*input)
		}
		if reply != nil {
			c.ReplyText(*reply)
		}
		c.store.Wake(chat)
		if moved {
			c.store.WakeList()
		}
		return api.None{}, nil
	}
	c.mu.Unlock()

	if _, _, err := c.requireClaimed(ctx, c.store, p.Run, engine); err != nil {
		return api.None{}, err
	}
	return api.None{}, ended(p.Run, "ending")
}

// retry is the notice the run is waiting out before its next attempt, while
// no entry has followed it. The caller holds c.mu.
func (w *working) retry() *Retry {
	if w.draft.after != w.head || len(w.draft.reply) == 0 {
		return nil
	}
	last := w.draft.reply[len(w.draft.reply)-1]
	if last.kind != LiveRetry {
		return nil
	}
	return &Retry{Attempt: last.attempt, Until: last.next, Reason: string(last.text)}
}

// append adds p's text to the item it names, starting the item when it is new,
// and reports false when the run already shows liveItems items. Progress of
// any other kind ends a compaction's item, and a tool's output keeps only its
// last liveLimit bytes.
func (d *draft) append(head id.Entry, p progressParams) bool {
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
		} else if n := len(d.reply); n > 0 && d.reply[n-1].kind == LiveRetry {
			// Keep the draft available to Stop during backoff. The next
			// attempt replaces the draft as soon as it starts streaming.
			if kind == LiveRetry {
				d.reply = d.reply[:n-1]
			} else {
				d.reply = nil
			}
		}
	}
	at := slices.IndexFunc(*items, func(existing *draftItem) bool {
		return existing.id == item && (existing.kind == LiveToolInput) == (kind == LiveToolInput)
	})
	if at < 0 {
		if len(d.reply)+len(d.tools) >= liveItems {
			return false
		}
		*items = append(*items, &draftItem{id: item, kind: kind, start: time.Now().UTC()})
		at = len(*items) - 1
	}
	shown := (*items)[at]
	shown.text = append(shown.text, p.Text...)
	if shown.jsonLen >= 0 && utf8.ValidString(p.Text) {
		shown.jsonLen += jsonSize(p.Text)
	} else {
		shown.jsonLen = -1
	}
	if kind == LiveTool && len(shown.text) > liveLimit {
		cut := len(shown.text) - liveLimit
		for cut < len(shown.text) && !utf8.RuneStart(shown.text[cut]) {
			cut++
		}
		if cut > 0 {
			if shown.jsonLen >= 0 {
				shown.jsonLen -= jsonSize(string(shown.text[:cut]))
			}
			shown.dropped += cut
			remain := len(shown.text) - cut
			if cap(shown.text) > 2*liveLimit {
				buf := make([]byte, remain, liveLimit)
				copy(buf, shown.text[cut:])
				shown.text = buf
			} else {
				copy(shown.text, shown.text[cut:])
				shown.text = shown.text[:remain]
			}
		}
	}
	shown.until = time.Now().UTC()
	if p.Name != "" {
		shown.name, shown.input = p.Name, p.Input
	}
	if kind == LiveRetry {
		shown.attempt, shown.next = p.Attempt, p.Until
	}
	return true
}

// spans matches the text and thinking parts of the message about to follow
// head to the reply's draft items, in order by kind, and says when each
// streamed.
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

// toolInput is the input of call so far, from its tool_input item. The caller
// holds c.mu.
func (d *draft) toolInput(call string) *ToolInput {
	for _, item := range d.tools {
		if item.id == call && item.kind == LiveToolInput {
			return &ToolInput{Call: call, Name: item.name, Input: string(item.text)}
		}
	}
	return &ToolInput{Call: call}
}

// fencedText is the whole text of the reply's text item so far, when it holds
// the start of a code fence. The caller holds c.mu.
func (d *draft) fencedText(item string) (string, bool) {
	for _, shown := range d.reply {
		if shown.id == item && shown.kind == LiveText {
			if !bytes.Contains(shown.text, []byte("```")) && !bytes.Contains(shown.text, []byte("~~~")) {
				return "", false
			}
			return string(shown.text), true
		}
	}
	return "", false
}

// textItems lists the reply's text items while it follows head. The caller
// holds c.mu.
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

// forget drops the live output and input of call and reports whether there
// was any.
func (d *draft) forget(call string) bool {
	before := len(d.tools)
	d.tools = slices.DeleteFunc(d.tools, func(item *draftItem) bool { return item.id == call })
	return len(d.tools) != before
}

func (d *draft) read() shown {
	read := shown{after: d.after}
	for _, item := range d.reply {
		if item.kind == LiveText {
			read.text = append(read.text, Part{Type: PartText, Text: string(item.text)})
		}
	}
	return read
}

// snapshotLive is the unsaved work of run, the chat's going run. A run
// chats.compact started is summarizing from the moment it is admitted until
// its compaction lands, whatever its engine shows.
func (c *Chats) snapshotLive(run store.Run, head *id.Entry, detail liveDetail) *Live {
	var summarizing []LiveItem
	if run.Compact != nil && *head != run.Compact.ID {
		summarizing = []LiveItem{{ID: run.Compact.ID.String(), Kind: LiveCompaction}}
	}

	c.mu.Lock()
	var items []*draftItem
	if work := c.working[run.ID]; work != nil {
		items = work.draft.tools
		if head != nil && work.draft.after == *head && len(work.draft.reply) > 0 {
			if len(work.draft.tools) == 0 {
				items = work.draft.reply
			} else {
				items = slices.Concat(work.draft.reply, work.draft.tools)
			}
		}
	}
	if len(items)+len(summarizing) == 0 {
		c.mu.Unlock()
		return nil
	}

	live := &Live{Run: run.ID, Items: make([]LiveItem, 0, len(items))}
	var inputs []api.JSONObject
	budget := liveLimit
	for _, item := range items {
		if item.kind == LiveToolInput {
			if detail == liveFull {
				live.Items = append(live.Items, LiveItem{ID: item.id, Kind: item.kind, Text: string(item.text), Name: item.name})
			}
			continue
		}
		shown := LiveItem{ID: item.id, Kind: item.kind}
		if detail == liveFull || item.kind == LiveText || item.kind == LiveRetry {
			var offset, used int
			if item.jsonLen >= 0 && item.jsonLen <= budget {
				used = item.jsonLen
			} else {
				offset, used = tail(item.text, budget)
			}
			budget = max(budget-used, 0)
			shown.Offset, shown.Text = item.dropped+offset, string(item.text[offset:])
		}
		if item.name != "" {
			if inputs == nil {
				inputs = make([]api.JSONObject, len(items))
			}
			shown.Name, inputs[len(live.Items)] = item.name, item.input
			if len(item.input) <= stepLimit {
				shown.Input = item.input
			}
		}
		live.Items = append(live.Items, shown)
	}
	c.mu.Unlock()
	if len(live.Items)+len(summarizing) == 0 {
		return nil
	}

	if inputs != nil {
		for i, item := range live.Items {
			if item.Name != "" && item.Kind == LiveTool {
				live.Items[i].Tool, live.Items[i].Label = c.present(item.Name, inputs[i])
			}
		}
	}
	if len(summarizing) > 0 {
		live.Items = append(summarizing, live.Items...)
	}
	return live
}
