package nytetest_test

import (
	"strings"
	"testing"

	"github.com/interfaces-lab/nyte/server/internal/nytetest"
)

func TestAFailureNamesThePathThatDidNotMatch(t *testing.T) {
	t.Parallel()

	read := `{"chat":{"title":"Plans"},"runs":[{"status":"completed"},{"status":"queued"}]}`

	cases := []struct {
		name   string
		assert func(j *nytetest.JSON)
		want   string
	}{
		{"a value", func(j *nytetest.JSON) { j.Equals("chat.title", "Ideas") }, `want "chat.title" in the read to be "Ideas", but it's "Plans"`},
		{"a count", func(j *nytetest.JSON) { j.Count("runs", 1) }, `want "runs" in the read to have 1 items, but it has 2`},
		{"a value in a scope", func(j *nytetest.JSON) {
			j.Each("runs", func(r *nytetest.JSON) { r.Equals("status", "completed") })
		}, `want "runs.1.status" in the read to be "completed", but it's "queued"`},
		{"a value that is there", func(j *nytetest.JSON) { j.Missing("chat") }, `want nothing at "chat" in the read, but it's {"title":"Plans"}`},
		{"a value that isn't there", func(j *nytetest.JSON) { j.Has("chat.folder") }, `want a value at "chat.folder" in the read`},
		{"a check", func(j *nytetest.JSON) { j.Where("runs", func(runs []any) bool { return len(runs) > 2 }) }, `"runs" in the read is [{"status":"completed"},{"status":"queued"}], which fails the check`},
	}

	for _, c := range cases {
		messages := nytetest.Failed(t, func(tb testing.TB) {
			tb.Helper()
			c.assert(nytetest.NewJSON(tb, "the read", []byte(read)))
		})

		if len(messages) != 1 || !strings.HasPrefix(messages[0], c.want) {
			t.Errorf("%s failed with %q, want %q", c.name, messages, c.want)
		}
	}

	if messages := nytetest.Failed(t, func(tb testing.TB) {
		tb.Helper()
		nytetest.NewJSON(tb, "the read", []byte(read)).Equals("chat", map[string]any{"title": "Plans"}).Count("runs", 2).Where("runs.0.status", func(s string) bool { return s == "completed" })
	}); len(messages) != 0 {
		t.Errorf("assertions that hold failed with %q", messages)
	}
}

func TestJSONPreservesTerminalEpochs(t *testing.T) {
	t.Parallel()
	const epoch int64 = 1760012345678901234
	event := nytetest.NewJSON(t, "screen", []byte(`{"lines":[],"epoch":1760012345678901234}`))
	if got := event.Equals("epoch", epoch).Decode[int64]("epoch"); got != epoch {
		t.Fatalf("epoch = %d, want %d", got, epoch)
	}
}
