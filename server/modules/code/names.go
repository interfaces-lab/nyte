package code

import (
	"fmt"
	"strings"
	"unicode"
	"unicode/utf16"
	"unicode/utf8"
)

// position is a place in a text as LSP counts it: lines from 0, and
// characters in UTF-16 units from 0.
type position struct {
	Line      int `json:"line"`
	Character int `json:"character"`
}

// kinds are the names of LSP's symbol kinds, from 1.
var kinds = []string{
	"file", "module", "namespace", "package", "class", "method", "property", "field", "constructor", "enum",
	"interface", "function", "variable", "constant", "string", "number", "boolean", "array", "object", "key",
	"null", "enum_member", "struct", "event", "operator", "type_parameter",
}

func kindName(kind int) string {
	if kind < 1 || kind > len(kinds) {
		return "symbol"
	}
	return kinds[kind-1]
}

// parts reads the names in a symbol's name as a server writes it, outermost
// first. Servers write a member's container into the name in their own ways,
// such as (*Language).Request and Language::Request, or leave it to the
// symbol's parent. The names are what is between dots and double colons
// outside brackets and quotes, each cut down to the identifier it starts
// with, so that both read as Language, Request. A quoted name is kept whole.
func parts(name string) []string {
	var (
		found []string
		depth int
		quote byte
		start int
	)
	cut := func(end int) {
		part := strings.TrimLeft(name[start:end], "(*& ")
		if part != "" && !strings.ContainsRune("\"'`", rune(part[0])) {
			if at := strings.IndexAny(part, "()[]<>{} \t"); at >= 0 {
				part = part[:at]
			}
		}
		if part != "" {
			found = append(found, part)
		}
	}
	for i := 0; i < len(name); i++ {
		switch c := name[i]; {
		case quote != 0:
			if c == quote {
				quote = 0
			}
		case c == '"' || c == '\'' || c == '`':
			quote = c
		case c == '(' || c == '[' || c == '<' || c == '{':
			depth++
		case (c == ')' || c == ']' || c == '>' || c == '}') && depth > 0:
			depth--
		case depth == 0 && c == '.':
			cut(i)
			start = i + 1
		case depth == 0 && strings.HasPrefix(name[i:], "::"):
			cut(i)
			start = i + 2
			i++
		}
	}
	cut(len(name))
	return found
}

// count writes a number of things, such as 1 file or 3 files.
func count(n int, thing string) string {
	if n == 1 {
		return "1 " + thing
	}
	return fmt.Sprintf("%d %ss", n, thing)
}

func isNameRune(r rune) bool {
	return r == '_' || r == '$' || unicode.IsLetter(r) || unicode.IsDigit(r)
}

// occurrences finds a name in a text wherever it stands as a whole word.
func occurrences(lines []string, name string) []position {
	var found []position
	for n, line := range lines {
		for from := 0; ; {
			at := strings.Index(line[from:], name)
			if at < 0 {
				break
			}
			at += from
			from = at + len(name)
			before, _ := utf8.DecodeLastRuneInString(line[:at])
			after, _ := utf8.DecodeRuneInString(line[from:])
			if at > 0 && isNameRune(before) || from < len(line) && isNameRune(after) {
				from = at + 1
				continue
			}
			found = append(found, position{Line: n, Character: units(line[:at])})
		}
	}
	return found
}

// wordAt is the name a character of a line is in, or comes just after.
func wordAt(line string, character int) string {
	at := byteOffset(line, character)
	start, end := at, at
	for start > 0 {
		r, size := utf8.DecodeLastRuneInString(line[:start])
		if !isNameRune(r) {
			break
		}
		start -= size
	}
	for end < len(line) {
		r, size := utf8.DecodeRuneInString(line[end:])
		if !isNameRune(r) {
			break
		}
		end += size
	}
	return line[start:end]
}

// byteOffset returns the byte index of UTF-16 column character in line, or
// len(line) when character lies past the end.
func byteOffset(line string, character int) int {
	seen := 0
	for i, r := range line {
		if seen >= character {
			return i
		}
		seen += utf16.RuneLen(r)
	}
	return len(line)
}

func units(text string) int {
	n := 0
	for _, r := range text {
		n += utf16.RuneLen(r)
	}
	return n
}
