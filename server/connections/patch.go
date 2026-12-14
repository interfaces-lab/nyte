package connections

import (
	"bytes"
	"encoding/json/jsontext"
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

// diffJSON returns a patch that turns base into next, in the format TagPatch
// documents, and false when either isn't JSON it can split. It looks inside
// only the members, elements and strings whose bytes differ.
func diffJSON(base, next jsontext.Value) (jsontext.Value, bool) {
	base, next = bytes.TrimSpace(base), bytes.TrimSpace(next)
	if len(base) == 0 || len(next) == 0 {
		return nil, false
	}
	d := differ{out: make([]byte, 0, 256)}
	d.diff(base, next, 0)
	return d.out, true
}

type differ struct{ out []byte }

type member struct {
	key   []byte // the key as written, quotes included
	name  string // the key unquoted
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
	was, ok := splitObject(base)
	if !ok {
		return false
	}
	now, ok := splitObject(next)
	if !ok {
		return false
	}
	// at maps a name to its member of base, or to -1 once next added it.
	at := make(map[string]int, len(was)+4)
	for i, m := range was {
		if _, twice := at[m.name]; twice {
			return false
		}
		at[m.name] = i
	}
	kept := make([]bool, len(was))
	ordered, added, last := true, false, -1
	d.out = append(d.out, "[1,{"...)
	first := true
	for _, m := range now {
		i, found := at[m.name]
		switch {
		case found && (i < 0 || kept[i]):
			return false
		case found:
			kept[i] = true
			ordered = ordered && !added && i > last
			last = i
			if bytes.Equal(was[i].value, m.value) {
				continue
			}
		default:
			at[m.name] = -1
			added = true
		}
		if !first {
			d.out = append(d.out, ',')
		}
		first = false
		d.out = append(append(d.out, m.key...), ':')
		if found {
			d.diff(was[i].value, m.value, depth+1)
		} else {
			d.out = append(append(append(d.out, "[0,"...), m.value...), ']')
		}
	}
	d.out = append(d.out, '}')
	removed := false
	for _, k := range kept {
		removed = removed || !k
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
	was, ok := splitArray(base)
	if !ok {
		return false
	}
	now, ok := splitArray(next)
	if !ok {
		return false
	}
	from := 0
	if len(now) > 0 {
		key := identity(now[0])
		for j := range min(len(was), alignWithin) {
			if key != nil && bytes.Equal(identity(was[j]), key) || key == nil && bytes.Equal(was[j], now[0]) {
				from = j
				break
			}
		}
	}
	n := 0
	for n < len(now) && from+n < len(was) && bytes.Equal(identity(was[from+n]), identity(now[n])) {
		n++
	}
	d.out = strconv.AppendInt(append(d.out, "[2,"...), int64(from), 10)
	d.out = strconv.AppendInt(append(d.out, ','), int64(n), 10)
	changed := false
	for i := range n {
		if bytes.Equal(was[from+i], now[i]) {
			continue
		}
		if changed {
			d.out = append(d.out, ',')
		} else {
			d.out = append(d.out, ",{"...)
			changed = true
		}
		d.out = append(strconv.AppendInt(append(d.out, '"'), int64(i), 10), '"', ':')
		d.diff(was[from+i], now[i], depth+1)
	}
	if changed {
		d.out = append(d.out, '}')
	}
	if n < len(now) {
		if !changed {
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
	if n < len(now) && len(now) > 0 {
		probe := now[:min(len(now), probeSize)]
		for at, tries := 1, 0; at < len(was) && tries < probeTries; tries++ {
			found := bytes.Index(was[at:], probe)
			if found < 0 {
				break
			}
			at += found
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
	d.out = strconv.AppendInt(append(d.out, "[3,"...), int64(utf16Len(was[:from])), 10)
	d.out = strconv.AppendInt(append(d.out, ','), int64(utf16Len(now[:n])), 10)
	d.out = append(d.out, ',')
	quoted, err := jsontext.AppendQuote(d.out, now[n:])
	if err != nil {
		return false
	}
	d.out = append(quoted, ']')
	return true
}

// identity is what an array patch aligns an element by: an object's id or key
// string member as written, or nil.
func identity(element []byte) []byte {
	if len(element) == 0 || element[0] != '{' {
		return nil
	}
	var key []byte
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
		if element[i] == '"' {
			switch string(name) {
			case `"id"`:
				return element[i:valueEnd]
			case `"key"`:
				key = element[i:valueEnd]
			}
		}
		i = skipSpace(element, valueEnd)
		if i >= len(element) || element[i] != ',' {
			break
		}
		i = skipSpace(element, i+1)
	}
	return key
}

func splitObject(raw []byte) ([]member, bool) {
	var members []member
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
		members = append(members, member{key: key, name: string(name), value: raw[i:end]})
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

func splitArray(raw []byte) ([][]byte, bool) {
	var elements [][]byte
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
	for i := range n {
		if a[i] != b[i] {
			return i
		}
	}
	return n
}

// utf16Len counts text, which is valid UTF-8, in UTF-16 code units, as a
// JavaScript string's length does.
func utf16Len(text []byte) int {
	n := 0
	for i := 0; i < len(text); {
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
