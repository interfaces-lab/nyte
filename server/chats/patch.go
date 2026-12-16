package chats

import (
	"bytes"
	"encoding/binary"
	"encoding/json/jsontext"
	"encoding/json/v2"
	"slices"
	"strconv"
	"time"
	"unicode/utf8"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/id"
	"github.com/interfaces-lab/nyte/server/store"
)

type objPatch struct {
	buf     []byte
	count   int
	removed []string
}

func newObjPatch() objPatch {
	b := make([]byte, 0, 256)
	b = append(b, "[1,{"...)
	return objPatch{buf: b}
}

func (p *objPatch) key(name string) {
	if p.count > 0 {
		p.buf = append(p.buf, ',')
	}
	p.count++
	p.buf, _ = jsontext.AppendQuote(p.buf, name)
	p.buf = append(p.buf, ':')
}

func (p *objPatch) set(name string, subpatch []byte) {
	p.key(name)
	p.buf = append(p.buf, subpatch...)
}

func (p *objPatch) replace(name string, val []byte) {
	p.key(name)
	p.buf = append(p.buf, "[0,"...)
	p.buf = append(p.buf, val...)
	p.buf = append(p.buf, ']')
}

func (p *objPatch) replaceString(name, val string) {
	p.key(name)
	p.buf = append(p.buf, "[0,"...)
	p.buf, _ = jsontext.AppendQuote(p.buf, val)
	p.buf = append(p.buf, ']')
}

func (p *objPatch) replaceSeq(name string, seq store.Sequence) {
	p.key(name)
	p.buf = append(p.buf, `[0,"`...)
	p.buf = strconv.AppendInt(p.buf, int64(seq), 10)
	p.buf = append(p.buf, `"]`...)
}

func (p *objPatch) replaceInt(name string, v int64) {
	p.key(name)
	p.buf = append(p.buf, "[0,"...)
	p.buf = strconv.AppendInt(p.buf, v, 10)
	p.buf = append(p.buf, ']')
}

func (p *objPatch) replaceTime(name string, at time.Time) {
	p.key(name)
	p.buf = append(p.buf, `[0,"`...)
	p.buf = at.UTC().AppendFormat(p.buf, time.RFC3339Nano)
	p.buf = append(p.buf, `"]`...)
}

func (p *objPatch) remove(name string) {
	p.removed = append(p.removed, name)
}

func (p *objPatch) finish(order []string) jsontext.Value {
	if p.count == 0 && len(p.removed) == 0 && len(order) == 0 {
		return nil
	}
	p.buf = append(p.buf, '}')
	if len(p.removed) > 0 || len(order) > 0 {
		p.buf = append(p.buf, ",["...)
		for i, name := range p.removed {
			if i > 0 {
				p.buf = append(p.buf, ',')
			}
			p.buf, _ = jsontext.AppendQuote(p.buf, name)
		}
		p.buf = append(p.buf, ']')
	}
	if len(order) > 0 {
		p.buf = append(p.buf, ",["...)
		for i, name := range order {
			if i > 0 {
				p.buf = append(p.buf, ',')
			}
			p.buf, _ = jsontext.AppendQuote(p.buf, name)
		}
		p.buf = append(p.buf, ']')
	}
	p.buf = append(p.buf, ']')
	return jsontext.Value(p.buf)
}

type indexedPatch struct {
	idx   int
	patch jsontext.Value
}

func arrayPatch(oldLen int, mods []indexedPatch, tail []jsontext.Value) jsontext.Value {
	if oldLen == 0 && len(mods) == 0 {
		out := make([]byte, 0, 64)
		out = append(out, "[0,["...)
		for i, elem := range tail {
			if i > 0 {
				out = append(out, ',')
			}
			out = append(out, elem...)
		}
		out = append(out, "]]"...)
		return jsontext.Value(out)
	}
	out := make([]byte, 0, 128)
	out = append(out, "[2,0,"...)
	out = strconv.AppendInt(out, int64(oldLen), 10)
	if len(mods) > 0 {
		out = append(out, ",{"...)
		for i, mod := range mods {
			if i > 0 {
				out = append(out, ',')
			}
			out = append(out, '"')
			out = strconv.AppendInt(out, int64(mod.idx), 10)
			out = append(out, '"', ':')
			out = append(out, mod.patch...)
		}
		out = append(out, '}')
	}
	if len(tail) > 0 {
		if len(mods) == 0 {
			out = append(out, ",{}"...)
		}
		out = append(out, ",["...)
		for i, elem := range tail {
			if i > 0 {
				out = append(out, ',')
			}
			out = append(out, elem...)
		}
		out = append(out, ']')
	}
	out = append(out, ']')
	return jsontext.Value(out)
}

type liveItemWire struct {
	id       string
	kind     LiveKind
	offset   int
	textLen  int
	utf16Len int
	jsonUsed int
	budget   int
	name     string
	input    api.JSONObject
}

type liveWire struct {
	valid bool
	run   id.Run
	items []liveItemWire
	raw   jsontext.Value
}

func (w *liveWire) reset(live *Live, raw jsontext.Value) {
	if live == nil {
		*w = liveWire{}
		return
	}
	w.valid = true
	w.run = live.Run
	w.raw = raw
	if cap(w.items) >= len(live.Items) {
		w.items = w.items[:len(live.Items)]
	} else {
		w.items = make([]liveItemWire, len(live.Items))
	}
	budget := liveLimit
	for i := range live.Items {
		item := &live.Items[i]
		used := 0
		u16 := 0
		if item.Text != "" {
			used = jsonSize(item.Text)
			u16 = utf16Len([]byte(item.Text))
		}
		w.items[i] = liveItemWire{
			id:       item.ID,
			kind:     item.Kind,
			offset:   item.Offset,
			textLen:  len(item.Text),
			utf16Len: u16,
			jsonUsed: used,
			budget:   budget,
			name:     item.Name,
			input:    item.Input,
		}
		budget = max(budget-used, 0)
	}
}

func (c *Chats) patchLiveDirect(p *objPatch, w *liveWire, going *store.Run, head *id.Entry, detail liveDetail) error {
	if going == nil {
		if w.valid {
			p.remove("live")
			*w = liveWire{}
		}
		return nil
	}
	summarizing := going.Compact != nil && (head == nil || *head != going.Compact.ID)
	if !summarizing {
		type itemDelta struct {
			idx         int
			offset      int
			offsetChg   bool
			offsetAdded bool
			dropUTF16   int
			keptUTF16   int
			suffixStart int
			suffixEnd   int
			newTextLen  int
			newUTF16    int
			newUsed     int
			newBudget   int
		}

		c.mu.Lock()
		var reply, tools []*draftItem
		if work := c.working[going.ID]; work != nil {
			tools = work.draft.tools
			if head != nil && work.draft.after == *head {
				reply = work.draft.reply
			}
		}
		total := len(reply) + len(tools)
		if total == 0 {
			c.mu.Unlock()
			if w.valid {
				p.remove("live")
				*w = liveWire{}
			}
			return nil
		}

		if w.valid && w.run == going.ID && total == len(w.items) {
			var deltasBuf [4]itemDelta
			deltas := deltasBuf[:0]
			var suffixBuf [512]byte
			suffixes := suffixBuf[:0]
			budget := liveLimit
			canDirect := true

			for i := range total {
				var item *draftItem
				if i < len(reply) {
					item = reply[i]
				} else {
					item = tools[i-len(reply)]
				}
				prev := &w.items[i]
				var curInput api.JSONObject
				if item.name != "" && len(item.input) <= stepLimit {
					curInput = item.input
				}
				if item.id != prev.id || item.kind != prev.kind || item.name != prev.name || !bytes.Equal(curInput, prev.input) {
					canDirect = false
					break
				}
				if detail != liveFull && item.kind != LiveText && item.kind != LiveRetry {
					if prev.offset != 0 || prev.textLen != 0 {
						canDirect = false
						break
					}
					continue
				}

				itemBudget := budget
				var relOffset, used int
				if item.jsonLen >= 0 && item.jsonLen <= itemBudget {
					relOffset, used = 0, item.jsonLen
				} else if item.jsonLen >= 0 && prev.offset >= item.dropped && prev.offset-item.dropped+prev.textLen <= len(item.text) &&
					itemBudget <= prev.budget && len(item.text)-(prev.offset-item.dropped+prev.textLen) < liveLimit/2 {
					prevStart := prev.offset - item.dropped
					prevEnd := prevStart + prev.textLen
					added := item.text[prevEnd:]
					if !utf8.Valid(added) {
						canDirect = false
						break
					}
					relOffset = prevStart
					used = prev.jsonUsed + jsonSizeBytes(added)
					for used > itemBudget && relOffset < len(item.text) {
						b := item.text[relOffset]
						if b >= 0x20 && b < 0x7f && b != '"' && b != '\\' {
							used--
							relOffset++
							continue
						}
						r, size := utf8.DecodeRune(item.text[relOffset:])
						used -= runeJSONSize(r)
						relOffset += size
					}
				} else {
					relOffset, used = tail(item.text, itemBudget)
				}
				budget = max(budget-used, 0)

				curOffset := item.dropped + relOffset
				curTextLen := len(item.text) - relOffset
				if curOffset == prev.offset && curTextLen == prev.textLen {
					continue
				}
				if prev.offset < item.dropped {
					canDirect = false
					break
				}
				prevStart := prev.offset - item.dropped
				prevEnd := prevStart + prev.textLen
				if prevEnd > len(item.text) || curOffset < prev.offset || relOffset > prevEnd {
					canDirect = false
					break
				}
				if curOffset > prev.offset && prev.offset == 0 && prev.name != "" {
					canDirect = false
					break
				}
				dropped := item.text[prevStart:relOffset]
				suffix := item.text[prevEnd:]
				if !utf8.Valid(dropped) || !utf8.Valid(suffix) {
					canDirect = false
					break
				}
				dropU16 := 0
				if len(dropped) > 0 {
					dropU16 = utf16Len(dropped)
				}
				keptU16 := prev.utf16Len - dropU16
				if keptU16 < 0 {
					canDirect = false
					break
				}
				suffixStart := len(suffixes)
				suffixes = append(suffixes, suffix...)
				deltas = append(deltas, itemDelta{
					idx:         i,
					offset:      curOffset,
					offsetChg:   curOffset != prev.offset,
					offsetAdded: prev.offset == 0 && curOffset > 0,
					dropUTF16:   dropU16,
					keptUTF16:   keptU16,
					suffixStart: suffixStart,
					suffixEnd:   len(suffixes),
					newTextLen:  curTextLen,
					newUTF16:    keptU16 + utf16Len(suffix),
					newUsed:     used,
					newBudget:   itemBudget,
				})
			}
			c.mu.Unlock()

			if canDirect {
				if len(deltas) == 0 {
					return nil
				}
				w.raw = nil
				p.key("live")
				p.buf = append(p.buf, `[1,{"items":[2,0,`...)
				p.buf = strconv.AppendInt(p.buf, int64(total), 10)
				p.buf = append(p.buf, ",{"...)
				for di, d := range deltas {
					prev := &w.items[d.idx]
					prev.offset = d.offset
					prev.textLen = d.newTextLen
					prev.utf16Len = d.newUTF16
					prev.jsonUsed = d.newUsed
					prev.budget = d.newBudget

					if di > 0 {
						p.buf = append(p.buf, ',')
					}
					p.buf = append(p.buf, '"')
					p.buf = strconv.AppendInt(p.buf, int64(d.idx), 10)
					p.buf = append(p.buf, `":[1,{`...)
					if d.offsetChg {
						p.buf = append(p.buf, `"offset":[0,`...)
						p.buf = strconv.AppendInt(p.buf, int64(d.offset), 10)
						p.buf = append(p.buf, "],"...)
					}
					suffix := suffixes[d.suffixStart:d.suffixEnd]
					if d.keptUTF16 == 0 {
						p.buf = append(p.buf, `"text":[0,`...)
						p.buf, _ = jsontext.AppendQuote(p.buf, suffix)
						p.buf = append(p.buf, ']')
					} else {
						p.buf = append(p.buf, `"text":[3,`...)
						p.buf = strconv.AppendInt(p.buf, int64(d.dropUTF16), 10)
						p.buf = append(p.buf, ',')
						p.buf = strconv.AppendInt(p.buf, int64(d.keptUTF16), 10)
						p.buf = append(p.buf, ',')
						p.buf, _ = jsontext.AppendQuote(p.buf, suffix)
						p.buf = append(p.buf, ']')
					}
					if d.offsetAdded {
						p.buf = append(p.buf, `},[],["id","kind","offset","text"]]`...)
					} else {
						p.buf = append(p.buf, "}]"...)
					}
				}
				p.buf = append(p.buf, "}]}]"...)
				return nil
			}
		} else {
			c.mu.Unlock()
		}
	}

	nextLive := c.snapshotLive(*going, head, detail)
	if nextLive == nil {
		if w.valid {
			p.remove("live")
			*w = liveWire{}
		}
		return nil
	}
	nextRaw, err := json.Marshal(nextLive)
	if err != nil {
		return err
	}
	if !w.valid || w.raw == nil {
		p.replace("live", nextRaw)
	} else if !bytes.Equal(w.raw, nextRaw) {
		p.set("live", api.DiffJSON(w.raw, nextRaw))
	}
	w.reset(nextLive, nextRaw)
	return nil
}

func utf16Len(text []byte) int {
	i := 0
	for i+8 <= len(text) {
		if binary.LittleEndian.Uint64(text[i:])&0x8080808080808080 != 0 {
			break
		}
		i += 8
	}
	for i < len(text) && text[i] < utf8.RuneSelf {
		i++
	}
	if i == len(text) {
		return len(text)
	}
	n := i
	for i < len(text) {
		if text[i] < utf8.RuneSelf {
			i++
			n++
			continue
		}
		r, size := utf8.DecodeRune(text[i:])
		i += size
		n++
		if r >= 0x10000 {
			n++
		}
	}
	return n
}

func jsonSizeBytes(text []byte) int {
	size := 0
	for i := 0; i < len(text); {
		b := text[i]
		if b >= 0x20 && b < 0x7f && b != '"' && b != '\\' {
			size++
			i++
			continue
		}
		r, w := utf8.DecodeRune(text[i:])
		size += runeJSONSize(r)
		i += w
	}
	return size
}

func jsonSizeValid(text string) (int, bool) {
	size := 0
	for i := 0; i < len(text); {
		b := text[i]
		if b >= 0x20 && b < 0x7f && b != '"' && b != '\\' {
			size++
			i++
			continue
		}
		if b < utf8.RuneSelf {
			size += runeJSONSize(rune(b))
			i++
			continue
		}
		r, w := utf8.DecodeRuneInString(text[i:])
		if r == utf8.RuneError && w == 1 {
			return 0, false
		}
		size += runeJSONSize(r)
		i += w
	}
	return size, true
}

type stepDelta struct {
	oldLen   int
	modified []int
}

func (p *objPatch) setSteps(name string, oldSteps, newSteps []Step, delta stepDelta) error {
	appended := newSteps[delta.oldLen:]
	if len(delta.modified) == 0 && len(appended) == 0 {
		return nil
	}
	if len(delta.modified) == 0 && delta.oldLen > 0 {
		p.key(name)
		p.buf = append(p.buf, "[2,0,"...)
		p.buf = strconv.AppendInt(p.buf, int64(delta.oldLen), 10)
		p.buf = append(p.buf, ",{},["...)
		for i := range appended {
			raw, err := json.Marshal(&appended[i])
			if err != nil {
				return err
			}
			if i > 0 {
				p.buf = append(p.buf, ',')
			}
			p.buf = append(p.buf, raw...)
		}
		p.buf = append(p.buf, "]]"...)
		return nil
	}
	var mods []indexedPatch
	for _, idx := range delta.modified {
		oldRaw, err := json.Marshal(&oldSteps[idx])
		if err != nil {
			return err
		}
		newRaw, err := json.Marshal(&newSteps[idx])
		if err != nil {
			return err
		}
		if !bytes.Equal(oldRaw, newRaw) {
			mods = append(mods, indexedPatch{idx: idx, patch: api.DiffJSON(oldRaw, newRaw)})
		}
	}
	var tailBuf [4]jsontext.Value
	var tail []jsontext.Value
	if len(appended) > 0 {
		if len(appended) <= len(tailBuf) {
			tail = tailBuf[:len(appended)]
		} else {
			tail = make([]jsontext.Value, len(appended))
		}
		for i := range appended {
			raw, err := json.Marshal(&appended[i])
			if err != nil {
				return err
			}
			tail[i] = raw
		}
	}
	if len(mods) == 0 && len(tail) == 0 {
		return nil
	}
	p.set(name, arrayPatch(delta.oldLen, mods, tail))
	return nil
}

func addUniqueInt(dst []int, v int) []int {
	if slices.Contains(dst, v) {
		return dst
	}
	return append(dst, v)
}
