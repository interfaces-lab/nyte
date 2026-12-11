package app_test

import (
	"context"
	"encoding/json/jsontext"
	"encoding/json/v2"
	"errors"
	"log/slog"
	"os"
	"path/filepath"
	"sync"
	"testing"
	"time"
	"uuid"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/app"
	"github.com/interfaces-lab/nyte/server/client"
	"github.com/interfaces-lab/nyte/server/connections"
)

type heldRun struct {
	claimEvent

	answered <-chan struct{}
}

func (r rig) holding(t *testing.T) <-chan heldRun {
	t.Helper()

	held := make(chan heldRun, 8)

	var next func()

	next = func() {
		go func() {
			answered := make(chan struct{})
			opened := false

			defer close(answered)

			_ = r.engine.Stream(t.Context(), "runs.claim", params{"wait": true}, func(event jsontext.Value) error {
				var got claimEvent
				if err := json.Unmarshal(event, &got); err != nil {
					return err
				}

				if !opened {
					opened = true
					next()
				}

				held <- heldRun{claimEvent: got, answered: answered}

				return nil
			}, nil)
		}()
	}

	next()

	return held
}

func take(t *testing.T, held <-chan heldRun) heldRun {
	t.Helper()

	select {
	case got := <-held:
		return got
	case <-time.After(30 * time.Second):
		t.Fatal("no run was handed to the engine within 30s")

		return heldRun{}
	}
}

func (h heldRun) letGo(t *testing.T) {
	t.Helper()

	select {
	case <-h.answered:
	case <-time.After(30 * time.Second):
		t.Fatalf("the claim on run %s didn't answer within 30s", h.Run.ID)
	}
}

func (h heldRun) kept() bool {
	select {
	case <-h.answered:
		return false
	default:
		return true
	}
}

func (r rig) sendTo(t *testing.T, chat string) {
	t.Helper()

	r.must(t, "owner", "chats.send", params{"chat": chat, "id": "entry_" + uuid.NewV7().String(), "text": "why does the test fail?"}, nil)
}

func (r rig) call(t *testing.T, run, call string) {
	t.Helper()

	r.must(t, "engine", "runs.append", params{"run": run, "id": "entry_" + uuid.NewV7().String(), "parts": []params{{"type": "tool_call", "id": call, "name": "shell", "input": params{"command": "git push"}}}}, nil)
}

func TestSleepLetsGoOfRunsOnlyWhereClaimingThemAgainIsSafe(t *testing.T) {
	t.Parallel()

	r := serve(t)
	claims := r.holding(t)

	between, waiting, calling, queued := r.chat(t), r.chat(t), r.chat(t), r.chat(t)

	r.sendTo(t, between)
	betweenRun := take(t, claims)
	r.call(t, betweenRun.Run.ID, "call_read")
	r.must(t, "engine", "runs.result", params{"run": betweenRun.Run.ID, "call": "call_read", "text": "read"}, nil)

	r.sendTo(t, waiting)
	waitingRun := take(t, claims)
	r.must(t, "engine", "runs.progress", params{"run": waitingRun.Run.ID, "item": "reply", "kind": "text", "text": "half a rep"}, nil)

	r.sendTo(t, calling)
	callingRun := take(t, claims)
	r.call(t, callingRun.Run.ID, "call_push")

	if err := r.server.Pause(t.Context()); err != nil {
		t.Fatal(err)
	}

	betweenRun.letGo(t)
	waitingRun.letGo(t)

	if !callingRun.kept() {
		t.Error("sleep let go of a run with a tool call open, which would make the call again when it is claimed again")
	}

	err := r.engine.Call(t.Context(), "runs.append", params{"run": betweenRun.Run.ID, "id": "entry_" + uuid.NewV7().String(), "parts": []params{{"type": "text", "text": "late"}}}, nil)
	if refused, ok := errors.AsType[*api.Error](err); !ok || refused.Code != api.CodeEnded {
		t.Errorf("the engine wrote to a run sleep let go of and got %v, want it refused as ended", err)
	}

	var read struct {
		runRead

		Live *struct{} `json:"live"`
	}

	r.must(t, "owner", "chats.read", params{"chat": waiting}, &read)

	if read.Live != nil {
		t.Error("the reply a run was writing when sleep let go of it still shows, though it is written again after waking")
	}

	r.sendTo(t, queued)

	var none struct {
		Run *struct {
			ID string `json:"id"`
		} `json:"run"`
	}

	r.must(t, "engine", "runs.claim", params{}, &none)

	if none.Run != nil {
		t.Errorf("the engine claimed run %s while the machine slept", none.Run.ID)
	}

	r.must(t, "engine", "runs.result", params{"run": callingRun.Run.ID, "call": "call_push", "text": "pushed"}, nil)
	callingRun.letGo(t)

	var waited runRead
	r.must(t, "owner", "chats.read", params{"chat": queued}, &waited)

	if len(waited.Runs) != 1 || waited.Runs[0].Status != "queued" {
		t.Errorf("a run started while the machine slept is %+v, want it queued until the machine wakes", waited.Runs)
	}

	if err := r.server.Resume(t.Context()); err != nil {
		t.Fatal(err)
	}

	want := map[string]int{betweenRun.Run.ID: 3, callingRun.Run.ID: 3, waitingRun.Run.ID: 1}
	again := map[string]heldRun{}

	for range 4 {
		got := take(t, claims)
		again[got.Run.ID] = got
	}

	for run, entries := range want {
		if got, ok := again[run]; !ok || len(got.History) != entries {
			t.Errorf("after waking run %s was claimed again with %d entries (%t), want it claimed with the %d it saved", run, len(got.History), ok, entries)
		}
	}

	if len(again) != 4 {
		t.Errorf("after waking the engine claimed %d runs, want the 3 let go of and the one queued while asleep", len(again))
	}

	r.must(t, "engine", "runs.finish", params{"run": betweenRun.Run.ID}, nil)

	var after runRead
	r.must(t, "owner", "chats.read", params{"chat": between}, &after)

	if len(after.Runs) != 1 || after.Runs[0].Status != "completed" {
		t.Errorf("the run claimed again after waking ended as %+v, want the one run completed", after.Runs)
	}
}

func TestARunStoppedWhileTheMachineSleepsStaysStopped(t *testing.T) {
	t.Parallel()

	r := serve(t)
	claims := r.holding(t)
	chat := r.chat(t)

	r.sendTo(t, chat)
	held := take(t, claims)

	if err := r.server.Pause(t.Context()); err != nil {
		t.Fatal(err)
	}

	held.letGo(t)
	r.must(t, "owner", "runs.stop", params{"chat": chat, "run": held.Run.ID}, nil)

	if err := r.server.Resume(t.Context()); err != nil {
		t.Fatal(err)
	}

	var none struct {
		Run *struct {
			ID string `json:"id"`
		} `json:"run"`
	}

	r.must(t, "engine", "runs.claim", params{}, &none)

	var after runRead
	r.must(t, "owner", "chats.read", params{"chat": chat}, &after)

	if none.Run != nil || len(after.Runs) != 1 || after.Runs[0].Status != "stopped" {
		t.Errorf("after waking the engine could claim %v and the chat's runs are %+v, want the run stopped and nothing to claim", none.Run, after.Runs)
	}
}

func TestTheOwnerCanKeepRunsGoingThroughSleep(t *testing.T) {
	t.Parallel()

	r := serve(t)
	claims := r.holding(t)
	chat := r.chat(t)

	r.must(t, "owner", "settings.set", params{"id": "agents.pause_on_sleep", "value": false}, nil)
	r.sendTo(t, chat)
	held := take(t, claims)

	if err := r.server.Pause(t.Context()); err != nil {
		t.Fatal(err)
	}

	r.must(t, "engine", "runs.progress", params{"run": held.Run.ID, "item": "reply", "kind": "text", "text": "still here"}, nil)

	if !held.kept() {
		t.Error("the run was let go through sleep though the owner turned agents.pause_on_sleep off")
	}

	r.sendTo(t, r.chat(t))
	take(t, claims)
}

func (r rig) namedChat(t *testing.T, title string) string {
	t.Helper()

	id := "chat_" + uuid.NewV7().String()
	r.must(t, "owner", "chats.create", params{"id": id, "title": title}, nil)

	return id
}

func TestConcurrentPauseAndResumeStaySerialized(t *testing.T) {
	t.Parallel()

	r := serve(t)
	claims := r.holding(t)

	waiting, calling := r.namedChat(t, "waiting"), r.namedChat(t, "calling")

	r.sendTo(t, waiting)
	waitingRun := take(t, claims)

	r.sendTo(t, calling)
	callingRun := take(t, claims)
	r.call(t, callingRun.Run.ID, "call_push")

	start := make(chan struct{})
	errs := make(chan error, 16)

	var wg sync.WaitGroup

	for range 8 {
		wg.Go(func() {
			<-start
			errs <- r.server.Pause(t.Context())
		})
		wg.Go(func() {
			<-start
			errs <- r.server.Resume(t.Context())
		})
	}

	close(start)
	wg.Wait()
	close(errs)

	for err := range errs {
		if err != nil {
			t.Errorf("concurrent pause/resume returned %v", err)
		}
	}

	if err := r.server.Resume(t.Context()); err != nil {
		t.Fatal(err)
	}

	after := r.namedChat(t, "after")
	r.sendTo(t, after)

	deadline := time.After(30 * time.Second)

	for {
		select {
		case got := <-claims:
			if got.Run.ID != waitingRun.Run.ID && got.Run.ID != callingRun.Run.ID {
				r.must(t, "engine", "runs.finish", params{"run": got.Run.ID}, nil)

				var done runRead
				r.must(t, "owner", "chats.read", params{"chat": after}, &done)

				if len(done.Runs) != 1 || done.Runs[0].Status != "completed" {
					t.Errorf("after concurrent pause and resume the new chat's runs are %+v, want completed", done.Runs)
				}

				return
			}
		case <-deadline:
			t.Fatal("after concurrent pause and resume, a new run was never handed to the engine")
		}
	}
}

func TestEngineDisconnectWhilePausedQueuesSafeRunsAndFailsOpenCalls(t *testing.T) {
	t.Parallel()

	r := serve(t)

	engineSocket := filepath.Join(filepath.Dir(r.socket), "e")

	dropping, err := client.Dial(t.Context(), engineSocket)
	if err != nil {
		t.Fatal(err)
	}

	t.Cleanup(func() { _ = dropping.Close() })

	dropRig := r
	dropRig.engine = dropping
	dropClaims := dropRig.holding(t)

	waiting, afterResult, unsafe := r.namedChat(t, "waiting"), r.namedChat(t, "after-result"), r.namedChat(t, "unsafe")

	r.sendTo(t, waiting)
	waitingRun := take(t, dropClaims)

	r.sendTo(t, afterResult)
	afterResultRun := take(t, dropClaims)
	dropRig.call(t, afterResultRun.Run.ID, "call_read")

	r.sendTo(t, unsafe)
	unsafeRun := take(t, dropClaims)
	dropRig.call(t, unsafeRun.Run.ID, "call_push")

	watchCtx, stopWatch := context.WithCancel(t.Context())
	defer stopWatch()

	unsafeFailed := make(chan struct{}, 1)

	go func() {
		_ = r.owner.Stream(watchCtx, "turns.watch", params{"chat": unsafe}, func(event jsontext.Value) error {
			var got runRead
			if err := json.Unmarshal(event, &got); err != nil {
				return err
			}

			for _, run := range got.Runs {
				if run.ID == unsafeRun.Run.ID && run.Status == "failed" {
					select {
					case unsafeFailed <- struct{}{}:
					default:
					}

					return context.Canceled
				}
			}

			return nil
		}, nil)
	}()

	if err := r.server.Pause(t.Context()); err != nil {
		t.Fatal(err)
	}

	dropRig.must(t, "engine", "runs.result", params{"run": afterResultRun.Run.ID, "call": "call_read", "text": "read"}, nil)

	if err := dropping.Close(); err != nil {
		t.Fatal(err)
	}

	select {
	case <-unsafeFailed:
	case <-time.After(30 * time.Second):
		t.Fatal("the run with an open tool call never failed after the engine disconnected while paused")
	}

	var unsafeTurns struct {
		Turns []struct {
			ID string `json:"id"`
		} `json:"turns"`
	}

	r.must(t, "owner", "chats.read", params{"chat": unsafe}, &unsafeTurns)

	if len(unsafeTurns.Turns) != 1 {
		t.Fatalf("unsafe chat has %d turns, want 1", len(unsafeTurns.Turns))
	}

	var unsafeWork struct {
		Steps []struct {
			Key     string `json:"key"`
			Result  string `json:"result"`
			Outcome string `json:"outcome"`
		} `json:"steps"`
	}

	r.must(t, "owner", "work.list", params{"chat": unsafe, "turn": unsafeTurns.Turns[0].ID}, &unsafeWork)

	foundUnknown := false

	for _, step := range unsafeWork.Steps {
		if step.Key == "call:call_push" && step.Result != "" && step.Outcome == "unknown" {
			foundUnknown = true
		}
	}

	if !foundUnknown {
		t.Errorf("open tool call steps are %+v, want call_push recorded with outcome unknown", unsafeWork.Steps)
	}

	claims := r.holding(t)

	if err := r.server.Resume(t.Context()); err != nil {
		t.Fatal(err)
	}

	want := map[string]int{waitingRun.Run.ID: 1, afterResultRun.Run.ID: 3}
	again := map[string]heldRun{}

	for range len(want) {
		got := take(t, claims)
		again[got.Run.ID] = got
		r.must(t, "engine", "runs.finish", params{"run": got.Run.ID}, nil)
	}

	for runID, entries := range want {
		if got, ok := again[runID]; !ok || len(got.History) != entries {
			t.Errorf("after waking run %s was claimed again with %d entries (%t), want %d", runID, len(got.History), ok, entries)
		}
	}

	for _, chat := range []string{waiting, afterResult} {
		var after runRead
		r.must(t, "owner", "chats.read", params{"chat": chat}, &after)

		if len(after.Runs) != 1 || after.Runs[0].Status != "completed" {
			t.Errorf("chat %s runs after resume are %+v, want one completed run", chat, after.Runs)
		}
	}

	var none struct {
		Run *struct {
			ID string `json:"id"`
		} `json:"run"`
	}

	r.must(t, "engine", "runs.claim", params{}, &none)

	if none.Run != nil {
		t.Errorf("unexpected extra run %s claimed after resume", none.Run.ID)
	}
}

func TestClosingServerWhilePausedStopsPauseWatchersCleanly(t *testing.T) {
	t.Parallel()

	sockets, err := os.MkdirTemp("/tmp", "nr-") //nolint:usetesting // t.TempDir is too long for a Unix socket path.
	if err != nil {
		t.Fatal(err)
	}

	t.Cleanup(func() { _ = os.RemoveAll(sockets) })

	database := filepath.Join(t.TempDir(), "nyte.db")

	server, err := app.New(t.Context(), app.Options{Version: "test", Build: "test", Database: database, Workspace: t.TempDir(), Stop: func() {}})
	if err != nil {
		t.Fatal(err)
	}

	log := slog.New(slog.NewTextHandler(t.Output(), &slog.HandlerOptions{Level: slog.LevelWarn}))
	ownerSocket, engineSocket := filepath.Join(sockets, "o"), filepath.Join(sockets, "e")
	serving, stopServing := context.WithCancel(context.Background())
	served := make(chan error, 1)

	go func() {
		served <- connections.Serve(serving, server.API, log,
			connections.Socket{Path: ownerSocket, Admit: connections.Owner},
			connections.Socket{Path: engineSocket, Admit: connections.Engine})
	}()

	dial := func(socket string) *client.Client {
		deadline := time.Now().Add(10 * time.Second)

		for {
			c, dialErr := client.Dial(t.Context(), socket)
			if dialErr == nil {
				t.Cleanup(func() { _ = c.Close() })

				return c
			}

			if time.Now().After(deadline) {
				t.Fatalf("the server never listened on %s: %v", socket, dialErr)
			}

			time.Sleep(time.Millisecond)
		}
	}

	first := rig{socket: ownerSocket, owner: dial(ownerSocket), engine: dial(engineSocket), server: server}
	claims := first.holding(t)
	chat := first.namedChat(t, "paused-close")

	first.sendTo(t, chat)
	held := take(t, claims)
	first.call(t, held.Run.ID, "call_push")

	if err := server.Pause(t.Context()); err != nil {
		t.Fatal(err)
	}

	if !held.kept() {
		t.Fatal("pause let go of a run with an open tool call")
	}

	stopServing()

	if stopErr := errors.Join(<-served, server.Close()); stopErr != nil {
		t.Fatalf("closing paused server failed: %v", stopErr)
	}

	if err := server.Resume(t.Context()); err != nil {
		t.Errorf("resume after close returned %v, want nil", err)
	}

	second := boot(t, database, sockets)

	var after runRead
	second.must(t, "owner", "chats.read", params{"chat": chat}, &after)

	if len(after.Runs) != 1 || after.Runs[0].Status != "failed" {
		t.Errorf("after restarting from a paused close the chat's runs are %+v, want the open-call run failed", after.Runs)
	}
}
