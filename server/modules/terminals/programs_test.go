//go:build darwin || linux

package terminals_test

import (
	"bytes"
	"context"
	"encoding/base64"
	"net/http"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/internal/data"
	"github.com/interfaces-lab/nyte/server/internal/id"
	"github.com/interfaces-lab/nyte/server/internal/nytetest"
	"github.com/interfaces-lab/nyte/server/internal/storetest"
	"github.com/interfaces-lab/nyte/server/modules/activity"
	"github.com/interfaces-lab/nyte/server/modules/terminals"
	"github.com/interfaces-lab/nyte/server/store"
)

const thisServer = "server_01a28665-ee7b-796c-acb0-2fc5bcb06818"

func newActivity(tb testing.TB) *activity.Activity {
	tb.Helper()

	records, err := activity.New(activity.Options{
		Steer:   func(context.Context, id.Chat, string, string) error { return nil },
		Wake:    func(id.Chat) {},
		Blocked: func(id.Chat) {},
	})
	if err != nil {
		tb.Fatal(err)
	}
	return records
}

func serveAlerting(tb testing.TB, recorded *store.Store) (*nytetest.Client, *terminals.Terminals) {
	tb.Helper()

	lanes := data.New(tb.Context(), data.TicketTTL)
	records := newActivity(tb)
	terms := terminals.New(recorded, lanes, records, thisServer, itsServer, nil)
	if _, err := terms.Recover(tb.Context()); err != nil {
		tb.Fatal(err)
	}
	tb.Cleanup(func() {
		lanes.Close()
		if err := terms.Close(); err != nil {
			tb.Error(err)
		}
	})
	registry := api.NewRegistry(slices.Concat(terms.Methods(), records.Methods())...)

	return nytetest.NewRoutes(tb, registry, map[string]http.Handler{"GET " + data.Path: lanes}).Owner(), terms
}

func script(t *testing.T, text string) string {
	t.Helper()

	path := filepath.Join(t.TempDir(), "program.sh")
	if err := os.WriteFile(path, []byte(text), 0o600); err != nil {
		t.Fatal(err)
	}

	return "sh '" + path + "'\r"
}

func status(pairs string) string {
	return `printf '\033]7501;` + pairs + `\033\\'` + "\n"
}

func b64(text string) string { return base64.StdEncoding.EncodeToString([]byte(text)) }

type activityList struct {
	events *nytetest.Stream
}

func (l activityList) until(t *testing.T, holds func(map[string]activity.Record) bool) map[string]activity.Record {
	t.Helper()

	var listed map[string]activity.Record

	l.events.Until(func(event *nytetest.JSON) bool {
		listed = map[string]activity.Record{}
		for _, record := range event.Decode[[]activity.Record]("records") {
			listed[record.ID] = record
		}

		return holds(listed)
	})

	return listed
}

func TestAProgramWaitingInATerminalWaitsOnTheOwnerEverywhere(t *testing.T) {
	t.Parallel()

	r, _ := serveAlerting(t, records(t))
	list := activityList{r.Watch("activity.watch", params{})}
	term := newID()
	root, mirror := "terminal/"+term, "terminal/"+term+"/mirror"

	r.Call("terminals.start", params{"id": term, "folder": t.TempDir(), "chat": chat.String(), "columns": 80, "rows": 24}).AssertOK()
	r.Call("terminals.write", params{"id": term, "data": script(t,
		status("state=blocked:id=mirror:server="+thisServer)+
			status("state=blocked:kind=question:app=deploy:msg="+b64("Which region?"))+
			"read answer\necho \"got:$answer\"\n"+
			status("state=done:app=deploy:msg="+b64("Deployed")),
	)}).AssertOK()

	asked := list.until(t, func(listed map[string]activity.Record) bool {
		if _, ok := listed[mirror]; ok {
			t.Errorf("a Nyte client's report about this server is listed as %+v", listed[mirror])
		}

		return listed[root].State == activity.StateBlocked
	})[root]

	if asked.App != "terminal" || asked.Kind != activity.KindQuestion || asked.Title != "deploy" || asked.Msg != "Which region?" || asked.Chat == nil || *asked.Chat != chat {
		t.Errorf("the waiting program is listed as %+v, want a terminal question from deploy in the terminal's chat", asked)
	}

	r.Call("activity.act", params{"id": root, "text": "eu-west"}).AssertOK()

	done := list.until(t, func(listed map[string]activity.Record) bool { return listed[root].State == activity.StateDone })[root]
	if done.Msg != "Deployed" {
		t.Errorf("the finished program is listed as %+v, want done with its message", done)
	}

	if out := r.Call("terminals.read", params{"id": term}).Decode[terminals.Output](""); !strings.Contains(out.Data, "got:eu-west") {
		t.Errorf("the terminal shows %q, want the owner's answer typed into the program", out.Data)
	}

	r.Call("terminals.write", params{"id": term, "data": "\r"}).AssertOK()

	list.until(t, func(listed map[string]activity.Record) bool { _, shown := listed[root]; return !shown })
}

func TestAWaitEndsWithItsProgram(t *testing.T) {
	t.Parallel()

	r, _ := serveAlerting(t, records(t))
	list := activityList{r.Watch("activity.watch", params{})}
	term := newID()
	root := "terminal/" + term

	r.Call("terminals.start", params{"id": term, "folder": t.TempDir(), "columns": 80, "rows": 24}).AssertOK()
	r.Call("terminals.write", params{"id": term, "data": script(t, status("state=blocked:kind=permission")+"read answer\n")}).AssertOK()

	if got := list.until(t, func(listed map[string]activity.Record) bool { return listed[root].State == activity.StateBlocked })[root]; got.Title != "Terminal" || got.Chat != nil {
		t.Errorf("a program that names nothing is listed as %+v, want it titled Terminal with no chat", got)
	}

	t.Logf("%q", r.Call("terminals.read", params{"id": term}).Decode[terminals.Output]("").Data)
	r.Call("terminals.write", params{"id": term, "data": "\r"}).AssertOK()

	list.until(t, func(listed map[string]activity.Record) bool { _, shown := listed[root]; return !shown })
}

const resumeWrap = `args=$(for a in "$@"; do printf '%s' "$a" | base64 | tr -d '\n'; echo; done | paste -sd, -)
body=$(printf 'pid=%s:time=%s:argv=%s' "$$" "$(date +%s)" "$args")
mac=$(printf '%s:%s' "$body" "$OSC7577_TOKEN" | { sha256sum 2>/dev/null || shasum -a 256; } | cut -c1-64)
printf '\033]7577;%s:mac=%s\033\\' "$body" "$mac"
unset OSC7577_TOKEN
exec "$@"
`

func TestAProgramThatSaysHowToResumeItIsResumed(t *testing.T) {
	t.Parallel()

	folder, err := filepath.EvalSymlinks(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}

	wrap := filepath.Join(t.TempDir(), "resume-wrap")
	if err = os.WriteFile(wrap, []byte(resumeWrap), 0o600); err != nil {
		t.Fatal(err)
	}

	path := storetest.Database(t)
	first, terms := serveAlerting(t, recordsAt(t, path))
	term := newID()
	want := []string{"codex", "--reported", "it's $HOME"}

	first.Call("terminals.start", params{"id": term, "folder": t.TempDir(), "columns": 80, "rows": 24}).AssertOK()
	first.Call("terminals.write", params{"id": term, "data": "cd '" + folder + "' && sh '" + wrap + "' codex --reported \"it's \\$HOME\"\r"}).AssertOK()
	watch(first).seen(t, "the reported command", term, ^terminals.Cursor(0), func(listed terminals.Terminal, _ bool) bool { return slices.Equal(listed.Resume, want) })

	if err := terms.Close(); err != nil {
		t.Fatal(err)
	}

	second := serve(t, crash(t, path))
	listed := second.First("terminals.watch", params{}).Decode[terminals.Listed]("").Terminals

	if len(listed) != 1 || listed[0].Exit != nil || !slices.Equal(listed[0].Resume, want) {
		t.Fatalf("after the server stopped and started, the terminal is %+v, want it running again to resume %q", listed, want)
	}

	resuming := []byte("agent in " + folder + ": codex --reported it's $HOME")
	resumed := connect(t, second, term, "phone", "iPhone", listed[0].Epoch, 0)
	resumed.until("the program resumed, each argument as it was", func() bool { return bytes.Contains(resumed.out, resuming) })

	list := watch(second)
	list.seen(t, "the program running again", term, ^terminals.Cursor(0), func(listed terminals.Terminal, _ bool) bool {
		if !slices.Equal(listed.Resume, want) {
			t.Fatalf("the resumed program hasn't said yet how to resume it, and the terminal lists %q; want the command that resumed it, %q", listed.Resume, want)
		}
		return listed.Busy
	})
	second.Call("terminals.write", params{"id": term, "data": "\x04"}).AssertOK()
	list.seen(t, "the command gone with its program", term, ^terminals.Cursor(0), func(listed terminals.Terminal, _ bool) bool { return !listed.Busy && listed.Resume == nil })
}

func TestAResumeCommandGoesWithItsProgram(t *testing.T) {
	t.Parallel()

	wrap := filepath.Join(t.TempDir(), "resume-wrap")
	if err := os.WriteFile(wrap, []byte(resumeWrap), 0o600); err != nil {
		t.Fatal(err)
	}

	r := serve(t, records(t))
	list := watch(r)
	term := newID()

	r.Call("terminals.start", params{"id": term, "folder": t.TempDir(), "columns": 80, "rows": 24}).AssertOK()
	r.Call("terminals.write", params{"id": term, "data": "sh '" + wrap + "' codex --reported\r"}).AssertOK()
	list.seen(t, "the reported command", term, ^terminals.Cursor(0), func(listed terminals.Terminal, _ bool) bool { return listed.Resume != nil })

	r.Call("terminals.write", params{"id": term, "data": "\x04"}).AssertOK()
	list.seen(t, "the command gone with its program", term, ^terminals.Cursor(0), func(listed terminals.Terminal, _ bool) bool { return !listed.Busy && listed.Resume == nil })
}
