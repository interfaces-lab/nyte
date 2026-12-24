package text

import (
	"regexp"
	"strings"
	"unicode/utf8"
)

var plainShellWord = regexp.MustCompile(`^[\w@%+=:,./-]+$`)

// Truncate returns s cut at the last UTF-8 rune boundary at or before limit bytes.
func Truncate(s string, limit int) string {
	if len(s) <= limit {
		return s
	}
	for limit > 0 && !utf8.RuneStart(s[limit]) {
		limit--
	}
	return s[:limit]
}

// ShellQuote formats s as a single shell word.
func ShellQuote(s string) string {
	if plainShellWord.MatchString(s) {
		return s
	}
	return "'" + strings.ReplaceAll(s, "'", "'\\''") + "'"
}
