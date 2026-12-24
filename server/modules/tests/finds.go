package tests

import (
	"cmp"
	"errors"
	"fmt"
	"path"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
)

// Finds is how the tests of a file are found in its text, without running
// it. A row says what a test's declaration looks like and how the language
// writes comments and strings, so that neither is taken for code. The engine
// matches brackets and reads the names, for a language it knows nothing of.
type Finds struct {
	Files   []string `json:"files" jsonschema:"the names of the files that hold tests, as globs"`
	Spans   []Span   `json:"spans" jsonschema:"how comments and strings are written, tried in this order at each place"`
	Test    string   `json:"test" jsonschema:"a regular expression for where a test is declared, matched in the text with comments and the insides of strings blanked. Its group name is the test's name. Without that group it ends at the opening bracket of a call whose first argument, a string, is the name, and when the call is called again, as test.skipIf(slow)(\"name\") is, the last one's. A match with a group table, as test.each has, declares tests named from a table"`
	Group   string   `json:"group,omitzero" jsonschema:"the same for what tests are grouped in, whose name is part of theirs; the runner has no groups when absent"`
	One     string   `json:"one" jsonschema:"what {pattern} is to run one test and no other, with {name}: its name after its groups', written so that a regular expression matches only that"`
	Between string   `json:"between,omitzero" jsonschema:"what the runner has between the names in {name}, as a regular expression; a space when absent"`
	Own     bool     `json:"own,omitzero" jsonschema:"the runner matches a pattern with the name of a test or a group alone too, without those before it"`
}

// Span is one way a language writes a comment or a string.
type Span struct {
	Open    string `json:"open"`
	Close   string `json:"close" jsonschema:"what ends it; a comment that ends with its line has a newline here"`
	Escape  string `json:"escape,omitzero" jsonschema:"what makes the character after it part of the string"`
	Comment bool   `json:"comment,omitzero"`
	Lines   bool   `json:"lines,omitzero" jsonschema:"it can go over several lines; without it, one its line does not close is not one"`
	Fill    string `json:"fill,omitzero" jsonschema:"what in a string stands for a value, as ${ in a template: a name with it is not known"`
	After   string `json:"after,omitzero" jsonschema:"the characters it can come after, for one whose opening means something else elsewhere, as / does"`
}

var (
	goSpans = []Span{
		{Open: "//", Close: "\n", Comment: true},
		{Open: "/*", Close: "*/", Comment: true, Lines: true},
		{Open: `"`, Close: `"`, Escape: `\`},
		{Open: `'`, Close: `'`, Escape: `\`},
		{Open: "`", Close: "`", Lines: true},
	}
	scriptSpans = []Span{
		{Open: "//", Close: "\n", Comment: true},
		{Open: "/*", Close: "*/", Comment: true, Lines: true},
		{Open: `"`, Close: `"`, Escape: `\`},
		{Open: `'`, Close: `'`, Escape: `\`},
		{Open: "`", Close: "`", Escape: `\`, Lines: true, Fill: "${"},
		{Open: "/", Close: "/", Escape: `\`, After: "(,=:[!&|?{};"},
	}
)

// scriptCall matches the call of one of names up to its bracket, with the
// modifiers given and tables that make tests of rows, as test.only(,
// test.skipIf( and test.each` are, or up to the types it is given, as
// test.each<Row>([ has them.
func scriptCall(names, modifiers string) string {
	return `(?:^|[^\w$.])(?:` + names + `)(?:\.(?:` + modifiers + `|(?P<table>each|for)))*` + "[(<`]"
}

// finds is how the row's tests are found. A row a repository declares under
// a built-in row's name, to run the same runner another way, need not say it
// again.
func (r *Runner) finds() *Finds {
	if r.Finds != nil {
		return r.Finds
	}
	for i := range Runners {
		if Runners[i].Name == r.Name {
			return Runners[i].Finds
		}
	}
	return nil
}

func (f *Finds) valid() error {
	for _, field := range [][2]string{{"test", f.Test}, {"group", f.Group}, {"between", f.Between}} {
		if _, err := regexp.Compile(field[1]); err != nil {
			return fmt.Errorf("finds.%s is not a regular expression: %w", field[0], err)
		}
	}
	switch {
	case len(f.Files) == 0:
		return errors.New("finds.files is empty")
	case f.Test == "":
		return errors.New("finds.test is empty")
	case !strings.Contains(f.One, "{name}"):
		return errors.New("finds.one has no {name}")
	case slices.ContainsFunc(f.Spans, func(s Span) bool { return s.Open == "" || s.Close == "" }):
		return errors.New("finds.spans has one without open or close")
	}
	return nil
}

func (f *Finds) holds(file string) bool {
	return slices.ContainsFunc(f.Files, func(glob string) bool {
		matched, _ := path.Match(glob, filepath.Base(file))
		return matched
	})
}

// only is what selects the tests of these names and no other. Each name has
// the names of its groups before it.
func (f *Finds) only(names ...[]string) string {
	quoted := make([]string, len(names))
	for i, name := range names {
		parts := make([]string, len(name))
		for j, part := range name {
			parts[j] = regexp.QuoteMeta(part)
		}
		quoted[i] = strings.Join(parts, cmp.Or(f.Between, " "))
	}
	each := strings.Join(quoted, "|")
	if len(quoted) > 1 {
		each = "(?:" + each + ")"
	}
	return strings.ReplaceAll(f.One, "{name}", each)
}

// called lists what the runner matches a pattern with for a test: its name
// after its groups', and where it does that, each of the names alone.
func (f *Finds) called(names []string) []string {
	if !f.Own {
		return []string{strings.Join(names, " ")}
	}
	var all []string
	for i, name := range names {
		all = append(all, name, strings.Join(names[:i+1], " "))
	}
	slices.Sort(all)
	return slices.Compact(all)
}

// literal is a string in a text, by the offset it opens at.
type literal struct {
	span *Span
	// inside is what is between its ends, and end the offset after it.
	inside string
	end    int
}

// blanked is a text with its comments and the insides of its strings
// written over, byte for byte, so that every offset is the text's own.
type blanked struct {
	text     string
	code     []byte
	literals map[int]literal
}

func (f *Finds) blank(text string) blanked {
	b := blanked{text: text, code: []byte(text), literals: map[int]literal{}}
	last := byte(';')
next:
	for at := 0; at < len(text); {
		for i := range f.Spans {
			s := &f.Spans[i]
			if !strings.HasPrefix(text[at:], s.Open) || s.After != "" && strings.IndexByte(s.After, last) < 0 {
				continue
			}
			inside := at + len(s.Open)
			end, closed := s.end(text, inside)
			if !closed {
				continue
			}
			from, to := inside, end-len(s.Close)
			if s.Comment {
				from = at
			} else {
				b.literals[at] = literal{span: s, inside: text[inside:to], end: end}
				last = s.Close[len(s.Close)-1]
			}
			for j := from; j < to; j++ {
				if text[j] != '\n' {
					b.code[j] = ' '
				}
			}
			at = end
			if s.Comment {
				for j := to; j < min(end, len(text)) && text[j] != '\n'; j++ {
					b.code[j] = ' '
				}
			}
			continue next
		}
		if c := text[at]; c != ' ' && c != '\t' && c != '\r' && c != '\n' {
			last = c
		}
		at++
	}
	return b
}

// end is the offset after the span's close, for one whose inside begins at
// from. A span the end of the text closes is a comment.
func (s *Span) end(text string, from int) (end int, closed bool) {
	for at := from; at < len(text); at++ {
		switch {
		case s.Escape != "" && strings.HasPrefix(text[at:], s.Escape):
			at += len(s.Escape)
		case strings.HasPrefix(text[at:], s.Close):
			return at + len(s.Close), true
		case text[at] == '\n' && !s.Lines:
			return 0, false
		}
	}
	return len(text) + len(s.Close), s.Comment
}

// said is the string as it reads. It is not known for one that stands for a
// value, or has an escape other than the plain ones.
func (l literal) said() (string, bool) {
	if l.span.Fill != "" && strings.Contains(l.inside, l.span.Fill) {
		return "", false
	}
	if l.span.Escape == "" {
		return l.inside, true
	}
	var said strings.Builder
	for rest := l.inside; ; {
		before, after, escaped := strings.Cut(rest, l.span.Escape)
		said.WriteString(before)
		if !escaped {
			return said.String(), true
		}
		if after == "" {
			return "", false
		}
		switch c := after[0]; {
		case c == 'n':
			said.WriteByte('\n')
		case c == 't':
			said.WriteByte('\t')
		case c == '\n', c >= '0' && c <= '9', c >= 'a' && c <= 'z', c >= 'A' && c <= 'Z':
			return "", false
		default:
			said.WriteByte(c)
		}
		rest = after[1:]
	}
}

// after is the offset of the first character of code at or after at.
func (b *blanked) after(at int) int {
	for at < len(b.code) && strings.IndexByte(" \t\r\n", b.code[at]) >= 0 {
		at++
	}
	return at
}

// closed is the offset after the bracket that closes the one at open. An
// angle bracket closes at the one that matches it, past the arrows of types.
func (b *blanked) closed(open int) int {
	depth := 0
	if b.code[open] == '<' {
		for at := open; at < len(b.code); at++ {
			switch c := b.code[at]; {
			case c == '<':
				depth++
			case c == '>' && b.code[at-1] != '=':
				if depth--; depth == 0 {
					return at + 1
				}
			}
		}
		return len(b.code)
	}
	for at := open; at < len(b.code); at++ {
		switch b.code[at] {
		case '(', '[', '{':
			depth++
		case ')', ']', '}':
			if depth--; depth == 0 {
				return at + 1
			}
		}
	}
	return len(b.code)
}

func (b *blanked) line(at int) int { return 1 + strings.Count(b.text[:min(at, len(b.text))], "\n") }

// ends is the offset of the end of the first line, from at on, by which every
// bracket opened since is closed.
func (b *blanked) ends(at int) int {
	depth := 0
	for ; at < len(b.code); at++ {
		switch b.code[at] {
		case '(', '[', '{':
			depth++
		case ')', ']', '}':
			depth--
		case '\n':
			if depth <= 0 {
				return at
			}
		}
	}
	return len(b.code)
}

// declaration is a test or a group in a text.
type declaration struct {
	at, end int
	name    string
	// unknown is why its name is not known, and empty when it is.
	unknown string
}

const (
	computed = "its name is computed when the file runs"
	tabled   = "its tests are named from a table when the file runs"
	unnamed  = "the row's pattern matches there without the name of a test"
	grouped  = "a group it is in has a name that is computed when the file runs"
)

func (b *blanked) declarations(pattern string) []declaration {
	if pattern == "" {
		return nil
	}
	matches := regexp.MustCompile(pattern)
	name, table := matches.SubexpIndex("name"), matches.SubexpIndex("table")
	var all []declaration
	for _, m := range matches.FindAllSubmatchIndex(b.code, -1) {
		// A group of the pattern need not be in a match, and a match may be
		// of no text.
		if name >= 0 && m[2*name] < 0 || name < 0 && m[0] == m[1] {
			all = append(all, declaration{at: m[0], end: m[1], unknown: unnamed})
			continue
		}
		if name >= 0 {
			at := m[2*name]
			all = append(all, declaration{at: at, end: b.ends(at), name: b.text[at:m[2*name+1]]})
			continue
		}
		open := m[1] - 1
		// What the match ends at is called, or is a string that tags it.
		for {
			next := b.closed(open)
			if l, tagged := b.literals[open]; tagged {
				next = l.end
			}
			if next = b.after(next); next >= len(b.code) || b.code[next] != '(' {
				break
			}
			open = next
		}
		d := declaration{at: m[1] - 1, end: b.closed(open)}
		first := b.after(open + 1)
		l, isString := b.literals[first]
		said, known := "", false
		if isString {
			said, known = l.said()
			follows := b.after(l.end)
			known = known && follows < len(b.code) && (b.code[follows] == ',' || b.code[follows] == ')')
		}
		switch {
		case table >= 0 && m[2*table] >= 0:
			d.unknown = tabled
		case !known:
			d.unknown = computed
		default:
			d.name = said
		}
		all = append(all, d)
	}
	return all
}

// found is a test a file declares: its names, those of the groups it is in
// first, and the lines its declaration begins and ends on.
type found struct {
	names     []string
	line, end int
	// unknown is why it can't be selected, and empty when it can.
	unknown string
}

// find lists the tests a text declares, in order.
func (f *Finds) find(text string) []found {
	b := f.blank(text)
	groups := b.declarations(f.Group)
	var tests []found
	for _, d := range b.declarations(f.Test) {
		t := found{line: b.line(d.at), end: b.line(d.end), unknown: d.unknown}
		for _, g := range groups {
			if g.at < d.at && d.at < g.end {
				t.names = append(t.names, g.name)
				if g.unknown != "" {
					t.unknown = cmp.Or(t.unknown, grouped)
				}
			}
		}
		t.names = append(t.names, d.name)
		tests = append(tests, t)
	}
	return tests
}
