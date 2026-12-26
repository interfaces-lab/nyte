package code

import (
	"fmt"
	"strings"
	"unicode"
	"unicode/utf16"
	"unicode/utf8"
)

type position struct {
	Line      int `json:"line"`
	Character int `json:"character"`
}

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

// parts splits provider symbol names (e.g. (*T).M, T::M) into identifier segments.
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

func count(n int, thing string) string {
	if n == 1 {
		return "1 " + thing
	}
	return fmt.Sprintf("%d %ss", n, thing)
}

func isNameRune(r rune) bool {
	return r == '_' || r == '$' || unicode.IsLetter(r) || unicode.IsDigit(r)
}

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

func wordAt(line string, character int) string {
	at := byteOffset(line, character)
	// A private name in JavaScript begins with a #.
	if strings.HasPrefix(line[at:], "#") {
		at++
	}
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
	if start > 0 && start < end && line[start-1] == '#' {
		start--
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
