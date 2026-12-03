package broker_test

import (
	"context"
	"encoding/json/jsontext"
	"encoding/json/v2"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"syscall"
	"testing"
	"uuid"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/app"
	"github.com/interfaces-lab/nyte/server/supervisor"
)

var (
	owner  = api.Owner{Transport: api.TransportUnix}
	engine = api.Engine{}
)

type params = map[string]any

// The broker's shell tool starts this test binary again to watch each command.
func TestMain(m *testing.M) {
	if code, ok := supervisor.Watcher(os.Args[1:]); ok {
		os.Exit(code)
	}

	os.Exit(m.Run())
}

type run struct {
	ID     string `json:"id"`
	Status string `json:"status"`
}

type result struct {
	Entry struct {
		Message struct {
			Parts []struct {
				Text string `json:"text"`
			} `json:"parts"`
			Call    string `json:"call"`
			Name    string `json:"name"`
			Outcome string `json:"outcome"`
		} `json:"message"`
	} `json:"entry"`
}

type turn struct {
	t     *testing.T
	api   *api.Registry
	chat  string
	run   string
	letGo context.CancelFunc
}

func (r result) text() string {
	if len(r.Entry.Message.Parts) == 0 {
		return ""
	}

	return r.Entry.Message.Parts[0].Text
}

func ask[R any](t *turn, caller api.Caller, method string, input params) (R, *api.Error) {
	t.t.Helper()

	var decoded R

	encoded, err := json.Marshal(input)
	if err != nil {
		t.t.Fatal(err)
	}

	answer, err := t.api.Call(context.Background(), caller, method, encoded, func(jsontext.Value) error { return nil })
	if refused, ok := errors.AsType[*api.Error](err); ok {
		return decoded, refused
	}

	if err == nil {
		err = json.Unmarshal(answer, &decoded)
	}

	if err != nil {
		t.t.Fatalf("%s: %v", method, err)
	}

	return decoded, nil
}

func must[R any](t *turn, caller api.Caller, method string, input params) R {
	t.t.Helper()

	answer, refused := ask[R](t, caller, method, input)
	if refused != nil {
		t.t.Fatalf("%s was refused: %s", method, refused.Message)
	}

	return answer
}

func follow[E any](t *turn, caller api.Caller, method string, input params) (<-chan E, context.CancelFunc) {
	t.t.Helper()

	encoded, err := json.Marshal(input)
	if err != nil {
		t.t.Fatal(err)
	}

	ctx, cancel := context.WithCancel(context.Background())
	events := make(chan E)
	ended := make(chan struct{})

	go func() {
		defer close(ended)
		defer close(events)

		_, _ = t.api.Call(ctx, caller, method, encoded, func(event jsontext.Value) error {
			var decoded E

			if err := json.Unmarshal(event, &decoded); err != nil {
				return err
			}

			select {
			case events <- decoded:
				return nil
			case <-ctx.Done():
				return ctx.Err()
			}
		})
	}()

	t.t.Cleanup(func() {
		cancel()
		<-ended
	})

	return events, cancel
}

func request() string {
	return "request_" + uuid.NewV7().String()
}

func calling(t *testing.T, tool string, input params) *turn {
	t.Helper()

	server, err := app.New(t.Context(), app.Options{Version: "test", Build: "test", Database: filepath.Join(t.TempDir(), "nyte.db"), Stop: func() {}})
	if err != nil {
		t.Fatal(err)
	}

	t.Cleanup(func() { _ = server.Close() })

	made := &turn{t: t, api: server.API}

	made.chat = must[struct {
		Chat struct {
			ID string `json:"id"`
		} `json:"chat"`
	}](made, owner, "chats.create", params{"request": request()}).Chat.ID

	must[struct{}](made, owner, "chats.send", params{"chat": made.chat, "request": request(), "text": "go"})

	claimed, letGo := follow[struct {
		Run run `json:"run"`
	}](made, engine, "runs.claim", params{"wait": true})

	made.run, made.letGo = (<-claimed).Run.ID, letGo

	must[struct{}](made, engine, "runs.append", params{"run": made.run, "request": request(), "parts": []params{
		{"type": "tool_call", "id": "c1", "name": tool, "input": input},
	}})

	return made
}

func TestToolsCall(t *testing.T) {
	t.Parallel()

	folder, err := filepath.EvalSymlinks(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}

	cases := []struct {
		name    string
		tool    string
		input   params
		refused api.Code
		outcome string
		says    string
	}{
		{name: "a command's output is the result", tool: "shell", input: params{"command": "echo out; echo err >&2"}, outcome: "ok", says: "out\nerr\n"},
		{name: "a command runs in the folder given", tool: "shell", input: params{"command": "pwd", "cwd": folder}, outcome: "ok", says: folder + "\n"},
		{name: "a command that prints nothing has an empty result", tool: "shell", input: params{"command": "true"}, outcome: "ok"},
		{name: "a command that exits with a failure is an error", tool: "shell", input: params{"command": "echo no; exit 3"}, outcome: "error", says: "no\nExit code 3."},
		{name: "output that isn't text is still saved", tool: "shell", input: params{"command": `printf 'a\377b'`}, outcome: "ok", says: "a\uFFFDb"},
		{name: "input the tool doesn't accept is an error result", tool: "shell", input: params{"cmd": "echo hi"}, outcome: "error", says: "The input doesn't fit shell"},
		{name: "a relative folder is an error result", tool: "shell", input: params{"command": "pwd", "cwd": "src"}, outcome: "error", says: "absolute path"},
		{name: "a tool the server doesn't run is refused and stays open", tool: "search", input: params{}, refused: api.CodeNotFound},
	}

	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			t.Parallel()

			made := calling(t, c.tool, c.input)

			if _, other := ask[result](made, api.Engine{Connection: 7}, "tools.call", params{"run": made.run, "call": "c1"}); other == nil || other.Code != api.CodeDenied {
				t.Errorf("tools.call from a connection that doesn't hold the run answered %v, want denied", other)
			}

			got, refused := ask[result](made, engine, "tools.call", params{"run": made.run, "call": "c1"})

			if c.refused != "" {
				if refused == nil || refused.Code != c.refused {
					t.Errorf("tools.call answered %v, want %s", refused, c.refused)
				}

				if _, own := ask[result](made, engine, "runs.result", params{"run": made.run, "request": request(), "call": "c1", "text": "found"}); own != nil {
					t.Errorf("the engine couldn't record its own result afterwards: %s", own.Message)
				}

				return
			}

			message := got.Entry.Message

			if refused != nil || message.Call != "c1" || message.Name != c.tool || message.Outcome != c.outcome || !strings.Contains(got.text(), c.says) || (c.says == "" && len(message.Parts) != 0) {
				t.Errorf("tools.call answered %+v (%q), %v; want %s saying %q", message, got.text(), refused, c.outcome, c.says)
			}

			if _, again := ask[result](made, engine, "tools.call", params{"run": made.run, "call": "c1"}); again == nil || again.Code != api.CodeConflict {
				t.Errorf("running the same call again answered %v, want conflict", again)
			}
		})
	}
}

func TestEndingARunEndsItsToolsProcesses(t *testing.T) {
	t.Parallel()

	cases := []struct {
		name    string
		prepare string
		end     func(*turn)
		final   string
		fenced  bool
	}{
		{
			name:  "runs.stop",
			end:   func(made *turn) { _, _ = ask[struct{}](made, owner, "runs.stop", params{"chat": made.chat}) },
			final: "stopped",
		},
		{
			name:    "runs.stop on a command that ignores SIGTERM, which reads stopping until it is killed",
			prepare: "trap '' TERM; ",
			end:     func(made *turn) { _, _ = ask[struct{}](made, owner, "runs.stop", params{"chat": made.chat}) },
			final:   "stopped",
			fenced:  true,
		},
		{
			name: "runs.finish with an error",
			end: func(made *turn) {
				_, _ = ask[struct{}](made, engine, "runs.finish", params{"run": made.run, "error": "the model refused"})
			},
			final: "failed",
		},
		{
			name:  "the engine letting go of its claim",
			end:   func(made *turn) { made.letGo() },
			final: "failed",
		},
	}

	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			t.Parallel()

			hold := filepath.Join(t.TempDir(), "hold")

			if err := syscall.Mkfifo(hold, 0o600); err != nil {
				t.Fatal(err)
			}

			made := calling(t, "shell", params{"command": c.prepare + "sleep 600 > '" + hold + "' & wait"})
			frames, _ := follow[struct {
				Runs []run `json:"runs"`
			}](made, owner, "chats.watch", params{"chat": made.chat})

			called := make(chan result, 1)

			go func() {
				got, _ := ask[result](made, engine, "tools.call", params{"run": made.run, "call": "c1"})
				called <- got
			}()

			// Opening the pipe returns once the background process has opened
			// its end, which is the command having started. That process then
			// holds the pipe open for as long as it lives.
			child, err := os.Open(hold)
			if err != nil {
				t.Fatal(err)
			}

			defer func() { _ = child.Close() }()

			if _, own := ask[result](made, engine, "runs.result", params{"run": made.run, "request": request(), "call": "c1", "text": "mine"}); own == nil || own.Code != api.CodeConflict {
				t.Errorf("the engine's own result for a call the server is running answered %v, want conflict", own)
			}

			go c.end(made)

			sawStopping := false

			for status := ""; status != c.final; {
				frame, open := <-frames
				if !open {
					t.Fatalf("the watch ended before the run read %s", c.final)
				}

				if len(frame.Runs) == 0 || frame.Runs[0].Status == status {
					continue
				}

				status = frame.Runs[0].Status

				if !c.fenced || status != "stopping" {
					continue
				}

				sawStopping = true

				if _, late := ask[result](made, engine, "runs.append", params{"run": made.run, "request": request(), "parts": []params{{"type": "text", "text": "late"}}}); late == nil || late.Code != api.CodeEnded {
					t.Errorf("runs.append while stopping answered %v, want ended", late)
				}
			}

			if c.fenced && !sawStopping {
				t.Errorf("the run never read stopping while its command was being killed")
			}

			if alive, err := held(child); alive || err != nil {
				t.Errorf("when the run read %s, the background process still held its output open (%v)", c.final, err)
			}

			if got := <-called; got.Entry.Message.Outcome != "error" || !strings.HasSuffix(got.text(), "Stopped before it finished.") {
				t.Errorf("tools.call answered %+v (%q), want an error saying it was stopped", got.Entry.Message, got.text())
			}
		})
	}
}

// held reports whether any process still has the pipe open for writing,
// without waiting for one to close it.
func held(pipe *os.File) (bool, error) {
	fd := int(pipe.Fd())

	if err := syscall.SetNonblock(fd, true); err != nil {
		return false, err
	}

	for {
		n, err := syscall.Read(fd, make([]byte, 1))

		switch {
		case errors.Is(err, syscall.EINTR):
			continue
		case errors.Is(err, syscall.EAGAIN):
			return true, nil
		default:
			return n > 0, err
		}
	}
}
