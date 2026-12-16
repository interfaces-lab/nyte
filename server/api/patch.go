package api

import (
	"bytes"
	"encoding/binary"
	"encoding/json/jsontext"
	"slices"
	"strconv"
	"unicode/utf8"
)

const (
	// patchDepth is how deep a patch descends before it replaces a value whole.
	patchDepth = 32
	// patchString is the shortest string, quotes included, a patch slices
	// rather than replaces.
	patchString = 64
	// alignWithin is how many elements of the base an array patch searches for
	// the next array's first element.
	alignWithin = 4096
	// probeSize and probeTries bound the search for where a string's new text
	// starts in the old.
	probeSize  = 32
	probeTries = 8
)

// DiffJSON returns a patch that turns base into next, in the TagPatch format:
//
//	[0, V]           V.
//	[1, M, R?, O?]   object diff: M maps changed/added keys, R lists removed
//	                 keys, O lists the full key order when order changed.
//	[2, F, K, M?, T?] array diff: base[F:F+K] with element patches M and tail T.
//	[3, F, K, S]     string diff: base[F:F+K] + S in UTF-16 code units.
//
// Both inputs are JSON the server marshaled. It descends only into members,
// elements, and strings whose bytes differ.
func DiffJSON(base, next jsontext.Value) jsontext.Value {
	return AppendDiff(make([]byte, 0, 256), base, next)
}

// AppendDiff appends the patch DiffJSON returns to dst.
func AppendDiff(dst []byte, base, next jsontext.Value) []byte {
	d := differ{out: dst}
	d.diff(base, next, 0)
	return d.out
}

type differ struct{ out []byte }

type member struct {
	key   []byte // the key as written, quotes included
	name  []byte // the key unquoted
	value []byte
}

// diff appends the patch that turns base into next: a structural one when it
// is shorter than replacing next whole.
func (d *differ) diff(base, next []byte, depth int) {
	start := len(d.out)
	var ok bool
	if depth < patchDepth {
		switch {
		case base[0] == '{' && next[0] == '{':
			ok = d.object(base, next, depth)
		case base[0] == '[' && next[0] == '[':
			ok = d.array(base, next, depth)
		case base[0] == '"' && next[0] == '"' && len(next) >= patchString:
			ok = d.text(base, next)
		}
	}
	if ok && len(d.out)-start < len(next)+len("[0,]") {
		return
	}
	d.out = append(append(append(d.out[:start], "[0,"...), next...), ']')
}

func (d *differ) object(base, next []byte, depth int) bool {
	var wasBuf, nowBuf [16]member
	was, ok := splitObject(base, wasBuf[:0])
	if !ok {
		return false
	}
	now, ok := splitObject(next, nowBuf[:0])
	if !ok {
		return false
	}
	var keptBuf [16]bool
	kept := slices.Grow(keptBuf[:0], len(was))[:len(was)]
	ordered, added, last := true, false, -1
	d.out = append(d.out, "[1,{"...)
	first := true
	for j, m := range now {
		i := named(was, m.name)
		switch {
		case i >= 0 && kept[i]:
			return false
		case i >= 0:
			kept[i] = true
			ordered = ordered && !added && i > last
			last = i
			if bytes.Equal(was[i].value, m.value) {
				continue
			}
		case named(now[:j], m.name) >= 0:
			return false
		default:
			added = true
		}
		if !first {
			d.out = append(d.out, ',')
		}
		first = false
		d.out = append(append(d.out, m.key...), ':')
		if i >= 0 {
			d.diff(was[i].value, m.value, depth+1)
		} else {
			d.out = append(append(append(d.out, "[0,"...), m.value...), ']')
		}
	}
	d.out = append(d.out, '}')
	removed := false
	for i, k := range kept {
		if k {
			continue
		}
		// A base that names a member twice is one this patch can't remove from.
		if named(was[:i], was[i].name) >= 0 || named(was[i+1:], was[i].name) >= 0 {
			return false
		}
		removed = true
	}
	if removed || !ordered {
		d.out = append(d.out, ",["...)
		first = true
		for i, k := range kept {
			if k {
				continue
			}
			if !first {
				d.out = append(d.out, ',')
			}
			first = false
			d.out = append(d.out, was[i].key...)
		}
		d.out = append(d.out, ']')
	}
	if !ordered {
		d.out = append(d.out, ",["...)
		for i, m := range now {
			if i > 0 {
				d.out = append(d.out, ',')
			}
			d.out = append(d.out, m.key...)
		}
		d.out = append(d.out, ']')
	}
	d.out = append(d.out, ']')
	return true
}

func (d *differ) array(base, next []byte, depth int) bool {
	var wasBuf, nowBuf [16][]byte
	was, ok := splitArray(base, wasBuf[:0])
	if !ok {
		return false
	}
	now, ok := splitArray(next, nowBuf[:0])
	if !ok {
		return false
	}
	from := 0
	n := 0
	var diffBuf [8]int
	diffs := diffBuf[:0]
	if len(now) > 0 && len(was) > 0 {
		if bytes.Equal(was[0], now[0]) {
			n = 1
		} else {
			key := identity(now[0])
			matched := false
			for j := range min(len(was), alignWithin) {
				if key != nil && bytes.Equal(identity(was[j]), key) || key == nil && bytes.Equal(was[j], now[0]) {
					from = j
					matched = true
					break
				}
			}
			switch {
			case matched:
				if key != nil && !bytes.Equal(was[from], now[0]) {
					diffs = append(diffs, 0)
				}
				n = 1
			case key == nil && identity(was[0]) == nil:
				diffs = append(diffs, 0)
				n = 1
			}
		}
	}
	if n > 0 {
		for n < len(now) && from+n < len(was) {
			if bytes.Equal(was[from+n], now[n]) {
				n++
				continue
			}
			if !bytes.Equal(identity(was[from+n]), identity(now[n])) {
				break
			}
			diffs = append(diffs, n)
			n++
		}
	}
	d.out = strconv.AppendInt(append(d.out, "[2,"...), int64(from), 10)
	d.out = strconv.AppendInt(append(d.out, ','), int64(n), 10)
	if len(diffs) > 0 {
		d.out = append(d.out, ",{"...)
		for k, i := range diffs {
			if k > 0 {
				d.out = append(d.out, ',')
			}
			d.out = append(strconv.AppendInt(append(d.out, '"'), int64(i), 10), '"', ':')
			d.diff(was[from+i], now[i], depth+1)
		}
		d.out = append(d.out, '}')
	}
	if n < len(now) {
		if len(diffs) == 0 {
			d.out = append(d.out, ",{}"...)
		}
		d.out = append(d.out, ",["...)
		for i, element := range now[n:] {
			if i > 0 {
				d.out = append(d.out, ',')
			}
			d.out = append(d.out, element...)
		}
		d.out = append(d.out, ']')
	}
	d.out = append(d.out, ']')
	return true
}

// text slices the longest run of base that next starts with, and appends the
// rest of next: text that grew, or a tail that slid.
func (d *differ) text(base, next []byte) bool {
	was, ok := unquote(base)
	if !ok {
		return false
	}
	now, ok := unquote(next)
	if !ok {
		return false
	}
	from, n := 0, commonPrefix(was, now)
	if n < len(was) && n < len(now) {
		probe := now[:min(len(now), probeSize)]
		for at, tries := 1, 0; len(was)-at > n && tries < probeTries; tries++ {
			found := bytes.Index(was[at:], probe)
			if found < 0 {
				break
			}
			at += found
			if len(was)-at <= n {
				break
			}
			if k := commonPrefix(was[at:], now); k > n {
				from, n = at, k
			}
			at++
		}
	}
	for n > 0 && n < len(now) && !utf8.RuneStart(now[n]) {
		n--
	}
	if n == 0 {
		return false
	}
	d.out = strconv.AppendInt(append(d.out, "[3,"...), int64(UTF16Len(was[:from])), 10)
	d.out = strconv.AppendInt(append(d.out, ','), int64(UTF16Len(now[:n])), 10)
	d.out = append(d.out, ',')
	quoted, err := jsontext.AppendQuote(d.out, now[n:])
	if err != nil {
		return false
	}
	d.out = quoted
	d.out = append(d.out, ']')
	return true
}

// identity is what an array patch aligns an element by: an object's id or key
// string member as written, or nil.
func identity(element []byte) []byte {
	if len(element) == 0 || element[0] != '{' {
		return nil
	}
	for i := skipSpace(element, 1); i < len(element) && element[i] == '"'; {
		end, ok := skipValue(element, i)
		if !ok {
			return nil
		}
		name := element[i:end]
		i = skipSpace(element, end)
		if i >= len(element) || element[i] != ':' {
			return nil
		}
		i = skipSpace(element, i+1)
		valueEnd, ok := skipValue(element, i)
		if !ok {
			return nil
		}
		if element[i] == '"' && (string(name) == `"id"` || string(name) == `"key"`) {
			return element[i:valueEnd]
		}
		i = skipSpace(element, valueEnd)
		if i >= len(element) || element[i] != ',' {
			break
		}
		i = skipSpace(element, i+1)
	}
	return nil
}

// named is the index of the member of members named name, or -1.
func named(members []member, name []byte) int {
	return slices.IndexFunc(members, func(m member) bool { return bytes.Equal(m.name, name) })
}

// splitObject appends raw's members to members.
func splitObject(raw []byte, members []member) ([]member, bool) {
	i := skipSpace(raw, 1)
	if i < len(raw) && raw[i] == '}' {
		return members, skipSpace(raw, i+1) == len(raw)
	}
	for i < len(raw) {
		end, ok := skipValue(raw, i)
		if !ok || raw[i] != '"' {
			return nil, false
		}
		key := raw[i:end]
		name, ok := unquote(key)
		if !ok {
			return nil, false
		}
		i = skipSpace(raw, end)
		if i >= len(raw) || raw[i] != ':' {
			return nil, false
		}
		i = skipSpace(raw, i+1)
		if end, ok = skipValue(raw, i); !ok {
			return nil, false
		}
		members = append(members, member{key: key, name: name, value: raw[i:end]})
		if i = skipSpace(raw, end); i >= len(raw) {
			return nil, false
		}
		switch raw[i] {
		case ',':
			i = skipSpace(raw, i+1)
		case '}':
			return members, skipSpace(raw, i+1) == len(raw)
		default:
			return nil, false
		}
	}
	return nil, false
}

// splitArray appends raw's elements to elements.
func splitArray(raw []byte, elements [][]byte) ([][]byte, bool) {
	i := skipSpace(raw, 1)
	if i < len(raw) && raw[i] == ']' {
		return elements, skipSpace(raw, i+1) == len(raw)
	}
	for i < len(raw) {
		end, ok := skipValue(raw, i)
		if !ok {
			return nil, false
		}
		elements = append(elements, raw[i:end])
		if i = skipSpace(raw, end); i >= len(raw) {
			return nil, false
		}
		switch raw[i] {
		case ',':
			i = skipSpace(raw, i+1)
		case ']':
			return elements, skipSpace(raw, i+1) == len(raw)
		default:
			return nil, false
		}
	}
	return nil, false
}

// skipValue returns where the value that starts at raw[i] ends. It trusts raw
// to be JSON, checking only enough to stay within it.
func skipValue(raw []byte, i int) (int, bool) {
	if i >= len(raw) {
		return 0, false
	}
	switch raw[i] {
	case '"':
		for j := i + 1; ; j++ {
			k := bytes.IndexByte(raw[j:], '"')
			if k < 0 {
				return 0, false
			}
			j += k
			escaped := false
			for b := j - 1; b > i && raw[b] == '\\'; b-- {
				escaped = !escaped
			}
			if !escaped {
				return j + 1, true
			}
		}
	case '{', '[':
		depth := 0
		for j := i; j < len(raw); j++ {
			switch raw[j] {
			case '"':
				end, ok := skipValue(raw, j)
				if !ok {
					return 0, false
				}
				j = end - 1
			case '{', '[':
				depth++
			case '}', ']':
				if depth--; depth == 0 {
					return j + 1, true
				}
			}
		}
		return 0, false
	case ',', ':', '}', ']':
		return 0, false
	}
	j := i
	for j < len(raw) {
		switch raw[j] {
		case ',', ']', '}', ' ', '\t', '\r', '\n':
			return j, true
		}
		j++
	}
	return j, true
}

func skipSpace(raw []byte, i int) int {
	for i < len(raw) && (raw[i] == ' ' || raw[i] == '\t' || raw[i] == '\r' || raw[i] == '\n') {
		i++
	}
	return i
}

// unquote is the text of a JSON string, refused when it isn't valid UTF-8,
// which a client's decoder wouldn't read the same.
func unquote(quoted []byte) ([]byte, bool) {
	if len(quoted) < 2 {
		return nil, false
	}
	if inner := quoted[1 : len(quoted)-1]; bytes.IndexByte(inner, '\\') < 0 {
		return inner, utf8.Valid(inner)
	}
	text, err := jsontext.AppendUnquote(nil, quoted)
	return text, err == nil
}

func commonPrefix(a, b []byte) int {
	n := min(len(a), len(b))
	i := 0
	for i+8 <= n && binary.LittleEndian.Uint64(a[i:]) == binary.LittleEndian.Uint64(b[i:]) {
		i += 8
	}
	for i < n && a[i] == b[i] {
		i++
	}
	return i
}

// UTF16Len counts text, which is valid UTF-8, in UTF-16 code units, as a
// JavaScript string's length does.
func UTF16Len(text []byte) int {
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
