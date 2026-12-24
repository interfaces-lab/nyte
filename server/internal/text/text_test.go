package text

import "testing"

func TestTruncateRespectsRuneBoundaries(t *testing.T) {
	t.Parallel()
	for _, tc := range []struct {
		s     string
		limit int
		want  string
	}{
		{"abcdef", 10, "abcdef"},
		{"abcdef", 3, "abc"},
		{"a😀b", 3, "a"},
		{"a😀b", 5, "a😀"},
		{"界x", 2, ""},
	} {
		if got := Truncate(tc.s, tc.limit); got != tc.want {
			t.Errorf("Truncate(%q, %d) = %q, want %q", tc.s, tc.limit, got, tc.want)
		}
	}
}

func TestShellQuote(t *testing.T) {
	t.Parallel()
	for _, tc := range []struct {
		s    string
		want string
	}{
		{"src/a-b_1.go", "src/a-b_1.go"},
		{"", "''"},
		{"two words", "'two words'"},
		{"it's", "'it'\\''s'"},
	} {
		if got := ShellQuote(tc.s); got != tc.want {
			t.Errorf("ShellQuote(%q) = %q, want %q", tc.s, got, tc.want)
		}
	}
}
