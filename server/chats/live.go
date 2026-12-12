package chats

import (
	"context"
	"slices"
	"time"

	"github.com/google/jsonschema-go/jsonschema"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/id"
	"github.com/interfaces-lab/nyte/server/store"
)

type LiveKind string

const (
	LiveText     LiveKind = "text"
	LiveThinking LiveKind = "thinking"
	LiveTool     LiveKind = "tool"
	LiveRetry    LiveKind = "retry"
)

func (LiveKind) JSONSchema() *jsonschema.Schema {
	return &jsonschema.Schema{Type: "string", Enum: []any{LiveText, LiveThinking, LiveTool, LiveRetry}}
}

type Live struct {
	Run   id.Run     `json:"run"`
	Items []LiveItem `json:"items"`
}

type LiveItem struct {
	ID     string   `json:"id"`
	Kind   LiveKind `json:"kind"`
	Offset int      `json:"offset,omitzero"`
	Text   string   `json:"text"`
}

type liveDetail uint8

const (
	liveBrief liveDetail = iota
	liveFull
)

type progressParams struct {
	api.Object
	Run  id.Run   `json:"run"`
	Item string   `json:"item"`
	Kind LiveKind `json:"kind"`
	Text string   `json:"text"`
}

type draft struct {
	after id.Entry
	reply []*draftItem
	tools []*draftItem
}

type draftItem struct {
	id           string
	kind         LiveKind
	text         []byte
	start, until time.Time
}

type shown struct {
	after id.Entry
	text  []Part
}

func (c *Chats) progress(ctx context.Context, engine api.Engine, p progressParams) (api.None, error) {
	if p.Item == "" || p.Text == "" {
		return api.None{}, apiErr(api.CodeBadRequest, "runs.progress: item and text can't be empty")
	}
	if jsonSize(p.Item) > nameLimit {
		return api.None{}, apiErrf(api.CodeBadRequest, "runs.progress: item takes at most %d bytes written out", nameLimit)
	}

	c.mu.Lock()
	if work := c.working[p.Run]; work != nil && !work.ending && work.connection == engine.Connection {
		chat := work.chat
		taken := work.draft.append(work.head, p.Item, p.Kind, p.Text)
		c.mu.Unlock()
		if !taken {
			return api.None{}, apiErrf(api.CodeBadRequest, "runs.progress: a run shows at most %d items at once; save one with runs.append or runs.result first", liveItems)
		}
		c.store.Wake(chat)
		return api.None{}, nil
	}
	c.mu.Unlock()

	if _, _, err := c.requireClaimed(ctx, c.store, p.Run, engine); err != nil {
		return api.None{}, err
	}
	return api.None{}, ended(p.Run, "ending")
}

func (c *Chats) extendDraft(run store.Run, item string, kind LiveKind, text string) {
	c.mu.Lock()
	work := c.working[run.ID]
	if work == nil {
		c.mu.Unlock()
		return
	}
	_ = work.draft.append(work.head, item, kind, text)
	c.mu.Unlock()
	c.store.Wake(run.Chat)
}

func (d *draft) append(head id.Entry, item string, kind LiveKind, text string) bool {
	items := &d.tools
	if kind != LiveTool {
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
	at := slices.IndexFunc(*items, func(existing *draftItem) bool { return existing.id == item })
	if at < 0 {
		if len(d.reply)+len(d.tools) >= liveItems {
			return false
		}
		*items = append(*items, &draftItem{id: item, kind: kind, start: time.Now().UTC()})
		at = len(*items) - 1
	}
	(*items)[at].text = append((*items)[at].text, text...)
	(*items)[at].until = time.Now().UTC()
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

func (d *draft) forget(call string) {
	d.tools = slices.DeleteFunc(d.tools, func(item *draftItem) bool { return item.id == call })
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

func (c *Chats) snapshotLive(run id.Run, head *id.Entry, detail liveDetail) *Live {
	c.mu.Lock()
	defer c.mu.Unlock()

	work := c.working[run]
	if work == nil {
		return nil
	}
	var items []*draftItem
	if head != nil && work.draft.after == *head && len(work.draft.reply) > 0 {
		items = slices.Concat(work.draft.reply, work.draft.tools)
	} else {
		items = work.draft.tools
	}
	if len(items) == 0 {
		return nil
	}

	live := &Live{Run: run, Items: make([]LiveItem, len(items))}
	budget := liveLimit
	for i, item := range items {
		if detail == liveBrief && item.kind != LiveText && item.kind != LiveRetry {
			live.Items[i] = LiveItem{ID: item.id, Kind: item.kind}
			continue
		}
		offset, used := tail(item.text, budget)
		budget = max(budget-used, 0)
		live.Items[i] = LiveItem{ID: item.id, Kind: item.kind, Offset: offset, Text: string(item.text[offset:])}
	}
	return live
}
