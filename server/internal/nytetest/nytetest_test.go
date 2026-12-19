package nytetest_test

import (
	"fmt"
	"runtime"
	"strings"
	"sync"
	"testing"

	"github.com/interfaces-lab/nyte/server/internal/nytetest"
)

// failures is a testing.TB that records the failures it is told of instead
// of failing the test.
type failures struct {
	testing.TB

	mu   sync.Mutex
	said []string
}

func (f *failures) Errorf(format string, args ...any) {
	f.mu.Lock()
	f.said = append(f.said, fmt.Sprintf(format, args...))
	f.mu.Unlock()
}

func (f *failures) Fatalf(format string, args ...any) {
	f.Errorf(format, args...)
	runtime.Goexit()
}

func (f *failures) Helper() {}

// failed runs assert against a failures and returns the messages it failed
// with.
func failed(t *testing.T, assert func(tb testing.TB)) []string {
	t.Helper()

	f := &failures{TB: t}
	done := make(chan struct{})

	go func() {
		defer close(done)
		assert(f)
	}()

	<-done

	return f.said
}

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
		messages := failed(t, func(tb testing.TB) {
			tb.Helper()
			c.assert(nytetest.NewJSON(tb, "the read", []byte(read)))
		})

		if len(messages) != 1 || !strings.HasPrefix(messages[0], c.want) {
			t.Errorf("%s failed with %q, want %q", c.name, messages, c.want)
		}
	}

	if messages := failed(t, func(tb testing.TB) {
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
