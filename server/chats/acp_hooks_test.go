package chats_test

import (
	"context"
	"encoding/json/jsontext"
	"encoding/json/v2"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strings"
	"syscall"
	"testing"
	"time"
	"uuid"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/app"
	"github.com/interfaces-lab/nyte/server/tree"
)

const holdChildEnv = "NYTE_TEST_HOLD_CHILD"

func TestMain(m *testing.M) {
	if os.Getenv(holdChildEnv) == "1" {
		time.Sleep(10 * time.Minute)
		os.Exit(0)
	}

	os.Exit(m.Run())
}

type holdEvent struct {
	State string `json:"state"`
}

type readFileResult struct {
	Text string `json:"text"`
}

type takeEntriesResult struct {
	Entries []entry `json:"entries"`
}

type turnsListResult struct {
	Turns []turn `json:"turns"`
	Runs  []run  `json:"runs"`
}

func startApp(t *testing.T) *server {
	t.Helper()

	host, err := app.New(t.Context(), app.Options{
		Version:   "test",
		Build:     "test",
		Database:  filepath.Join(t.TempDir(), "nyte.db"),
		Workspace: t.TempDir(),
		Stop:      func() {},
	})
	if err != nil {
		t.Fatal(err)
	}

	s := &server{t: t, api: host.API, close: func() { _ = host.Close() }}
	t.Cleanup(func() { s.close() })

	return s
}

func TestRunsRead(t *testing.T) {
	s := startApp(t)
	folder := t.TempDir()
	outside := filepath.Join(t.TempDir(), "secret.txt")

	if err := os.WriteFile(outside, []byte("outside\n"), 0o600); err != nil {
		t.Fatal(err)
	}

	diskFile := filepath.Join(folder, "notes.txt")
	if err := os.WriteFile(diskFile, []byte("line 1\nline 2\nline 3\nline 4\n"), 0o600); err != nil {
		t.Fatal(err)
	}

	binaryFile := filepath.Join(folder, "blob.bin")
	if err := os.WriteFile(binaryFile, []byte{0x00, 0x01, 0x02, 0xff}, 0o600); err != nil {
		t.Fatal(err)
	}

	if err := os.Symlink(outside, filepath.Join(folder, "escape.txt")); err != nil {
		t.Fatal(err)
	}

	chatID := newID("chat")
	ask[written](s, owner, "chats.create", params{"id": chatID, "folder": folder})
	s.send(chatID, "read files", "")
	holding := s.claim()

	// Reads disk file with relative and absolute paths, and slices 1-based line/limit.
	got := ask[readFileResult](s, engine, "runs.read", params{"run": holding.Run.ID, "path": "notes.txt"})
	if got.Text != "line 1\nline 2\nline 3\nline 4\n" {
		t.Fatalf("got %q", got.Text)
	}

	sliced := ask[readFileResult](s, engine, "runs.read", params{"run": holding.Run.ID, "path": diskFile, "line": 2, "limit": 2})
	if sliced.Text != "line 2\nline 3" {
		t.Fatalf("sliced = %q, want %q", sliced.Text, "line 2\nline 3")
	}

	// Serves unsaved open document text over disk text.
	docStream := open[struct {
		Version int `json:"version"`
	}, struct{}](s, owner, "documents.open", params{"folder": folder, "path": "notes.txt"})
	rev := docStream.next(t)

	ask[written](s, owner, "documents.change", params{
		"folder":  folder,
		"path":    "notes.txt",
		"version": rev.Version,
		"changes": []params{{"text": "unsaved alpha\nunsaved beta"}},
	})

	unsaved := ask[readFileResult](s, engine, "runs.read", params{"run": holding.Run.ID, "path": "notes.txt"})
	if unsaved.Text != "unsaved alpha\nunsaved beta" {
		t.Fatalf("unsaved = %q, want unsaved buffer text", unsaved.Text)
	}

	// Missing file returns not_found unless held as an unsaved buffer.
	if err := refusal(s, engine, "runs.read", params{"run": holding.Run.ID, "path": "missing.txt"}); err.Code != api.CodeNotFound {
		t.Fatalf("missing code = %s, want not_found", err.Code)
	}

	draftStream := open[struct {
		Version int `json:"version"`
	}, struct{}](s, owner, "documents.open", params{"folder": folder, "path": "draft.txt"})
	draftRev := draftStream.next(t)

	ask[written](s, owner, "documents.change", params{
		"folder":  folder,
		"path":    "draft.txt",
		"version": draftRev.Version,
		"changes": []params{{"text": "new buffer"}},
	})

	draft := ask[readFileResult](s, engine, "runs.read", params{"run": holding.Run.ID, "path": "draft.txt"})
	if draft.Text != "new buffer" {
		t.Fatalf("draft = %q, want new buffer", draft.Text)
	}

	// Rejects binary files, traversal, outside paths, symlink escapes, and non-claiming engines.
	for _, bad := range []params{
		{"run": holding.Run.ID, "path": "blob.bin"},
		{"run": holding.Run.ID, "path": "../secret.txt"},
		{"run": holding.Run.ID, "path": outside},
		{"run": holding.Run.ID, "path": "escape.txt"},
		{"run": holding.Run.ID, "path": "notes.txt", "line": -1},
	} {
		err := refusal(s, engine, "runs.read", bad)
		if err.Code != api.CodeBadRequest && err.Code != api.CodeNotFound && err.Code != api.CodeDenied {
			t.Fatalf("bad %v returned %s", bad, err.Code)
		}
	}

	if err := refusal(s, another, "runs.read", params{"run": holding.Run.ID, "path": "notes.txt"}); err.Code != api.CodeDenied {
		t.Fatalf("other engine code = %s, want denied", err.Code)
	}

	// Rejects chats with no folder.
	noFolderChat := s.create()
	s.send(noFolderChat, "no folder", "")
	holdingNoFolder := s.claim()

	if err := refusal(s, engine, "runs.read", params{"run": holdingNoFolder.Run.ID, "path": "notes.txt"}); err.Code != api.CodeBadRequest {
		t.Fatalf("no folder code = %s, want bad_request", err.Code)
	}
}

type syncedSnapshot struct {
	beforeCalls chan struct{}
	afterCalls  chan string
	snapshots   int
}

func (f *syncedSnapshot) Snapshot(_ context.Context, folder string) string {
	f.snapshots++
	if f.snapshots == 1 {
		close(f.beforeCalls)

		return "snap-before"
	}

	f.afterCalls <- folder

	return "snap-after"
}

func (*syncedSnapshot) Keep(context.Context, string, string, []byte) string    { return "" }
func (*syncedSnapshot) Tree(context.Context, string, map[string]string) string { return "" }
func (*syncedSnapshot) ReadText(string, string) (string, error)                { return "", nil }

func TestRunsHoldStopAndReap(t *testing.T) {
	snaps := &syncedSnapshot{beforeCalls: make(chan struct{}), afterCalls: make(chan string, 2)}
	dbPath := filepath.Join(t.TempDir(), "nyte.db")
	s := serve(t, dbPath, snaps)

	chatID := newID("chat")
	ask[written](s, owner, "chats.create", params{"id": chatID, "folder": t.TempDir()})
	s.send(chatID, "start external work", "")
	holding := s.claim()
	<-snaps.beforeCalls

	tag := "nyte-test-hold-" + uuid.NewV7().String()
	child := exec.Command(os.Args[0])
	child.Env = append(os.Environ(), holdChildEnv+"=1", tree.Var+"="+tag+"/child")
	if err := child.Start(); err != nil {
		t.Fatal(err)
	}

	childDone := make(chan error, 1)
	go func() { childDone <- child.Wait() }()
	t.Cleanup(func() {
		if child.Process != nil {
			_ = child.Process.Kill()
		}
	})

	lease := open[holdEvent, written](s, engine, "runs.hold", params{"run": holding.Run.ID, "tree": tag})
	if ev := lease.next(t); ev.State != "ready" {
		t.Fatalf("first hold event = %q, want ready", ev.State)
	}

	stopDone := make(chan struct{})
	go func() {
		ask[written](s, owner, "runs.stop", params{"chat": chatID, "run": holding.Run.ID})
		close(stopDone)
	}()

	if ev := lease.next(t); ev.State != "stopping" {
		t.Fatalf("second hold event = %q, want stopping", ev.State)
	}

	// runs.stop must wait for runs.hold to close before snapshotting after or returning.
	select {
	case <-snaps.afterCalls:
		t.Fatal("after snapshot ran before runs.hold closed")
	case <-stopDone:
		t.Fatal("runs.stop returned before runs.hold closed")
	default:
	}

	// Cancel runs.hold; server must reap the child tree before runs.stop returns.
	lease.cancel()
	<-snaps.afterCalls
	<-stopDone

	select {
	case <-childDone:
	case <-time.After(3 * time.Second):
		t.Fatal("detached child carrying NYTE_TREE was not reaped on runs.stop")
	}

	if err := syscall.Kill(child.Process.Pid, 0); err == nil {
		t.Fatal("child process still alive after runs.stop")
	}

	endedRun, refused := holding.end(t)
	if refused != nil || endedRun.Run == nil {
		t.Fatalf("ended run = %+v, refused = %v", endedRun.Run, refused)
	}

	after := s.read(chatID)
	if len(after.Runs) != 1 || after.Runs[0].Status != "stopped" || after.Runs[0].After != "snap-after" {
		t.Fatalf("after stop runs = %+v, want stopped with snap-after", after.Runs)
	}
}

func TestRunsHoldRecoverDoesNotRequeue(t *testing.T) {
	dbPath := filepath.Join(t.TempDir(), "nyte.db")
	s := serve(t, dbPath, nil)

	// One regular run (should requeue) and one held external run (should fail as interrupted).
	regularChat := s.create()
	s.send(regularChat, "regular", "")
	regular := s.claim()

	externalChat := s.create()
	s.send(externalChat, "external", "")
	external := s.claim()

	lease := open[holdEvent, written](s, engine, "runs.hold", params{"run": external.Run.ID})
	if ev := lease.next(t); ev.State != "ready" {
		t.Fatalf("hold state = %q, want ready", ev.State)
	}

	// Simulate server crash/stop: cancel streams with ErrStopping so dropped() leaves DB in running state.
	lease.abort(api.ErrStopping)
	regular.abort(api.ErrStopping)
	external.abort(api.ErrStopping)
	_, _ = lease.end(t)
	_, _ = regular.end(t)
	_, _ = external.end(t)
	s.close()

	// Restart server against the same DB and run Recover.
	restarted := serve(t, dbPath, nil)

	regularRead := restarted.read(regularChat)
	if len(regularRead.Runs) != 1 || regularRead.Runs[0].Status != "queued" {
		t.Fatalf("regular run after Recover = %+v, want queued", regularRead.Runs)
	}

	externalRead := restarted.read(externalChat)
	if len(externalRead.Runs) != 1 || externalRead.Runs[0].Status != "failed" {
		t.Fatalf("external run after Recover = %+v, want failed", externalRead.Runs)
	}

	if !strings.Contains(externalRead.Runs[0].Error, "interrupted") {
		t.Fatalf("external error = %q, want interrupted", externalRead.Runs[0].Error)
	}
}

func TestRunsContinueAndMultiRunViews(t *testing.T) {
	dbPath := filepath.Join(t.TempDir(), "nyte.db")
	s := serve(t, dbPath, nil)

	chatID := s.create()
	firstMsg := s.send(chatID, "hello", "")
	firstClaim := s.claim()
	firstReply := s.reply(firstClaim, "first answer")
	s.finish(firstClaim, "")

	// Stale after is rejected with conflict.
	if err := refusal(s, engine, "runs.continue", params{"chat": chatID, "after": firstMsg.ID}); err.Code != api.CodeConflict {
		t.Fatalf("stale after code = %s, want conflict", err.Code)
	}

	// Continuation succeeds on idle chat matching head.
	contStream := open[claimed, ended](s, engine, "runs.continue", params{"chat": chatID, "after": firstReply.ID})
	cont := &claim{stream: contStream, claimed: contStream.next(t)}
	if cont.Run.Status != "running" {
		t.Fatalf("continuation status = %q, want running", cont.Run.Status)
	}

	// Moving while continuation is live is refused.
	if err := refusal(s, owner, "chats.move", params{"chat": chatID, "entry": firstMsg.ID}); err.Code != api.CodeConflict {
		t.Fatalf("move during live continuation code = %s, want conflict", err.Code)
	}

	// Another continuation while live is refused.
	if err := refusal(s, engine, "runs.continue", params{"chat": chatID, "after": firstReply.ID}); err.Code != api.CodeConflict {
		t.Fatalf("concurrent continue code = %s, want conflict", err.Code)
	}

	// Continuation appends assistant text under the same turn.
	contReply := s.reply(cont, "detached follow-up")

	// Forking while continuation has appended live entries is refused.
	if err := refusal(s, owner, "chats.fork", params{"id": newID("chat"), "chat": chatID}); err.Code != api.CodeConflict {
		t.Fatalf("fork during live continuation code = %s, want conflict", err.Code)
	}

	s.finish(cont, "")

	// turns.watch snapshot must include RunViews for BOTH the original run and the continuation run.
	watched := s.watch(chatID)
	snap := watched.next(t)
	if len(snap.Turns) != 1 {
		t.Fatalf("turns = %d, want 1", len(snap.Turns))
	}

	if snap.Turns[0].Answer == nil || snap.Turns[0].Answer.Text != "detached follow-up" {
		t.Fatalf("turn answer = %+v, want detached follow-up", snap.Turns[0].Answer)
	}

	gotRunIDs := make([]string, len(snap.Runs))
	for i, r := range snap.Runs {
		gotRunIDs[i] = r.ID
	}

	if !slices.Contains(gotRunIDs, firstClaim.Run.ID) || !slices.Contains(gotRunIDs, cont.Run.ID) {
		t.Fatalf("turns.watch runs = %v, want both %s and %s", gotRunIDs, firstClaim.Run.ID, cont.Run.ID)
	}

	// Add a second turn so turns.list before the second turn exercises multi-run turns.list too.
	secondMsg := s.send(chatID, "turn two", "")
	secondClaim := s.claim()
	s.reply(secondClaim, "second answer")
	s.finish(secondClaim, "")

	listed := ask[turnsListResult](s, owner, "turns.list", params{"chat": chatID, "before": secondMsg.ID})
	listedRunIDs := make([]string, len(listed.Runs))
	for i, r := range listed.Runs {
		listedRunIDs[i] = r.ID
	}

	if !slices.Contains(listedRunIDs, firstClaim.Run.ID) || !slices.Contains(listedRunIDs, cont.Run.ID) {
		t.Fatalf("turns.list runs = %v, want both %s and %s", listedRunIDs, firstClaim.Run.ID, cont.Run.ID)
	}

	// Continuation interrupted by server stop is never requeued by Recover.
	_ = contReply
	head := s.read(chatID).Chat.Head
	cont2Stream := open[claimed, ended](s, engine, "runs.continue", params{"chat": chatID, "after": head})
	cont2 := cont2Stream.next(t)
	cont2Stream.abort(api.ErrStopping)
	_, _ = cont2Stream.end(t)
	s.close()

	restarted := serve(t, dbPath, nil)
	afterRestart := restarted.read(chatID)
	for _, r := range afterRestart.Runs {
		if r.ID == cont2.Run.ID && r.Status != "failed" {
			t.Fatalf("continuation %s after Recover = %s, want failed", r.ID, r.Status)
		}
	}
}

func TestRunsTakeWait(t *testing.T) {
	s := start(t)
	chatID := s.create()
	first := s.send(chatID, "start", "")
	holding := s.claim()

	// Wait blocks until a steer arrives.
	waiting := make(chan takeEntriesResult, 1)
	go func() {
		waiting <- ask[takeEntriesResult](s, engine, "runs.take", params{
			"run":   holding.Run.ID,
			"after": first.ID,
			"wait":  true,
		})
	}()

	s.send(chatID, "mid-turn steer", "steer")

	got := <-waiting
	if len(got.Entries) != 1 || got.Entries[0].Message.Parts[0].Text != "mid-turn steer" {
		t.Fatalf("got steered entries = %+v, want mid-turn steer", got.Entries)
	}

	// While a tool call is open, runs.take(wait: true) waits until runs.result closes it.
	callMsg := ask[struct {
		Entry entry `json:"entry"`
	}](s, engine, "runs.append", params{
		"run": holding.Run.ID,
		"id":  newID("entry"),
		"parts": []params{{
			"type":  "tool_call",
			"id":    "call-1",
			"name":  "shell",
			"input": params{"command": "echo hi"},
		}},
	}).Entry

	s.send(chatID, "steer after tool", "steer")

	waitingAfterTool := make(chan takeEntriesResult, 1)
	go func() {
		waitingAfterTool <- ask[takeEntriesResult](s, engine, "runs.take", params{
			"run":   holding.Run.ID,
			"after": callMsg.ID,
			"wait":  true,
		})
	}()

	ask[written](s, engine, "runs.result", params{
		"run":  holding.Run.ID,
		"call": "call-1",
		"text": "hi",
	})

	afterTool := <-waitingAfterTool
	if len(afterTool.Entries) < 2 || afterTool.Entries[len(afterTool.Entries)-1].Message.Parts[0].Text != "steer after tool" {
		t.Fatalf("afterTool entries = %+v, want tool result + steer after tool", afterTool.Entries)
	}

	// Stopping the run wakes runs.take(wait: true) with ended.
	lastID := afterTool.Entries[len(afterTool.Entries)-1].ID
	stoppedErr := make(chan *api.Error, 1)
	go func() {
		_, err := raw(s, engine, "runs.take", params{
			"run":   holding.Run.ID,
			"after": lastID,
			"wait":  true,
		})
		stoppedErr <- err
	}()

	ask[written](s, owner, "runs.stop", params{"chat": chatID, "run": holding.Run.ID})

	err := <-stoppedErr
	if err == nil || err.Code != api.CodeEnded {
		t.Fatalf("take after stop err = %v, want ended", err)
	}
}

func TestRunsHoldReapsOnConnectionDrop(t *testing.T) {
	s := start(t)
	chatID := s.create()
	s.send(chatID, "disconnect reap", "")

	connCtx, dropConn := context.WithCancel(context.Background())
	defer dropConn()

	claimCtx := api.WithConnection(connCtx, connCtx)
	claimedCh := make(chan claimed, 1)
	claimDone := make(chan struct{})

	go func() {
		defer close(claimDone)

		_, _ = s.api.Call(claimCtx, engine, "runs.claim", jsontext.Value(`{"wait":true}`), func(ev jsontext.Value) error {
			var c claimed
			if err := json.Unmarshal(ev, &c); err == nil {
				claimedCh <- c
			}

			return nil
		})
	}()

	got := <-claimedCh

	tag := "nyte-test-drop-" + uuid.NewV7().String()
	child := exec.Command(os.Args[0])
	child.Env = append(os.Environ(), holdChildEnv+"=1", tree.Var+"="+tag+"/child")
	if err := child.Start(); err != nil {
		t.Fatal(err)
	}

	childDone := make(chan error, 1)
	go func() { childDone <- child.Wait() }()
	t.Cleanup(func() {
		if child.Process != nil {
			_ = child.Process.Kill()
		}
	})

	ready := make(chan struct{})
	holdDone := make(chan struct{})
	payload, err := json.Marshal(params{"run": got.Run.ID, "tree": tag})
	if err != nil {
		t.Fatal(err)
	}

	go func() {
		defer close(holdDone)

		_, _ = s.api.Call(api.WithConnection(connCtx, connCtx), engine, "runs.hold", payload, func(ev jsontext.Value) error {
			var h holdEvent
			if err := json.Unmarshal(ev, &h); err == nil && h.State == "ready" {
				close(ready)
			}

			return nil
		})
	}()

	<-ready

	// Drop the engine connection abruptly.
	dropConn()
	<-holdDone
	<-claimDone

	select {
	case <-childDone:
	case <-time.After(3 * time.Second):
		t.Fatal("child process was not reaped when engine connection dropped")
	}

	after := s.read(chatID)
	if len(after.Runs) != 1 || after.Runs[0].Status != "failed" {
		t.Fatalf("runs after drop = %+v, want failed", after.Runs)
	}
}
