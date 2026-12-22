package api

import (
	"bytes"
	"encoding/binary"
	"encoding/json/jsontext"
	"fmt"
	"slices"
	"strconv"
	"unicode/utf8"
	"unsafe"
)

const (
	patchDepth  = 32
	patchFrom   = 256
	patchString = 64
	alignWithin = 4096
	probeSize   = 32
	probeTries  = 8
)

func DiffJSON(base, next jsontext.Value) jsontext.Value {
	return AppendDiff(make([]byte, 0, 256), base, next)
}

func AppendDiff(dst []byte, base, next jsontext.Value) []byte {
	d := differ{out: dst}
	d.diff(base, next, 0)
	return d.out
}

type differ struct{ out []byte }

type member struct {
	key   []byte
	name  []byte
	value []byte
}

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
			was, read := unquote(base)
			now, readable := unquote(next)
			ok = read && readable && d.text(was, now)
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
	from, kept := align(len(was), len(now), func(i, j int) match {
		if bytes.Equal(was[i], now[j]) {
			return alike
		}
		switch before, after := identity(was[i]), identity(now[j]); {
		case !bytes.Equal(before, after):
			return different
		case after == nil:
			return unnamed
		}
		return alike
	})
	return d.elements(from, kept, len(was), len(now), func(i int) bool {
		if bytes.Equal(was[from+i], now[i]) {
			return false
		}
		d.diff(was[from+i], now[i], depth+1)
		return true
	}, func(i int) { d.out = append(d.out, now[i]...) })
}

// match says whether an element of an array is one of the array before: the
// same, or alike by name while its contents may differ. Unnamed elements that
// differ can only be told to be the same by their place.
type match int

const (
	different match = iota
	unnamed
	alike
)

// align finds the elements the next array keeps: those from from on, count of
// them, which it starts with. It can have lost some before them and gained some
// after.
func align(was, now int, compare func(i, j int) match) (from, count int) {
	if was == 0 || now == 0 {
		return 0, 0
	}
	for from < min(was, alignWithin) && compare(from, 0) != alike {
		from++
	}
	if from == min(was, alignWithin) {
		if from = 0; compare(0, 0) == different {
			return 0, 0
		}
	}
	for count = 1; count < now && from+count < was && compare(from+count, count) != different; count++ {
	}
	return from, count
}

func (d *differ) elements(from, kept, was, now int, diff func(i int) bool, whole func(i int)) (changed bool) {
	start := len(d.out)
	d.out = strconv.AppendInt(append(d.out, "[2,"...), int64(from), 10)
	d.out = strconv.AppendInt(append(d.out, ','), int64(kept), 10)
	for i := range kept {
		mark := len(d.out)
		d.out = append(d.out, ',')
		if !changed {
			d.out = append(d.out, '{')
		}
		d.out = append(strconv.AppendInt(append(d.out, '"'), int64(i), 10), '"', ':')
		if !diff(i) {
			d.out = d.out[:mark]
			continue
		}
		changed = true
	}
	if changed {
		d.out = append(d.out, '}')
	}
	if kept < now {
		if !changed {
			d.out = append(d.out, ",{}"...)
		}
		for i := kept; i < now; i++ {
			d.out = append(d.out, ',')
			if i == kept {
				d.out = append(d.out, '[')
			}
			whole(i)
		}
		d.out = append(d.out, ']')
	}
	d.out = append(d.out, ']')
	if !changed && kept == was && kept == now {
		d.out = d.out[:start]
		return false
	}
	return true
}

func (d *differ) text(was, now []byte) bool {
	from, n := overlap(was, now)
	if n == 0 {
		n = commonPrefix(was, now)
	}
	if from == 0 && n < len(was) && n < len(now) {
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

func ApplyPatch(base, patch jsontext.Value) (jsontext.Value, error) {
	out, ok := appendPatched(nil, base, patch)
	if !ok {
		return nil, fmt.Errorf("api: the patch %.80s doesn't fit %.40s", patch, base)
	}
	return out, nil
}

func appendPatched(dst, base, patch []byte) ([]byte, bool) {
	var buf [5][]byte
	p, ok := splitArray(patch, buf[:0])
	if !ok || len(p) < 2 {
		return nil, false
	}
	if string(p[0]) == "0" {
		return append(dst, p[1]...), len(p) == 2
	}
	if len(base) == 0 {
		return nil, false
	}
	switch {
	case string(p[0]) == "1" && len(p) <= 4 && base[0] == '{':
		return appendObject(dst, base, p)
	case string(p[0]) == "2" && len(p) >= 3 && len(p) <= 5 && base[0] == '[':
		return appendArray(dst, base, p)
	case string(p[0]) == "3" && len(p) == 4 && base[0] == '"':
		return appendText(dst, base, p)
	}
	return nil, false
}

func appendObject(dst, base []byte, p [][]byte) ([]byte, bool) {
	var wasBuf, changesBuf [16]member
	was, ok := splitObject(base, wasBuf[:0])
	if !ok {
		return nil, false
	}
	changes, ok := splitObject(p[1], changesBuf[:0])
	if !ok {
		return nil, false
	}
	var removed, order [][]byte
	if len(p) > 2 {
		if removed, ok = names(p[2]); !ok {
			return nil, false
		}
	}
	if len(p) > 3 {
		if order, ok = names(p[3]); !ok {
			return nil, false
		}
	} else {
		for _, m := range was {
			if !slices.ContainsFunc(removed, func(name []byte) bool { return bytes.Equal(name, m.name) }) {
				order = append(order, m.name)
			}
		}
		for _, m := range changes {
			if named(was, m.name) < 0 {
				order = append(order, m.name)
			}
		}
	}
	dst = append(dst, '{')
	for i, name := range order {
		if i > 0 {
			dst = append(dst, ',')
		}
		at, change := named(was, name), named(changes, name)
		switch {
		case change >= 0:
			var value []byte
			if at >= 0 {
				value = was[at].value
			}
			dst = append(append(dst, changes[change].key...), ':')
			if dst, ok = appendPatched(dst, value, changes[change].value); !ok {
				return nil, false
			}
		case at >= 0:
			dst = append(append(append(dst, was[at].key...), ':'), was[at].value...)
		default:
			return nil, false
		}
	}
	return append(dst, '}'), true
}

func names(raw []byte) ([][]byte, bool) {
	quoted, ok := splitArray(raw, nil)
	if !ok {
		return nil, false
	}
	out := make([][]byte, len(quoted))
	for i, q := range quoted {
		if out[i], ok = unquote(q); !ok || q[0] != '"' {
			return nil, false
		}
	}
	return out, true
}

func appendArray(dst, base []byte, p [][]byte) ([]byte, bool) {
	was, ok := splitArray(base, nil)
	from, fromErr := strconv.Atoi(string(p[1]))
	n, nErr := strconv.Atoi(string(p[2]))
	if !ok || fromErr != nil || nErr != nil || from < 0 || n < 0 || from+n > len(was) {
		return nil, false
	}
	kept := was[from : from+n]
	patches := make([][]byte, n)
	if len(p) > 3 {
		changes, ok := splitObject(p[3], nil)
		if !ok {
			return nil, false
		}
		for _, m := range changes {
			i, err := strconv.Atoi(string(m.name))
			if err != nil || i < 0 || i >= n {
				return nil, false
			}
			patches[i] = m.value
		}
	}
	var tail [][]byte
	if len(p) > 4 {
		if tail, ok = splitArray(p[4], nil); !ok {
			return nil, false
		}
	}
	dst = append(dst, '[')
	for i, element := range slices.Concat(kept, tail) {
		if i > 0 {
			dst = append(dst, ',')
		}
		switch {
		case i < n && patches[i] != nil:
			if dst, ok = appendPatched(dst, element, patches[i]); !ok {
				return nil, false
			}
		default:
			dst = append(dst, element...)
		}
	}
	return append(dst, ']'), true
}

func appendText(dst, base []byte, p [][]byte) ([]byte, bool) {
	was, ok := unquote(base)
	from, fromErr := strconv.Atoi(string(p[1]))
	n, nErr := strconv.Atoi(string(p[2]))
	if !ok || fromErr != nil || nErr != nil || from < 0 || n < 0 || p[3][0] != '"' {
		return nil, false
	}
	rest, ok := unquote(p[3])
	start, startOK := utf16Offset(was, from)
	end, endOK := utf16Offset(was[start:], n)
	if !ok || !startOK || !endOK {
		return nil, false
	}
	text := slices.Concat(was[start:start+end], rest)
	dst, err := jsontext.AppendQuote(dst, text)
	return dst, err == nil
}

func utf16Offset(text []byte, units int) (int, bool) {
	at := 0
	for units > 0 && at < len(text) {
		r, size := utf8.DecodeRune(text[at:])
		units--
		if r >= 0x10000 {
			units--
		}
		at += size
	}
	return at, units == 0
}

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

func named(members []member, name []byte) int {
	return slices.IndexFunc(members, func(m member) bool { return bytes.Equal(m.name, name) })
}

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

// overlap finds the start of now inside was by where they are in memory: text
// that streams in is written to the end of one buffer.
func overlap(was, now []byte) (from, n int) {
	if len(was) == 0 || len(now) == 0 {
		return 0, 0
	}
	first, start := uintptr(unsafe.Pointer(&was[0])), uintptr(unsafe.Pointer(&now[0])) //nolint:gosec // G103: the addresses are only compared.
	if start < first || start >= first+uintptr(len(was)) {
		return 0, 0
	}
	from = int(start - first)
	return from, min(len(was)-from, len(now))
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
