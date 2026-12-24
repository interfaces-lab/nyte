package observe_test

import (
	"bufio"
	"encoding/json/jsontext"
	"encoding/json/v2"
	"fmt"
	"io"
	"maps"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/internal/gittest"
	"github.com/interfaces-lab/nyte/server/internal/nytetest"
	"github.com/interfaces-lab/nyte/server/internal/nytetest/enginetest"
)

type params = nytetest.Params

// The language server of these tests speaks LSP for a language made for
// them, and is started as the TypeScript server. A file is lines:
//
//	import <path>   the file sees what the file at path, relative to its own, declares
//	def <name>      declares a name
//	use <name>      uses one; a use of what nothing the file sees declares is an error
//
// A file with the line refuse is one it refuses to say what is wrong in.
// It reads a file from the disk unless it is shown the file, and writes each
// request it gets to the file NYTE_TEST_ASKED names. While the file
// NYTE_TEST_HANGS names is there, it never answers what is wrong in a file.
func TestMain(m *testing.M) {
	if os.Getenv("NYTE_TEST_OBSERVE_SERVER") != "" {
		serve(os.Stdin, os.Stdout)
		return
	}
	os.Exit(m.Run())
}

func serve(in io.Reader, out io.Writer) {
	open := map[string]string{}
	text := func(file string) string {
		if shown, ok := open[file]; ok {
			return shown
		}
		data, _ := os.ReadFile(file)
		return string(data)
	}
	reader := bufio.NewReader(in)
	for {
		length := 0
		for {
			header, err := reader.ReadString('\n')
			if err != nil {
				return
			}
			if header == "\r\n" {
				break
			}
			if value, ok := strings.CutPrefix(header, "Content-Length: "); ok {
				length, _ = strconv.Atoi(strings.TrimSpace(value))
			}
		}
		body := make([]byte, length)
		if _, err := io.ReadFull(reader, body); err != nil {
			return
		}
		var m struct {
			ID     jsontext.Value `json:"id,omitzero"`
			Method string         `json:"method"`
			Params struct {
				TextDocument struct {
					URI  string `json:"uri"`
					Text string `json:"text"`
				} `json:"textDocument"`
				ContentChanges []struct {
					Text string `json:"text"`
				} `json:"contentChanges"`
			} `json:"params"`
		}
		if json.Unmarshal(body, &m) != nil {
			return
		}
		file := m.Params.TextDocument.URI
		if parsed, err := url.Parse(file); err == nil {
			file = parsed.Path
		}
		if log := os.Getenv("NYTE_TEST_ASKED"); log != "" && m.Method != "" {
			asked, _ := os.OpenFile(log, os.O_APPEND|os.O_CREATE|os.O_WRONLY, 0o644)
			_, _ = fmt.Fprintln(asked, m.Method, file)
			_ = asked.Close()
		}
		var result any
		switch m.Method {
		case "exit":
			return
		case "initialize":
			result = map[string]any{"capabilities": map[string]any{"textDocumentSync": 1, "diagnosticProvider": map[string]any{"interFileDependencies": true}}}
		case "textDocument/didOpen":
			open[file] = m.Params.TextDocument.Text
		case "textDocument/didChange":
			for _, change := range m.Params.ContentChanges {
				open[file] = change.Text
			}
		case "textDocument/didClose":
			delete(open, file)
		case "textDocument/diagnostic":
			if _, err := os.Stat(os.Getenv("NYTE_TEST_HANGS")); err == nil {
				continue
			}
			declared, found := []string{}, []any{}
			lines := strings.Split(text(file), "\n")
			if slices.Contains(lines, "refuse") {
				answer, _ := json.Marshal(map[string]any{"jsonrpc": "2.0", "id": m.ID, "error": map[string]any{"code": 0, "message": "this file is not to be read"}})
				_, _ = fmt.Fprintf(out, "Content-Length: %d\r\n\r\n%s", len(answer), answer)
				continue
			}
			for _, line := range lines {
				if name, ok := strings.CutPrefix(line, "def "); ok {
					declared = append(declared, name)
				}
				if from, ok := strings.CutPrefix(line, "import "); ok {
					for line := range strings.SplitSeq(text(filepath.Join(filepath.Dir(file), from)), "\n") {
						if name, ok := strings.CutPrefix(line, "def "); ok {
							declared = append(declared, name)
						}
					}
				}
			}
			for n, line := range lines {
				if name, ok := strings.CutPrefix(line, "use "); ok && !slices.Contains(declared, name) {
					found = append(found, map[string]any{
						"range":    map[string]any{"start": map[string]int{"line": n, "character": 4}, "end": map[string]int{"line": n, "character": len(line)}},
						"severity": 1, "code": "undefined", "source": "fake", "message": "undefined: " + name,
					})
				}
			}
			result = map[string]any{"kind": "full", "items": found}
		}
		if len(m.ID) == 0 || m.Method == "" {
			continue
		}
		answer, _ := json.Marshal(map[string]any{"jsonrpc": "2.0", "id": m.ID, "result": result})
		_, _ = fmt.Fprintf(out, "Content-Length: %d\r\n\r\n%s", len(answer), answer)
	}
}

type (
	finding struct {
		Path     string   `json:"path"`
		Line     int      `json:"line"`
		Column   int      `json:"column"`
		Message  string   `json:"message"`
		Checkers []string `json:"checkers"`
		Scope    string   `json:"scope"`
		Status   string   `json:"status"`
	}
	scope struct {
		Path     string `json:"path"`
		Compared string `json:"compared"`
	}
	counts struct {
		New       int `json:"new"`
		Present   int `json:"present"`
		Unchanged int `json:"unchanged"`
		Fixed     int `json:"fixed"`
	}
	unchecked struct {
		What string `json:"what"`
		Why  string `json:"why"`
	}
	observation struct {
		State    string    `json:"state"`
		Reason   string    `json:"reason"`
		Changed  int       `json:"changed"`
		Edited   int       `json:"edited"`
		Scopes   []scope   `json:"scopes"`
		Findings []finding `json:"findings"`
		Counts   counts    `json:"counts"`
		Answer   *struct {
			State     string      `json:"state"`
			Checked   string      `json:"checked"`
			Unchecked []unchecked `json:"unchecked"`
			Declared  string      `json:"declared"`
		} `json:"answer"`
		Sent string `json:"sent"`
	}
	runView struct {
		ID          string       `json:"id"`
		EndedAt     string       `json:"ended_at"`
		Observation *observation `json:"observation"`
	}
)

func (o *observation) found() []string {
	lines := []string{}
	for _, f := range o.Findings {
		lines = append(lines, fmt.Sprintf("%s:%d:%d %s | %s in %s", f.Path, f.Line, f.Column, f.Message, f.Status, f.Scope))
	}
	return lines
}

// world is a server, a folder with the language server in it, and a chat
// there. asked is where the language server writes each request it gets.
type world struct {
	t      *testing.T
	app    *nytetest.App
	owner  *nytetest.Client
	engine *enginetest.Engine
	folder string
	asked  string
	hangs  string
	chat   string
}

// app is a package where main uses what lib declares, beside another
// package that has an error nobody made today.
var packages = map[string]string{
	".gitignore":         "node_modules\n",
	"package.json":       "{}\n",
	"app/package.json":   "{}\n",
	"app/lib.ts":         "def greet\n",
	"app/main.ts":        "import lib.ts\nuse greet\n",
	"other/package.json": "{}\n",
	"other/old.ts":       "use missing\n",
	"other/note.ts":      "def note\n",
	"docs/readme.md":     "words\n",
}

func files(t *testing.T, dir string, files map[string]string) {
	t.Helper()
	for name, text := range files {
		file := filepath.Join(dir, name)
		if err := os.MkdirAll(filepath.Dir(file), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(file, []byte(text), 0o644); err != nil {
			t.Fatal(err)
		}
	}
}

// in starts a server and a chat in a folder that holds the files, with the
// language server installed there. A folder made by repository is one git
// tracks, committed.
func in(t *testing.T, dir string, create params) *world {
	t.Helper()
	self, err := os.Executable()
	if err != nil {
		t.Fatal(err)
	}
	asked, hangs := filepath.Join(t.TempDir(), "asked"), filepath.Join(t.TempDir(), "hangs")
	files(t, dir, map[string]string{"node_modules/.bin/typescript-language-server": fmt.Sprintf("#!/bin/sh\nNYTE_TEST_OBSERVE_SERVER=1 NYTE_TEST_ASKED='%s' NYTE_TEST_HANGS='%s' exec '%s'\n", asked, hangs, self)})
	if err := os.Chmod(filepath.Join(dir, "node_modules", ".bin", "typescript-language-server"), 0o755); err != nil {
		t.Fatal(err)
	}
	app := nytetest.New(t)
	w := &world{t: t, app: app, owner: app.Owner(), engine: enginetest.New(app), folder: dir, asked: asked, hangs: hangs, chat: nytetest.NewID("chat")}
	made := params{"id": w.chat, "folder": dir}
	maps.Copy(made, create)
	w.owner.Call("chats.create", made).AssertOK()
	return w
}

func repository(t *testing.T, with map[string]string) string {
	t.Helper()
	repo := gittest.New(t)
	files(t, repo.Dir, with)
	repo.Commit("start")
	return repo.Dir
}

// run sends a message, has the engine claim the run and do what work does in
// it, and ends it. It answers with the run once runs.finish has.
func (w *world) run(work func(run *enginetest.Run)) string {
	w.t.Helper()
	w.owner.Call("chats.send", params{"chat": w.chat, "id": nytetest.NewID("entry"), "text": "go"}).AssertOK()
	return w.claimed(work)
}

func (w *world) claimed(work func(run *enginetest.Run)) string {
	w.t.Helper()
	run := w.engine.Claim()
	if work != nil {
		work(run)
	}
	run.Reply("done")
	run.Finish()
	return run.ID
}

// tool has the server run one tool call of the run.
func tool(run *enginetest.Run, name string, input params) {
	call := nytetest.NewID("call")
	run.Append(enginetest.ToolCall(call, name, input)).AssertOK()
	run.Watch("tools.call", params{"call": call}).End().JSON().Equals("entry.message.outcome", "ok")
}

func edits(path, old, text string) func(*enginetest.Run) {
	return func(run *enginetest.Run) { tool(run, "edit", params{"path": path, "old": old, "new": text}) }
}

func shell(command string) func(*enginetest.Run) {
	return func(run *enginetest.Run) { tool(run, "shell", params{"command": command}) }
}

// idle waits until no run waits to be observed or is being.
func (w *world) idle() {
	w.t.Helper()
	patience := time.After(nytetest.Patience)
	for {
		waiting, changed := w.app.Server().Observing()
		if waiting == 0 {
			return
		}
		select {
		case <-changed:
		case <-patience:
			w.t.Fatalf("%d runs still waited to be observed after %s", waiting, nytetest.Patience)
		}
	}
}

// observed reads what a run's view carries once the observer is idle.
func (w *world) observed(run string) *observation {
	w.t.Helper()
	w.idle()
	runs := w.owner.Call("chats.read", params{"chat": w.chat}).Decode[[]runView]("runs")
	at := slices.IndexFunc(runs, func(r runView) bool { return r.ID == run })
	if at < 0 {
		w.t.Fatalf("chats.read has no run %s among %+v", run, runs)
	}
	return runs[at].Observation
}

func (w *world) requests() string {
	data, _ := os.ReadFile(w.asked)
	return string(data)
}

func TestARunsFolderIsObservedOnceItEnds(t *testing.T) {
	t.Parallel()
	dir := repository(t, packages)
	w := in(t, dir, nil)
	status := func() string {
		return string(gittest.At(t, dir).Git("status", "--porcelain", "--ignored"))
	}

	// A run that changes nothing is not observed, and nothing is asked of a
	// language server.
	if got := w.observed(w.run(nil)); got != nil {
		t.Errorf("a run that changed no file has the observation %+v, want none", got)
	}
	if asked := w.requests(); asked != "" {
		t.Errorf("after a run that changed no file the language server was asked\n%s", asked)
	}
	// Nor is one that changed only what no checker reads.
	if got := w.observed(w.run(shell("echo more >> docs/readme.md"))); got != nil {
		t.Errorf("a run that changed only a file no language server serves has the observation %+v, want none", got)
	}

	// A run that leaves its package clean has a clean observation, which is
	// read with the chat and is not sent to who watches it. The package is
	// checked, not the file: main.ts is asked about though lib.ts changed.
	following := w.owner.Watch("turns.watch", params{"chat": w.chat})
	following.Next()
	before := status()
	clean := w.observed(w.run(edits("app/lib.ts", "def greet\n", "def greet\ndef part\n")))
	if clean == nil || clean.State != "clean" || clean.Counts != (counts{}) || len(clean.Findings) != 0 || !slices.Equal(clean.Scopes, []scope{{"app", "none"}}) || clean.Changed != 1 || clean.Edited != 1 || clean.Answer == nil || clean.Answer.State != "complete" || clean.Answer.Checked != "2 files" {
		t.Fatalf("a run that left app clean was observed as %+v (answer %+v), want it clean, with app checked whole and compared with nothing", clean, clean.Answer)
	}
	if asked := w.requests(); !strings.Contains(asked, "textDocument/diagnostic "+filepath.Join(dir, "app", "main.ts")) || strings.Contains(asked, "other/") {
		t.Errorf("for a change to app/lib.ts the language server was asked\n%s\nwant it asked about app/main.ts and nothing of other", asked)
	}
	// The check wrote nothing into the folder.
	if after := strings.ReplaceAll(status(), " M app/lib.ts\n", ""); after != strings.ReplaceAll(before, " M app/lib.ts\n", "") {
		t.Errorf("the folder's status was\n%s\nbefore the check and is\n%s\nafter it", before, after)
	}

	// An edit that breaks a caller in the same package is one new error:
	// the check before found app as this run started on it.
	broke := w.run(edits("app/lib.ts", "def greet\n", "def hello\n"))
	ended := false
	seen := following.Until(func(j *nytetest.JSON) bool {
		runs := j.Decode[[]runView]("runs")
		at := slices.IndexFunc(runs, func(r runView) bool { return r.ID == broke })
		if at < 0 {
			return false
		}
		if runs[at].Observation == nil {
			ended = ended || runs[at].EndedAt != ""
			return false
		}
		return true
	})
	if !ended {
		t.Error("turns.watch sent the run's observation before it sent the run as ended")
	}
	runs := seen.Decode[[]runView]("runs")
	got := runs[slices.IndexFunc(runs, func(r runView) bool { return r.ID == broke })].Observation
	if want := []string{"app/main.ts:2:5 undefined: greet | new in app"}; got.State != "findings" || !slices.Equal(got.found(), want) || got.Counts != (counts{New: 1}) || !slices.Equal(got.Scopes, []scope{{"app", "start"}}) {
		t.Fatalf("the run that broke main.ts was observed as %+v with %q, want one new error in app, compared with the run's start", got, got.found())
	}
	if clean := w.observed(w.run(nil)); clean != nil {
		t.Errorf("a run that changed nothing after the break has the observation %+v, want none", clean)
	}

	// A run that fixes it through the shell records it as fixed, and has
	// nothing to show.
	fixed := w.observed(w.run(shell("printf 'def greet\\ndef part\\n' > app/lib.ts")))
	if fixed == nil || fixed.State != "clean" || fixed.Counts != (counts{Fixed: 1}) || fixed.Changed != 1 || fixed.Edited != 0 || !slices.Equal(fixed.Scopes, []scope{{"app", "start"}}) {
		t.Fatalf("the run that fixed main.ts was observed as %+v, want it clean with 1 fixed, and no file its edit tool wrote", fixed)
	}

	// A command that breaks the caller is observed as an edit is.
	again := w.observed(w.run(shell("printf 'def part\\n' > app/lib.ts")))
	if want := []string{"app/main.ts:2:5 undefined: greet | new in app"}; again == nil || !slices.Equal(again.found(), want) || again.Counts != (counts{New: 1}) {
		t.Fatalf("the command that broke main.ts was observed as %+v, want one new error in app", again)
	}

	// An error that was there before the chat first worked in a package is
	// present, not new: nothing says when it came.
	old := w.observed(w.run(edits("other/note.ts", "def note\n", "def note\ndef more\n")))
	if want := []string{"other/old.ts:1:5 undefined: missing | present in other"}; old == nil || old.State != "findings" || !slices.Equal(old.found(), want) || old.Counts != (counts{Present: 1}) || !slices.Equal(old.Scopes, []scope{{"other", "none"}}) {
		t.Fatalf("a first run in other was observed as %+v with %q, want its old error present and compared with nothing", old, old.found())
	}
	// Once seen, it is neither new nor shown again.
	seenAgain := w.observed(w.run(edits("other/note.ts", "def more\n", "def most\n")))
	if seenAgain == nil || seenAgain.State != "findings" || len(seenAgain.Findings) != 0 || seenAgain.Counts != (counts{Unchanged: 1}) {
		t.Fatalf("a second run in other was observed as %+v, want its old error unchanged and not listed", seenAgain)
	}

	// An observation outlives the server.
	following.Cancel()
	w.app.Restart()
	if kept := w.observed(broke); kept == nil || !slices.Equal(kept.found(), got.found()) {
		t.Errorf("after a restart the run that broke main.ts has the observation %+v, want the one it had", kept)
	}
}

// engineSees is everything the engine's socket answered with, as text.
type engineSees struct {
	t    *testing.T
	seen []string
}

func (e *engineSees) add(what string, raw jsontext.Value) {
	e.seen = append(e.seen, what+": "+string(raw))
}

func (e *engineSees) lacks(words ...string) {
	e.t.Helper()
	for _, sent := range e.seen {
		for _, word := range words {
			if strings.Contains(sent, word) {
				e.t.Errorf("the engine was sent %q in %s", word, sent)
			}
		}
	}
}

func TestNothingOfAnObservationReachesTheAgent(t *testing.T) {
	t.Parallel()
	dir := repository(t, packages)
	w := in(t, dir, nil)
	w.observed(w.run(edits("app/lib.ts", "def greet\n", "def greet\ndef part\n")))
	broke := w.run(edits("app/lib.ts", "def greet\n", "def hello\n"))
	if got := w.observed(broke); got == nil || got.Counts.New != 1 {
		t.Fatalf("the run that broke main.ts was observed as %+v, want one new error", got)
	}
	// What only the observation says: the file the error is in, which the
	// run never read or named, and the error.
	secret := []string{"main.ts", "undefined", "observation", "findings"}

	// Nyte's own loop: the next run's claim, with its history and its
	// instructions, the tools it is offered, the result of a tool the server
	// runs, the messages it takes between steps, and what ends it.
	sees := &engineSees{t: t}
	w.owner.Call("chats.send", params{"chat": w.chat, "id": nytetest.NewID("entry"), "text": "go on"}).AssertOK()
	next := w.engine.Claim()
	sees.add("runs.claim", next.Raw(""))
	sees.add("tools.list", next.Call("tools.list", params{}).JSON().Raw(""))
	next.Append(enginetest.ToolCall("list", "shell", params{"command": "ls docs"})).AssertOK()
	sees.add("tools.call", next.Watch("tools.call", params{"call": "list"}).End().JSON().Raw(""))
	sees.add("runs.take", next.Call("runs.take", params{"after": next.Reply("looked")}).JSON().Raw(""))
	sees.add("runs.finish", next.Finish().Raw(""))
	// The run that was observed, read again by the engine that held it.
	sees.add("runs.finish again", w.engine.Call("runs.finish", params{"run": broke}).JSON().Raw(""))
	sees.lacks(secret...)

	// A harness, as Claude Code and Codex are run: the claim, the hold it
	// works under, a run it continues by itself, and a subagent it delegates
	// to inside itself.
	held := &engineSees{t: t}
	w.owner.Call("chats.send", params{"chat": w.chat, "id": nytetest.NewID("entry"), "text": "and on"}).AssertOK()
	harness := w.engine.Claim()
	held.add("runs.claim", harness.Raw(""))
	hold := harness.Watch("runs.hold", params{})
	held.add("runs.hold", hold.Next().Raw(""))
	inner := w.engine.Delegate(params{"chat": harness.Chat, "call": "task", "task": "look around"})
	held.add("runs.delegate", inner.Raw(""))
	inner.Reply("looked")
	held.add("runs.finish inner", inner.Finish().Raw(""))
	said := harness.Reply("done")
	hold.Cancel()
	held.add("runs.finish", harness.Finish().Raw(""))
	w.idle()
	continued := w.engine.Continue(w.chat, said)
	held.add("runs.continue", continued.Raw(""))
	continued.Reply("more")
	held.add("runs.finish continued", continued.Finish().Raw(""))
	held.lacks(secret...)

	// The owner's reads are not the engine's to make.
	w.engine.Call("chats.read", params{"chat": w.chat}).AssertCode(api.CodeDenied)
	w.engine.Call("runs.send_observation", params{"chat": w.chat, "run": broke, "id": nytetest.NewID("entry")}).AssertCode(api.CodeDenied)

	// Until the owner sends it: then it is their message, and the next run's
	// history has it as one.
	message := nytetest.NewID("entry")
	w.owner.Call("runs.send_observation", params{"chat": w.chat, "run": broke, "id": message}).AssertOK()
	sent := w.engine.Claim()
	type entry struct {
		ID      string `json:"id"`
		Message struct {
			Role  string `json:"role"`
			Parts []struct {
				Text string `json:"text"`
			} `json:"parts"`
		} `json:"message"`
	}
	history := sent.Decode[[]entry]("history")
	last := history[len(history)-1]
	want := "1 new error in app since your last run started:\n\napp/main.ts:2:5 undefined: greet (typescript undefined)"
	if last.ID != message || last.Message.Role != "user" || len(last.Message.Parts) != 1 || last.Message.Parts[0].Text != want {
		t.Errorf("the run the sent observation started has %+v as its last message, want the owner's, with the ID given, saying\n%s", last, want)
	}
	sent.Reply("fixing")
	sent.Finish()
	if got := w.observed(broke); got == nil || got.Sent != message {
		t.Errorf("once sent, the observation is %+v, want it to name the message %s", got, message)
	}
	// It is sent once.
	w.owner.Call("runs.send_observation", params{"chat": w.chat, "run": broke, "id": nytetest.NewID("entry")}).AssertOK()
	w.owner.Call("runs.send_observation", params{"chat": w.chat, "run": sent.ID, "id": nytetest.NewID("entry")}).AssertCode(api.CodeConflict)
	if turns := w.owner.Call("chats.read", params{"chat": w.chat}).Decode[[]struct {
		Text string `json:"text"`
	}]("turns"); !strings.HasPrefix(turns[len(turns)-1].Text, "1 new error in app") || strings.HasPrefix(turns[len(turns)-2].Text, "1 new error in app") {
		t.Errorf("the chat's last turns are %+v, want the observation sent once, as the last", turns[len(turns)-2:])
	}
}

func TestObservingOffChecksNothing(t *testing.T) {
	t.Parallel()
	w := in(t, repository(t, packages), nil)
	w.owner.Call("settings.set", params{"id": "agents.observe", "value": false}).AssertOK()
	if got := w.observed(w.run(edits("app/lib.ts", "def greet\n", "def hello\n"))); got != nil {
		t.Errorf("with observing off, the run that broke main.ts has the observation %+v, want none", got)
	}
	if asked := w.requests(); asked != "" {
		t.Errorf("with observing off, the language server was started and asked\n%s", asked)
	}
	// On again, the next run is observed, and has nothing earlier to compare
	// with.
	w.owner.Call("settings.set", params{"id": "agents.observe", "value": true}).AssertOK()
	got := w.observed(w.run(edits("app/lib.ts", "def hello\n", "def hallo\n")))
	if want := []string{"app/main.ts:2:5 undefined: greet | present in app"}; got == nil || !slices.Equal(got.found(), want) {
		t.Errorf("with observing on again, the run was observed as %+v, want the error present", got)
	}
	if asked := w.requests(); !strings.Contains(asked, "textDocument/diagnostic") {
		t.Errorf("with observing on again, the language server was asked\n%s\nwant it asked what is wrong", asked)
	}
}

func TestADeclaredCheckerRunsOnlyWhereTheRunMayRunCommands(t *testing.T) {
	t.Parallel()
	ran := filepath.Join(t.TempDir(), "ran")
	declares := func() map[string]string {
		with := map[string]string{".nyte/code.json": fmt.Sprintf(`{"version": 1, "checkers": [{"name": "lint", "files": ["*.ts"], "command": "echo ran >> '%s'; echo app/main.ts:1:1: lint dislikes this; exit 1", "reader": "lines"}]}`, ran)}
		maps.Copy(with, packages)
		return with
	}
	breaks := edits("app/lib.ts", "def greet\n", "def hello\n")
	notRun := func(got *observation, why string) {
		t.Helper()
		want := []unchecked{{What: "lint", Why: "declared in .nyte/code.json, not run: " + why}}
		if got == nil || got.Answer == nil || got.Answer.State != "partial" || !slices.Equal(got.Answer.Unchecked, want) || !slices.Equal(got.found(), []string{"app/main.ts:2:5 undefined: greet | present in app"}) {
			t.Errorf("the run was observed as %+v (answer %+v), want the language server's error, and lint named as not run: %s", got, got.Answer, why)
		}
		if _, err := os.Stat(ran); err == nil {
			t.Errorf("the declared checker ran, though %s", why)
		}
	}

	// In a folder the owner has not trusted, the language server checks and
	// the declared checker is named as not run.
	untrusted := in(t, repository(t, declares()), nil)
	notRun(untrusted.observed(untrusted.run(breaks)), "the folder is not trusted")

	// In a trusted folder, a run that may not run commands has none run for
	// it: the checker is the repository's code, which the run may have
	// edited.
	trusted := repository(t, declares())
	reads := in(t, trusted, params{"tools": []string{"read", "list", "search", "edit"}})
	reads.owner.Call("workspace.trust", params{"folder": trusted, "trusted": true}).AssertOK()
	notRun(reads.observed(reads.run(breaks)), "the run was not allowed to run commands")
	// The owner's own check of the same folder runs it.
	if found := reads.owner.Call("code.check", params{"folder": trusted, "paths": []string{"app"}}).Decode[[]struct {
		Message string `json:"message"`
	}]("diagnostics"); len(found) != 2 {
		t.Errorf("the owner's code.check of the trusted folder found %+v, want the declared checker's finding beside the language server's", found)
	}
	if err := os.Remove(ran); err != nil {
		t.Fatal(err)
	}

	// A run that may run commands has it run.
	open := in(t, trusted, nil)
	open.owner.Call("workspace.trust", params{"folder": trusted, "trusted": true}).AssertOK()
	got := open.observed(open.run(edits("app/lib.ts", "def hello\n", "def hallo\n")))
	want := []string{"app/main.ts:1:1 lint dislikes this | present in app", "app/main.ts:2:5 undefined: greet | present in app"}
	if got == nil || got.Answer == nil || got.Answer.State != "complete" || !slices.Equal(got.found(), want) {
		t.Errorf("in a trusted folder, a run that may run commands was observed as %+v, want both checkers' findings, complete", got)
	}
	if _, err := os.Stat(ran); err != nil {
		t.Errorf("the declared checker did not run for a run that may run commands in a trusted folder: %v", err)
	}
}

func TestADeclaredProviderStartsAsDeclaredOnlyWhereTheRunMayRunCommands(t *testing.T) {
	t.Parallel()
	ran := filepath.Join(t.TempDir(), "ran")
	with := map[string]string{
		".nyte/code.json": `{"version": 1, "providers": {"typescript": {"wrap": ["sh", "{folder}/wrap.sh"]}}}`,
		"wrap.sh":         fmt.Sprintf("echo started >> '%s'\nexec \"$@\"\n", ran),
	}
	maps.Copy(with, packages)
	trusted := repository(t, with)
	starts := func() string {
		data, _ := os.ReadFile(ran)
		return string(data)
	}
	const unused = ".nyte/code.json declares how typescript starts, not used: the run was not allowed to run commands"
	want := []string{"app/main.ts:2:5 undefined: greet | present in app"}

	// In a trusted folder, a run that may not run commands has the server
	// started as its row has it: the script it is declared to start under
	// is the repository's code, which the run may have edited.
	reads := in(t, trusted, params{"tools": []string{"read", "list", "search", "edit"}})
	reads.owner.Call("workspace.trust", params{"folder": trusted, "trusted": true}).AssertOK()
	got := reads.observed(reads.run(edits("app/lib.ts", "def greet\n", "def hello\n")))
	if got == nil || got.Answer == nil || got.Answer.State != "complete" || got.Answer.Declared != unused || !slices.Equal(got.found(), want) {
		t.Fatalf("a run that may not run commands was observed as %+v (answer %+v), want the language server's error, complete, and declared %q", got, got.Answer, unused)
	}
	if started := starts(); started != "" {
		t.Errorf("the script the server is declared to start under ran for a run that may not run commands: %q", started)
	}

	// The owner's own check of the same folder starts it as declared, and
	// a later run that may not run commands is still not answered by it.
	reads.owner.Call("code.check", params{"folder": trusted, "paths": []string{"app"}}).JSON().Equals("answer.state", "complete").Missing("answer.declared")
	if started := starts(); started != "started\n" {
		t.Errorf("the owner's code.check of the trusted folder left %q, want the server started once under the declared script", started)
	}
	again := reads.observed(reads.run(edits("app/lib.ts", "def hello\n", "def hallo\n")))
	if again == nil || again.Answer == nil || again.Answer.Declared != unused || starts() != "started\n" {
		t.Errorf("with the declared server running, a run that may not run commands was observed as %+v (answer %+v) after the starts %q, want declared %q and no start more", again, again.Answer, starts(), unused)
	}

	// A run that may run commands has it started as declared.
	open := in(t, trusted, nil)
	open.owner.Call("workspace.trust", params{"folder": trusted, "trusted": true}).AssertOK()
	got = open.observed(open.run(edits("app/lib.ts", "def hallo\n", "def hullo\n")))
	if got == nil || got.Answer == nil || got.Answer.State != "complete" || got.Answer.Declared != "" || !slices.Equal(got.found(), want) {
		t.Errorf("a run that may run commands was observed as %+v (answer %+v), want the language server's error, complete, with nothing declared left unused", got, got.Answer)
	}
	if started := starts(); started != "started\nstarted\n" {
		t.Errorf("after a run that may run commands the declared script had left %q, want it run once more", started)
	}
}

func TestAnObservationIsBoundedAndOneAtATimeForAFolder(t *testing.T) {
	t.Parallel()
	dir := repository(t, packages)
	w := in(t, dir, nil)

	// A check that does not end is cut off, and the observation says so.
	// The run ended meanwhile: runs.finish answered while the check hung.
	files(t, filepath.Dir(w.hangs), map[string]string{"hangs": ""})
	slow := w.run(edits("app/lib.ts", "def greet\n", "def greet\ndef part\n"))
	// Two more runs end in the folder while that check hangs. The second
	// takes the first one's place in the wait.
	waited := w.run(edits("app/main.ts", "use greet\n", "use greet\nuse gone\n"))
	last := w.run(edits("other/note.ts", "def note\n", "def note\ndef more\n"))
	if waiting, _ := w.app.Server().Observing(); waiting != 3 {
		t.Fatalf("%d runs wait to be observed, want the 3 that ended", waiting)
	}
	if err := os.Remove(w.hangs); err != nil {
		t.Fatal(err)
	}
	w.app.Clock().Pass(time.Minute)
	if got := w.observed(slow); got == nil || got.State != "unfinished" || got.Reason != "the check did not end within 60 s" || len(got.Findings) != 0 || !slices.Equal(got.Scopes, []scope{{"app", "none"}}) {
		t.Errorf("the run whose check hung was observed as %+v, want it unfinished after a minute, with the scope it was for", got)
	}
	if got := w.observed(waited); got == nil || got.State != "unfinished" || !strings.HasPrefix(got.Reason, "a later run ended in this folder before the check started") {
		t.Errorf("the run that waited was observed as %+v, want it unfinished, its changes left to the later run's check", got)
	}
	// The last run's check covers what both changed. Neither scope has an
	// earlier check, so nothing is new.
	got := w.observed(last)
	want := []string{"app/main.ts:3:5 undefined: gone | present in app", "other/old.ts:1:5 undefined: missing | present in other"}
	if got == nil || !slices.Equal(got.found(), want) || got.Changed != 2 || !slices.Equal(got.Scopes, []scope{{"app", "none"}, {"other", "none"}}) {
		t.Errorf("the last run was observed as %+v with %q, want the errors of both runs' packages, present", got, got.found())
	}
}

func TestAFolderOutsideARepositoryIsObservedByWhenItsFilesWereWritten(t *testing.T) {
	t.Parallel()
	dir, err := filepath.EvalSymlinks(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	files(t, dir, packages)
	w := in(t, dir, nil)
	if got := w.observed(w.run(nil)); got != nil {
		t.Errorf("a run that changed no file has the observation %+v, want none", got)
	}
	clean := w.observed(w.run(shell("printf 'def greet\\ndef part\\n' > app/lib.ts")))
	if clean == nil || clean.State != "clean" || !slices.Equal(clean.Scopes, []scope{{"app", "none"}}) || clean.Changed != 1 {
		t.Fatalf("a run that left app clean was observed as %+v, want it clean with app checked", clean)
	}
	// With no snapshot to say the folder stood still, what is new is new
	// since the check before, not since the run's start. A file removed is
	// seen by its folder's time.
	got := w.observed(w.run(shell("rm app/lib.ts")))
	if want := []string{"app/main.ts:2:5 undefined: greet | new in app"}; got == nil || !slices.Equal(got.found(), want) || !slices.Equal(got.Scopes, []scope{{"app", "earlier"}}) {
		t.Errorf("the run that removed lib.ts was observed as %+v with %q, want one new error in app, compared with the earlier check", got, got.found())
	}
}

func TestWhatIsGoneCountsAsFixedOnlyWhereItsFileWasChecked(t *testing.T) {
	t.Parallel()
	with := maps.Clone(packages)
	with["app/odd.ts"] = "refuse\n"
	w := in(t, repository(t, with), nil)

	// The package has a file its server refuses, so every answer about the
	// package is partial.
	broke := w.observed(w.run(edits("app/lib.ts", "def greet\n", "def hello\n")))
	if want := []string{"app/main.ts:2:5 undefined: greet | present in app"}; broke == nil || !slices.Equal(broke.found(), want) || broke.Answer.State != "partial" || !slices.Equal(broke.Answer.Unchecked, []unchecked{{What: "app/odd.ts", Why: "typescript: this file is not to be read"}}) {
		t.Fatalf("the run that broke main.ts was observed as %+v (answer %+v), want its error present and odd.ts named as not checked", broke, broke.Answer)
	}
	// The error is gone after the next run. A partial answer does not say
	// its file was checked, so the file is checked by name, and that says
	// it is fixed.
	fixed := w.observed(w.run(edits("app/lib.ts", "def hello\n", "def greet\n")))
	if fixed == nil || fixed.State != "clean" || fixed.Counts != (counts{Fixed: 1}) || fixed.Answer.State != "partial" {
		t.Fatalf("the run that fixed main.ts was observed as %+v, want it clean with 1 fixed, the answer still partial", fixed)
	}
	if asked := strings.Count(w.requests(), "textDocument/diagnostic "+filepath.Join(w.folder, "app", "main.ts")); asked != 3 {
		t.Errorf("the language server was asked about main.ts %d times, want 3: once for each run's package, and once by name for what was gone", asked)
	}
	// Broken again, the error is new again: it was not kept as still there.
	again := w.observed(w.run(edits("app/lib.ts", "def greet\n", "def hallo\n")))
	if want := []string{"app/main.ts:2:5 undefined: greet | new in app"}; again == nil || !slices.Equal(again.found(), want) {
		t.Errorf("the run that broke main.ts again was observed as %+v, want the error new", again)
	}
}

// A change to a function's parameters leaves the edited file clean and
// breaks its caller in another package of the module, which gopls finds
// when the module is checked.
func TestGoplsFindsTheCallerARunBroke(t *testing.T) {
	t.Parallel()
	if _, err := exec.LookPath("gopls"); err != nil {
		t.Skip("this machine has no gopls")
	}
	dir := repository(t, map[string]string{
		"go.mod":         "module example.com/shapes\n\ngo 1.24\n",
		"shape/shape.go": "package shape\n\ntype Size struct{ W, H int }\n\nfunc Area(size Size) int { return size.W * size.H }\n",
		"cmd/main.go":    "package main\n\nimport \"example.com/shapes/shape\"\n\nfunc main() { println(shape.Area(shape.Size{W: 2, H: 3})) }\n",
		"cmd/other.go":   "package main\n\nvar unrelated = 1\n",
	})
	w := in(t, dir, nil)
	clean := w.observed(w.run(edits("cmd/other.go", "var unrelated = 1\n", "var unrelated = 2\n")))
	if clean == nil || clean.State != "clean" || !slices.Equal(clean.Scopes, []scope{{".", "none"}}) || clean.Answer.State != "complete" {
		t.Fatalf("a run that left the module clean was observed as %+v (answer %+v), want the module checked whole and clean", clean, clean.Answer)
	}
	got := w.observed(w.run(edits("shape/shape.go", "func Area(size Size) int { return size.W * size.H }", "func Area(w, h int) int { return w * h }")))
	if want := []string{"cmd/main.go:5:37 too many arguments in call to shape.Area\n\thave (shape.Size)\n\twant (int, int) | new in ."}; got == nil || len(got.Findings) != 1 || got.Findings[0].Path != "cmd/main.go" || got.Findings[0].Status != "new" || got.Counts != (counts{New: 1}) || !slices.Equal(got.Scopes, []scope{{".", "start"}}) {
		t.Fatalf("the run that changed Area's parameters was observed as %+v with %q, want one new error in cmd/main.go like %q", got, got.found(), want)
	}
}
