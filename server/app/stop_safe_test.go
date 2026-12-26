package app_test

import (
	"context"
	"os"
	"path/filepath"
	"runtime"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/internal/nytetest"
)

var ifSafe = params{"if_safe": true}

// unsaved opens the file name in folder as a document and changes its text to
// "unsaved", without saving it. It returns the file's absolute path.
func unsaved(t *testing.T, r *nytetest.App, folder, name string) string {
	t.Helper()

	if runtime.GOOS != "darwin" {
		t.Skip("following a folder needs the file events of macOS")
	}

	path := filepath.Join(folder, name)
	if err := os.WriteFile(path, []byte("saved"), 0o600); err != nil {
		t.Fatal(err)
	}
	r.Owner().Call("documents.change", params{"folder": folder, "path": name, "version": 1, "changes": []params{{"text": "unsaved"}}}).AssertOK()

	return path
}

func startSleep(t *testing.T, r *nytetest.App) string {
	t.Helper()

	term := nytetest.NewID("term")
	r.Owner().Call("terminals.start", params{"id": term, "folder": t.TempDir(), "command": "exec sleep 600", "columns": 80, "rows": 24}).AssertOK()
	t.Cleanup(func() { r.Owner().Call("terminals.stop", params{"id": term}) })

	return term
}

// debugged starts a program under a debugger. It returns the program's file.
func debugged(t *testing.T, r *nytetest.App) string {
	t.Helper()

	folder, program := t.TempDir(), "worker.silent"
	if err := os.WriteFile(filepath.Join(folder, program), nil, 0o600); err != nil {
		t.Fatal(err)
	}
	r.Owner().Call("debug.launch", params{"folder": folder, "kind": "program", "path": program, "wait": 0}).AssertOK()

	return program
}

// assertClaims fails the test unless the engine claims every run in runs again,
// and one for a message sent now, and can finish them.
func assertClaims(t *testing.T, r *nytetest.App, claims *claims, runs ...string) {
	t.Helper()

	chat := newChat(r)
	sendTo(t, r, chat)

	var claimed []string
	for range len(runs) + 1 {
		got := claims.take()
		claimed = append(claimed, got.Run.ID)
		r.Engine().Call("runs.finish", params{"run": got.Run.ID}).AssertOK()
	}

	for _, run := range append(slices.Clone(runs), readRuns(r, chat).Runs[0].ID) {
		if !slices.Contains(claimed, run) {
			t.Errorf("after the refused stop the engine claimed %v, want run %s among them", claimed, run)
		}
	}
}

func assertRefused(t *testing.T, stop *nytetest.Result, names string) {
	t.Helper()

	if message := stop.AssertCode(api.CodeConflict).Err().Message; !strings.Contains(message, names) {
		t.Errorf("server.stop refused with %q, want it to name %q", message, names)
	}
}

func TestServerWorkListsTheDocumentsWithUnsavedText(t *testing.T) {
	t.Parallel()

	r := nytetest.New(t)
	folder := t.TempDir()

	documents := func() []string {
		t.Helper()

		paths := []string{}
		for _, document := range r.Owner().Call("server.work", nil).Decode[[]struct {
			Path string `json:"path"`
		}]("documents") {
			paths = append(paths, document.Path)
		}

		return paths
	}

	second, first := unsaved(t, r, folder, "b.txt"), unsaved(t, r, folder, "a.txt")
	if err := os.WriteFile(filepath.Join(folder, "clean.txt"), []byte("saved"), 0o600); err != nil {
		t.Fatal(err)
	}
	r.Owner().Watch("documents.open", params{"folder": folder, "path": "clean.txt"}).Next()

	if got, want := documents(), []string{first, second}; !slices.Equal(got, want) {
		t.Errorf("server.work lists the documents %v, want those with unsaved text, sorted: %v", got, want)
	}

	r.Owner().Call("documents.save", params{"folder": folder, "path": "a.txt"}).AssertOK()
	r.Owner().Call("documents.reload", params{"folder": folder, "path": "b.txt"}).AssertOK()

	if got := documents(); len(got) != 0 {
		t.Errorf("with one saved and the other's changes dropped, server.work lists the documents %v, want none", got)
	}
}

func TestAStopIfSavedIsRefusedOnlyForUnsavedTextAndAStoppingServerTakesNone(t *testing.T) {
	t.Parallel()

	r := nytetest.New(t)
	claims := holding(r.Engine())
	folder := t.TempDir()

	sendTo(t, r, newChat(r))
	held := claims.take()
	openCall(t, r.Engine(), held.Run.ID, "call_push")

	path := unsaved(t, r, folder, "notes.txt")
	assertRefused(t, r.Owner().Call("server.stop", params{"if_saved": true}), path+" has unsaved text")
	r.Owner().Call("documents.save", params{"folder": folder, "path": "notes.txt"}).AssertOK()

	waiting := newChat(r)
	sendTo(t, r, waiting)
	paused := claims.take()

	stopping := r.Owner().Watch("server.stop", params{"if_saved": true})
	paused.claim.End()

	r.Owner().Call("documents.change", params{"folder": folder, "path": "late.txt", "version": 1, "changes": []params{{"text": "late"}}}).AssertCode(api.CodeCanceled)
	if stopping.Answered() {
		t.Error("the server stopped without waiting for the open tool call")
	}
	r.Clock().Pass(10 * time.Second)
	stopping.End().AssertOK()
}

func TestNothingChangesUnsavedTextBetweenItsKeepingAndTheStop(t *testing.T) {
	t.Parallel()

	r := nytetest.New(t)
	claims := holding(r.Engine())
	folder := t.TempDir()
	unsaved(t, r, folder, "notes.txt")
	unsaved(t, r, folder, "dropped.txt")

	sendTo(t, r, newChat(r))
	held := claims.take()
	openCall(t, r.Engine(), held.Run.ID, "call_push")
	at := func(path string, more params) params {
		more["folder"], more["path"] = folder, path
		return more
	}
	r.Owner().Call("documents.change", at("notes.txt", params{"version": 2, "changes": []params{{"text": "at the last moment"}}})).AssertOK()
	r.Owner().Call("documents.reload", at("dropped.txt", params{})).AssertOK()

	r.Owner().Call("server.stop", params{"if_saved": true}).AssertCode(api.CodeConflict)
	r.Owner().Call("server.version", nil).JSON().Missing("stopping_at")
	stopping := r.Owner().Watch("server.stop", params{"if_kept": true})
	refused := func(method string, p params) {
		t.Helper()

		for deadline := time.Now().Add(10 * time.Second); ; time.Sleep(time.Millisecond) {
			if err := r.Owner().Call(method, p).Err(); err != nil {
				if err.Code != api.CodeCanceled {
					t.Errorf("%s while the server stops fails with %v, want canceled", method, err)
				}
				return
			}
			if time.Now().After(deadline) {
				t.Fatalf("%s is still taken while the server stops", method)
			}
		}
	}
	refused("documents.change", at("clean.txt", params{"version": 1, "changes": []params{}}))
	refused("documents.change", at("notes.txt", params{"version": 3, "changes": []params{{"text": "late"}}}))
	refused("documents.reload", at("notes.txt", params{}))
	refused("documents.save", at("notes.txt", params{}))
	refused("files.move", params{"folder": folder, "from": "notes.txt", "to": "moved.txt"})
	if at := r.Owner().Call("server.version", nil).Decode[time.Time]("stopping_at"); at.IsZero() {
		t.Error("server.version doesn't say that the server is stopping")
	}
	if stopping.Answered() {
		t.Error("the server stopped without waiting for the open tool call")
	}
	r.Clock().Pass(10 * time.Second)
	stopping.End().AssertOK()

	r.Restart()
	r.Owner().Call("documents.read", at("notes.txt", params{})).JSON().Equals("text", "at the last moment").Equals("dirty", true)
	r.Owner().Call("documents.read", at("dropped.txt", params{})).JSON().Equals("text", "saved").Missing("dirty")
}

func TestASafeStopIsRefusedForEachThingItWouldLose(t *testing.T) {
	t.Parallel()

	cases := []struct {
		name string
		// lose starts what a stop would lose. It returns what the refusal
		// must name, and checks after it that nothing was lost.
		lose func(*testing.T, *nytetest.App, *claims) (names string, kept func())
	}{
		{"an external run", func(t *testing.T, r *nytetest.App, claims *claims) (string, func()) {
			t.Helper()

			sendTo(t, r, namedChat(t, r, "Fix the tests"))
			held := claims.take()
			hold := r.Engine().Watch("runs.hold", params{"run": held.Run.ID})
			hold.Next()

			return `"Fix the tests" can't pause`, func() {
				if hold.Answered() || held.claim.Answered() {
					t.Error("the refused stop let go of the external run")
				}
				hold.Cancel()
				r.Engine().Call("runs.finish", params{"run": held.Run.ID}).AssertOK()
			}
		}},
		{"a tool call", func(t *testing.T, r *nytetest.App, claims *claims) (string, func()) {
			t.Helper()

			sendTo(t, r, namedChat(t, r, "Push it"))
			held := claims.take()
			openCall(t, r.Engine(), held.Run.ID, "call_push")

			return `"Push it" has a tool call open`, func() {
				if held.claim.Answered() {
					t.Error("the refused stop let go of the run in a tool call")
				}
				r.Engine().Call("runs.result", params{"run": held.Run.ID, "call": "call_push", "text": "pushed"}).AssertOK()
				r.Engine().Call("runs.finish", params{"run": held.Run.ID}).AssertOK()
			}
		}},
		{"a terminal's command", func(t *testing.T, r *nytetest.App, _ *claims) (string, func()) {
			t.Helper()

			term := startSleep(t, r)

			return `"exec sleep 600" would end`, func() {
				if work := r.Owner().Call("server.work", nil).Decode[workRead](""); len(work.Terminals) != 1 || work.Terminals[0].ID != term {
					t.Errorf("after the refused stop the terminals are %+v, want %s still running its command", work.Terminals, term)
				}
			}
		}},
		{"a program under a debugger", func(t *testing.T, r *nytetest.App, _ *claims) (string, func()) {
			t.Helper()

			program := debugged(t, r)

			return `"` + program + `" is under a debugger and would end`, func() {
				r.Owner().Call("server.work", nil).JSON().Count("debugging", 1).Equals("debugging.0.target", program)
			}
		}},
		{"a document's unsaved text", func(t *testing.T, r *nytetest.App, _ *claims) (string, func()) {
			t.Helper()

			folder := t.TempDir()
			path := unsaved(t, r, folder, "notes.txt")

			return path + " has unsaved text", func() {
				r.Owner().Call("documents.read", params{"folder": folder, "path": "notes.txt"}).JSON().Equals("text", "unsaved").Equals("dirty", true)
				r.Owner().Call("documents.change", params{"folder": folder, "path": "notes.txt", "version": 2, "changes": []params{{"text": "more"}}}).AssertOK()
			}
		}},
	}

	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			t.Parallel()

			r := nytetest.New(t)
			claims := holding(r.Engine())
			sendTo(t, r, newChat(r))
			waiting := claims.take()
			names, kept := c.lose(t, r, claims)

			assertRefused(t, r.Owner().Call("server.stop", ifSafe), names)

			if waiting.claim.Answered() {
				t.Error("a stop refused at its first look let go of a run")
			}
			kept()
			assertClaims(t, r, claims)
		})
	}
}

func TestASafeStopGoesAheadWhenEveryRunResumes(t *testing.T) {
	t.Parallel()

	r := nytetest.New(t)
	claims := holding(r.Engine())
	working, stopped := newChat(r), newChat(r)

	sendTo(t, r, stopped)
	stoppedRun := claims.take()
	hold := r.Engine().Watch("runs.hold", params{"run": stoppedRun.Run.ID})
	hold.Next()

	sendTo(t, r, working)
	held := claims.take()
	openCall(t, r.Engine(), held.Run.ID, "call_read")
	r.Engine().Call("runs.result", params{"run": held.Run.ID, "call": "call_read", "text": "read"}).AssertOK()

	// The engine keeps its hold on this run once its claim ends, so the run
	// is still stopping when the server stops.
	r.Engine().Call("runs.append", params{"run": stoppedRun.Run.ID, "id": nytetest.NewID("entry"), "parts": []params{{"type": "text", "text": "looking"}}}).AssertOK()
	r.Owner().Watch("runs.stop", params{"chat": stopped, "run": stoppedRun.Run.ID})
	stoppedRun.claim.End()

	r.Owner().Call("server.stop", ifSafe).AssertOK()
	held.claim.End()

	folder := t.TempDir()
	r.Owner().Call("documents.change", params{"folder": folder, "path": "late.txt", "version": 1, "changes": []params{{"text": "late"}}}).AssertCode(api.CodeCanceled)

	r.Restart()

	if after := readRuns(r, stopped); len(after.Runs) != 1 || after.Runs[0].Status != "stopped" {
		t.Errorf("after the restart the chat that was stopping has the runs %+v, want its run stopped", after.Runs)
	}
	if after := readRuns(r, working); len(after.Runs) != 1 || after.Runs[0].ID != held.Run.ID || after.Runs[0].Status != "queued" {
		t.Fatalf("after the restart the chat's runs are %+v, want run %s queued again", after.Runs, held.Run.ID)
	}
	if again := claim(r); again.Run.ID != held.Run.ID || len(again.History) != 3 {
		t.Errorf("after the restart the engine claimed run %s with %d entries, want %s with the 3 it saved", again.Run.ID, len(again.History), held.Run.ID)
	}
}

func TestWorkThatStartsWhileASafeStopLooksRefusesIt(t *testing.T) {
	t.Parallel()

	cases := []struct {
		name string
		// start starts the work, in the run given or beside it. It returns
		// what the refusal must name, and whether the run lets go meanwhile.
		start func(t *testing.T, r *nytetest.App, run string) (names string, letsGo bool)
	}{
		{"a tool call", func(t *testing.T, r *nytetest.App, run string) (string, bool) {
			t.Helper()

			openCall(t, r.Engine(), run, "call_push")

			return "has a tool call open", false
		}},
		{"a terminal's command", func(t *testing.T, r *nytetest.App, _ string) (string, bool) {
			t.Helper()

			startSleep(t, r)

			return "would end", true
		}},
		{"a program under a debugger", func(t *testing.T, r *nytetest.App, _ string) (string, bool) {
			t.Helper()

			return debugged(t, r), true
		}},
		{"a document's change", func(t *testing.T, r *nytetest.App, _ string) (string, bool) {
			t.Helper()

			return unsaved(t, r, t.TempDir(), "notes.txt"), true
		}},
	}

	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			t.Parallel()

			r := nytetest.New(t)
			claims := holding(r.Engine())
			sendTo(t, r, newChat(r))
			waiting := claims.take()
			sendTo(t, r, newChat(r))
			busy := claims.take()

			var names string
			var letsGo bool
			r.Server().DuringStop(func(context.Context) { names, letsGo = c.start(t, r, busy.Run.ID) })

			stop := r.Owner().Call("server.stop", ifSafe)
			assertRefused(t, stop, names)

			waiting.claim.End()
			again := []string{waiting.Run.ID}
			if letsGo {
				busy.claim.End()
				again = append(again, busy.Run.ID)
			} else {
				if busy.claim.Answered() {
					t.Error("the refused stop let go of a run with a tool call open")
				}
				r.Engine().Call("runs.result", params{"run": busy.Run.ID, "call": "call_push", "text": "pushed"}).AssertOK()
				r.Engine().Call("runs.finish", params{"run": busy.Run.ID}).AssertOK()
			}
			assertClaims(t, r, claims, again...)
		})
	}
}

func TestARunClaimedWhileASafeStopLooksResumesAfterIt(t *testing.T) {
	t.Parallel()

	r := nytetest.New(t)
	claims := holding(r.Engine())
	chat := newChat(r)

	var held heldRun
	r.Server().DuringStop(func(context.Context) {
		sendTo(t, r, chat)
		held = claims.take()
	})

	r.Owner().Call("server.stop", ifSafe).AssertOK()
	held.claim.End()
	r.Restart()

	if again := claim(r); again.Run.ID != held.Run.ID {
		t.Errorf("after the restart the engine claimed run %s, want %s, claimed as the server stopped", again.Run.ID, held.Run.ID)
	}
}

func TestACallerThatGoesAwayDuringASafeStopLeavesTheRunsGoing(t *testing.T) {
	t.Parallel()

	r := nytetest.New(t)
	claims := holding(r.Engine())
	sendTo(t, r, newChat(r))
	waiting := claims.take()

	caller, gone := r.Owner().Dial(), make(chan struct{})
	r.Server().DuringStop(func(ctx context.Context) {
		caller.Close()
		<-ctx.Done()
		close(gone)
	})

	caller.Watch("server.stop", ifSafe)
	<-gone

	assertClaims(t, r, claims, waiting.Run.ID)
}

func TestASafeStopDoesNotCountATerminalWhoseProgramResumes(t *testing.T) {
	t.Parallel()

	r := nytetest.New(t)

	// The server knows Claude Code by its name and its session, so a shell
	// under that name passes for it.
	agent := filepath.Join(t.TempDir(), "claude")
	if err := os.Symlink("/bin/bash", agent); err != nil {
		t.Fatal(err)
	}
	term := nytetest.NewID("term")
	r.Owner().Call("terminals.start", params{"id": term, "folder": t.TempDir(), "command": "exec '" + agent + "' -c 'read line; :' --resume 5f0c0f1e-7d0b-4b43-8a55-0c4b1f4f4f10", "columns": 80, "rows": 24}).AssertOK()
	t.Cleanup(func() { r.Owner().Call("terminals.stop", params{"id": term}) })

	r.Owner().Watch("terminals.watch", params{}).Until(func(j *nytetest.JSON) bool {
		listed := j.Decode[[]struct {
			Resume []string `json:"resume"`
		}]("terminals")

		return len(listed) == 1 && len(listed[0].Resume) > 0
	})

	r.Owner().Call("server.stop", ifSafe).AssertOK()
}
