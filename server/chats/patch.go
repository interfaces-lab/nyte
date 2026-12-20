package chats

import (
	"bytes"
	"encoding/json/jsontext"
	"encoding/json/v2"
	"slices"
	"strconv"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/internal/id"
	"github.com/interfaces-lab/nyte/server/store"
)

// objPatch builds an object patch in api.DiffJSON's format, member by member,
// for a watch that knows what moved. The first value it fails to marshal
// fails the patch.
type objPatch struct {
	buf     []byte
	count   int
	removed []string
	err     error
}

func newObjPatch() objPatch {
	b := make([]byte, 0, 256)
	b = append(b, "[1,{"...)
	return objPatch{buf: b}
}

// key writes name as the next member's key.
func (p *objPatch) key(name string) {
	if p.count > 0 {
		p.buf = append(p.buf, ',')
	}
	p.count++
	p.buf, _ = jsontext.AppendQuote(p.buf, name)
	p.buf = append(p.buf, ':')
}

// replace sets name to raw.
func (p *objPatch) replace(name string, raw []byte) {
	p.key(name)
	p.buf = append(p.buf, "[0,"...)
	p.buf = append(p.buf, raw...)
	p.buf = append(p.buf, ']')
}

// remove leaves the member name out of the object. finish lists it.
func (p *objPatch) remove(name string) {
	p.removed = append(p.removed, name)
}

// diff patches name from was to now, each nil when the member is left out,
// and reports whether that adds it.
func (p *objPatch) diff(name string, was, now jsontext.Value) bool {
	switch {
	case bytes.Equal(was, now):
	case now == nil:
		p.remove(name)
	case was == nil:
		p.replace(name, now)
		return true
	default:
		p.key(name)
		p.buf = api.AppendDiff(p.buf, was, now)
	}
	return false
}

// marshal returns v as JSON, and keeps the first error for finish to return.
func (p *objPatch) marshal(v any) jsontext.Value {
	raw, err := json.Marshal(v)
	if err != nil && p.err == nil {
		p.err = err
	}
	return raw
}

// omitted is v marshaled, or nil when zero says it is left out.
func (p *objPatch) omitted(v any, zero bool) jsontext.Value {
	if zero {
		return nil
	}
	return p.marshal(v)
}

// finish ends the patch, with order the object's keys when it adds one that
// doesn't go last, or nil when it changes nothing.
func (p *objPatch) finish(order []string) (jsontext.Value, error) {
	if p.err != nil {
		return nil, p.err
	}
	if p.count == 0 && len(p.removed) == 0 {
		return nil, nil
	}
	p.buf = append(p.buf, '}')
	if len(p.removed) > 0 || len(order) > 0 {
		p.buf = appendNames(append(p.buf, ','), p.removed)
	}
	if len(order) > 0 {
		p.buf = appendNames(append(p.buf, ','), order)
	}
	return append(p.buf, ']'), nil
}

func appendNames(b []byte, names []string) []byte {
	b = append(b, '[')
	for i, name := range names {
		if i > 0 {
			b = append(b, ',')
		}
		b, _ = jsontext.AppendQuote(b, name)
	}
	return append(b, ']')
}

// indexedPatch is the patch of the array element at idx.
type indexedPatch struct {
	idx   int
	patch jsontext.Value
}

// array sets name to the patch that keeps an array's first kept elements,
// patching mods among them, and appends tail.
func (p *objPatch) array(name string, kept int, mods []indexedPatch, tail []jsontext.Value) {
	p.key(name)
	p.buf = appendArray(p.buf, 0, kept, mods, tail)
}

// appendArray appends the patch that keeps kept elements of an array from
// from on, patching mods among them by their place in what is kept, and
// appends tail.
func appendArray(b []byte, from, kept int, mods []indexedPatch, tail []jsontext.Value) []byte {
	if kept == 0 && len(mods) == 0 {
		b = append(b, "[0,["...)
		for i, elem := range tail {
			if i > 0 {
				b = append(b, ',')
			}
			b = append(b, elem...)
		}
		return append(b, "]]"...)
	}
	b = append(b, "[2,"...)
	b = strconv.AppendInt(b, int64(from), 10)
	b = append(b, ',')
	b = strconv.AppendInt(b, int64(kept), 10)
	if len(mods) > 0 || len(tail) > 0 {
		b = append(b, ",{"...)
		for i, mod := range mods {
			if i > 0 {
				b = append(b, ',')
			}
			b = append(b, '"')
			b = strconv.AppendInt(b, int64(mod.idx), 10)
			b = append(b, '"', ':')
			b = append(b, mod.patch...)
		}
		b = append(b, '}')
	}
	if len(tail) > 0 {
		b = append(b, ",["...)
		for i, elem := range tail {
			if i > 0 {
				b = append(b, ',')
			}
			b = append(b, elem...)
		}
		b = append(b, ']')
	}
	return append(b, ']')
}

// stepDelta says how a page of steps moved: it held oldLen steps, changed
// those modified names, dropped its first dropped steps as the page filled,
// and appended the rest.
type stepDelta struct {
	oldLen   int
	modified []int
	dropped  int
}

// steps appends the patch from was to now as delta says they moved, and
// reports whether they did, appending nothing when not.
func (p *objPatch) steps(was, now []Step, delta stepDelta) bool {
	from := min(delta.dropped, delta.oldLen)
	kept := delta.oldLen - from
	var mods []indexedPatch
	for _, at := range delta.modified {
		if at < from {
			continue
		}
		if before, after := p.marshal(&was[at]), p.marshal(&now[at-from]); !bytes.Equal(before, after) {
			mods = append(mods, indexedPatch{at - from, api.DiffJSON(before, after)})
		}
	}
	if len(mods) == 0 && from == 0 && len(now) == delta.oldLen {
		return false
	}
	var tail []jsontext.Value
	for i := kept; i < len(now); i++ {
		tail = append(tail, p.marshal(&now[i]))
	}
	p.buf = appendArray(p.buf, from, kept, mods, tail)
	return true
}

// turn sets turns to the patch from was to now, the latest of n turns, as
// delta says it moved. It diffs the turn without its steps, which it
// patches apart.
func (p *objPatch) turn(n int, was, now *Turn, delta turnsDelta) {
	p.key("turns")
	p.buf = append(p.buf, "[2,0,"...)
	p.buf = strconv.AppendInt(p.buf, int64(n), 10)
	p.buf = append(p.buf, `,{"`...)
	p.buf = strconv.AppendInt(p.buf, int64(n-1), 10)
	p.buf = append(p.buf, `":`...)
	turn := len(p.buf)
	p.buf = append(p.buf, `[1,{"steps":`...)
	var steps bool
	if delta.stepsRebuilt {
		before, after := p.marshal(was.Steps), p.marshal(now.Steps)
		if steps = !bytes.Equal(before, after); steps {
			p.buf = api.AppendDiff(p.buf, before, after)
		}
	} else {
		steps = p.steps(was.Steps, now.Steps, delta.steps)
	}
	if !steps {
		p.buf = p.buf[:turn+len("[1,{")]
	}

	// Leave the steps out of both while marshaling the rest.
	wasSteps, nowSteps := was.Steps, now.Steps
	was.Steps, now.Steps = nil, nil
	before, after := p.marshal(was), p.marshal(now)
	was.Steps, now.Steps = wasSteps, nowSteps
	if !bytes.Equal(before, after) {
		rest := len(p.buf)
		p.buf = api.AppendDiff(p.buf, before, after)
		switch {
		case p.buf[rest+1] == '0':
			p.buf = append(append(p.buf[:turn], "[0,"...), p.marshal(now)...)
			p.buf = append(p.buf, "]}]"...)
			return
		case !steps || p.buf[rest+len("[1,{")] == '}':
			p.buf = append(p.buf[:rest], p.buf[rest+len("[1,{"):]...)
		default:
			p.buf = append(append(p.buf[:rest], ','), p.buf[rest+len("[1,{"):]...)
		}
		p.buf = append(p.buf, "}]"...)
		return
	}
	p.buf = append(p.buf, "}]}]"...)
}

// liveWire is the live a watch sent last: each item as the client holds it,
// and the whole of it marshaled while no item's text was patched since.
type liveWire struct {
	valid bool
	run   id.Run
	items []liveItemWire
	raw   jsontext.Value
}

// liveItemWire is one live item as the watch sent it last.
type liveItemWire struct {
	id    string
	kind  LiveKind
	name  string
	input api.JSONObject
	// offset, text and utf16 are where the text sent starts in the item's
	// whole text, its length in bytes, and its length in UTF-16 code units.
	offset int
	text   int
	utf16  int
}

// reset records live, which raw holds marshaled, as what the client holds
// now. A nil live means the client holds none.
func (w *liveWire) reset(live *Live, raw jsontext.Value) {
	if live == nil {
		*w = liveWire{}
		return
	}
	w.valid, w.run, w.raw = true, live.Run, raw
	w.items = w.items[:0]
	for _, item := range live.Items {
		w.items = append(w.items, liveItemWire{
			id:     item.ID,
			kind:   item.Kind,
			name:   item.Name,
			input:  item.Input,
			offset: item.Offset,
			text:   len(item.Text),
			utf16:  api.UTF16Len([]byte(item.Text)),
		})
	}
}

// patchLive patches live from what w says the client holds to what going's
// draft shows now.
func (c *Chats) patchLive(p *objPatch, w *liveWire, going *store.Run, head *id.Entry, detail liveDetail) error {
	if going != nil && w.valid && w.run == going.ID && (going.Compact == nil || head != nil && *head == going.Compact.ID) &&
		c.patchLiveText(p, w, going.ID, head, detail) {
		return nil
	}
	var live *Live
	if going != nil {
		live = c.snapshotLive(*going, head, detail)
	}
	var raw jsontext.Value
	if live != nil {
		raw = p.marshal(live)
	}
	switch {
	case live == nil:
		if w.valid {
			p.remove("live")
		}
	case w.raw == nil:
		p.replace("live", raw)
	default:
		p.diff("live", w.raw, raw)
	}
	w.reset(live, raw)
	return p.err
}

// patchLiveText patches the text of live's items when nothing else about
// them moved, each item's text growing or its tail sliding on, and reports
// whether it could.
func (c *Chats) patchLiveText(p *objPatch, w *liveWire, run id.Run, head *id.Entry, detail liveDetail) bool {
	c.mu.Lock()
	defer c.mu.Unlock()
	work := c.working[run]
	if work == nil {
		return false
	}
	var reply []*draftItem
	if head != nil && work.draft.after == *head {
		reply = work.draft.reply
	}
	tools := work.draft.tools
	if detail != liveFull && slices.ContainsFunc(tools, func(item *draftItem) bool { return item.kind == LiveToolInput }) {
		tools = slices.DeleteFunc(slices.Clone(tools), func(item *draftItem) bool { return item.kind == LiveToolInput })
	}
	if len(reply)+len(tools) != len(w.items) {
		return false
	}

	mark, count := len(p.buf), p.count
	var nextBuf [8]liveItemWire
	next := append(nextBuf[:0], w.items...)
	p.key("live")
	p.buf = append(p.buf, `[1,{"items":[2,0,`...)
	p.buf = strconv.AppendInt(p.buf, int64(len(next)), 10)
	p.buf = append(p.buf, ",{"...)
	moved := false
	budget := liveLimit
	for i := range next {
		var item *draftItem
		if i < len(reply) {
			item = reply[i]
		} else {
			item = tools[i-len(reply)]
		}
		sent := &next[i]
		var input api.JSONObject
		if item.name != "" && len(item.input) <= stepLimit {
			input = item.input
		}
		if item.id != sent.id || item.kind != sent.kind || item.name != sent.name || !bytes.Equal(input, sent.input) || item.jsonLen < 0 {
			p.buf, p.count = p.buf[:mark], count
			return false
		}
		if detail != liveFull && item.kind != LiveText && item.kind != LiveRetry {
			continue
		}
		offset, used := 0, item.jsonLen
		if item.kind == LiveToolInput {
			used = 0
		} else if item.jsonLen > budget {
			offset, used = tail(item.text, budget)
		}
		budget = max(budget-used, 0)
		at := item.dropped + offset
		start := sent.offset - item.dropped
		end := start + sent.text
		if at == sent.offset && end == len(item.text) {
			continue
		}
		// The text sent has to be still there, and an offset a named item
		// gains would go where the patch can't put it.
		if start < 0 || end > len(item.text) || offset < start || offset > end || at > sent.offset && sent.offset == 0 && sent.name != "" {
			p.buf, p.count = p.buf[:mark], count
			return false
		}
		drop := api.UTF16Len(item.text[start:offset])
		kept := sent.utf16 - drop
		suffix := item.text[end:]

		if moved {
			p.buf = append(p.buf, ',')
		}
		moved = true
		p.buf = append(p.buf, '"')
		p.buf = strconv.AppendInt(p.buf, int64(i), 10)
		p.buf = append(p.buf, `":[1,{`...)
		if at != sent.offset {
			p.buf = append(p.buf, `"offset":[0,`...)
			p.buf = strconv.AppendInt(p.buf, int64(at), 10)
			p.buf = append(p.buf, "],"...)
		}
		if kept == 0 {
			p.buf = append(p.buf, `"text":[0,`...)
		} else {
			p.buf = append(p.buf, `"text":[3,`...)
			p.buf = strconv.AppendInt(p.buf, int64(drop), 10)
			p.buf = append(p.buf, ',')
			p.buf = strconv.AppendInt(p.buf, int64(kept), 10)
			p.buf = append(p.buf, ',')
		}
		p.buf, _ = jsontext.AppendQuote(p.buf, suffix)
		p.buf = append(p.buf, "]}"...)
		if sent.offset == 0 && at > 0 {
			p.buf = append(p.buf, `,[],["id","kind","offset","text"]`...)
		}
		p.buf = append(p.buf, ']')
		sent.offset, sent.text, sent.utf16 = at, len(item.text)-offset, kept+api.UTF16Len(suffix)
	}
	if !moved {
		p.buf, p.count = p.buf[:mark], count
		return true
	}
	p.buf = append(p.buf, "}]}]"...)
	copy(w.items, next)
	w.raw = nil
	return true
}

func addUniqueInt(dst []int, v int) []int {
	if slices.Contains(dst, v) {
		return dst
	}
	return append(dst, v)
}
