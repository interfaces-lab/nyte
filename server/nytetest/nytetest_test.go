package nytetest_test

import (
	"fmt"
	"runtime"
	"slices"
	"strings"
	"sync"
	"testing"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/nytetest"
)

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
		said := failed(t, func(tb testing.TB) {
			tb.Helper()
			c.assert(nytetest.NewJSON(tb, "the read", []byte(read)))
		})

		if len(said) != 1 || !strings.HasPrefix(said[0], c.want) {
			t.Errorf("%s failed with %q, want %q", c.name, said, c.want)
		}
	}

	if said := failed(t, func(tb testing.TB) {
		tb.Helper()
		nytetest.NewJSON(tb, "the read", []byte(read)).Equals("chat", map[string]any{"title": "Plans"}).Count("runs", 2).Where("runs.0.status", func(s string) bool { return s == "completed" })
	}); len(said) != 0 {
		t.Errorf("assertions that hold failed with %q", said)
	}
}

func TestACallAnswersOrIsRefusedOverTheSocket(t *testing.T) {
	t.Parallel()

	app := nytetest.New(t)
	chat := nytetest.NewID("chat")

	app.Owner().Call("chats.create", nytetest.Params{"id": chat, "title": "Plans"}).AssertOK()
	app.Owner().Call("chats.read", nytetest.Params{"chat": chat}).JSON().Equals("chat.title", "Plans").Count("turns", 0)
	app.Owner().Call("chats.read", nytetest.Params{"chat": nytetest.NewID("chat")}).AssertCode(api.CodeNotFound)
	app.Engine().Call("chats.read", nytetest.Params{"chat": chat}).AssertCode(api.CodeDenied)
}

func TestAStreamFollowsTheServersOwnEvents(t *testing.T) {
	t.Parallel()

	app := nytetest.New(t)
	list := app.Owner().Watch("chats.watch", nytetest.Params{})
	list.Next().Count("chats", 0)

	var made []string

	for range 3 {
		chat := nytetest.NewID("chat")
		made = append([]string{chat}, made...)
		app.Owner().Call("chats.create", nytetest.Params{"id": chat}).AssertOK()
	}

	last := list.Until(func(j *nytetest.JSON) bool { return len(j.Decode[[]any]("chats")) == 3 })

	var listed []string

	for _, row := range last.Decode[[]struct {
		ID string `json:"id"`
	}]("chats") {
		listed = append(listed, row.ID)
	}

	if !slices.Equal(listed, made) {
		t.Errorf("the list ended with %q, want the newest first: %q", listed, made)
	}

	list.AssertNoMore()
}

func TestARestartKeepsTheStoreAndConnectsAgain(t *testing.T) {
	t.Parallel()

	app := nytetest.New(t)
	chat := nytetest.NewID("chat")
	app.Owner().Call("chats.create", nytetest.Params{"id": chat, "title": "Plans"}).AssertOK()

	following := app.Owner().Watch("turns.watch", nytetest.Params{"chat": chat})
	following.Next()

	app.Restart()

	following.End().AssertCode(api.CodeCanceled)
	app.Owner().Call("chats.read", nytetest.Params{"chat": chat}).JSON().Equals("chat.title", "Plans")
}

func TestJSONPreservesTerminalEpochs(t *testing.T) {
	t.Parallel()
	const epoch int64 = 1760012345678901234
	event := nytetest.NewJSON(t, "screen", []byte(`{"lines":[],"epoch":1760012345678901234}`))
	if got := event.Equals("epoch", epoch).Decode[int64]("epoch"); got != epoch {
		t.Fatalf("epoch = %d, want %d", got, epoch)
	}
}
