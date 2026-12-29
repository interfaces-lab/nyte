package app_test

import (
	"context"
	"sync"
	"testing"
	"time"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/internal/nytetest"
)

type heldRun struct {
	claimEvent

	claim *nytetest.Stream
}

type claims struct {
	engine  *nytetest.Client
	pending *nytetest.Stream
}

func holding(engine *nytetest.Client) *claims {
	return &claims{engine: engine, pending: engine.Watch("runs.claim", params{"wait": true})}
}

func (c *claims) take() heldRun {
	claim := c.pending
	event := claim.Next().Decode[claimEvent]("")
	c.pending = c.engine.Watch("runs.claim", params{"wait": true})
	return heldRun{claimEvent: event, claim: claim}
}

func sendTo(t *testing.T, r *nytetest.App, chat string) {
	t.Helper()

	r.Owner().Call("chats.send", params{"chat": chat, "id": nytetest.NewID("entry"), "text": "why does the test fail?"}).AssertOK()
}

func openCall(t *testing.T, engine *nytetest.Client, run, call string) {
	t.Helper()

	engine.Call("runs.append", params{"run": run, "id": nytetest.NewID("entry"), "parts": []params{{"type": "tool_call", "id": call, "name": "shell", "input": params{"command": "git push"}}}}).AssertOK()
}

func TestSleepLetsGoOfRunsOnlyWhereClaimingThemAgainIsSafe(t *testing.T) {
	t.Parallel()

	r := nytetest.New(t)
	claims := holding(r.Engine())

	between, waiting, calling, queued := newChat(r), newChat(r), newChat(r), newChat(r)

	sendTo(t, r, between)
	betweenRun := claims.take()
	openCall(t, r.Engine(), betweenRun.Run.ID, "call_read")
	r.Engine().Call("runs.result", params{"run": betweenRun.Run.ID, "call": "call_read", "text": "read"}).AssertOK()

	sendTo(t, r, waiting)
	waitingRun := claims.take()
	r.Engine().Call("runs.progress", params{"run": waitingRun.Run.ID, "item": "reply", "kind": "text", "text": "half a rep"}).AssertOK()

	sendTo(t, r, calling)
	callingRun := claims.take()
	openCall(t, r.Engine(), callingRun.Run.ID, "call_push")

	if err := r.Server().Pause(t.Context()); err != nil {
		t.Fatal(err)
	}

	betweenRun.claim.End()
	waitingRun.claim.End()

	if callingRun.claim.Answered() {
		t.Error("sleep let go of a run with a tool call open, which would make the call again when it is claimed again")
	}

	r.Engine().Call("runs.append", params{"run": betweenRun.Run.ID, "id": nytetest.NewID("entry"), "parts": []params{{"type": "text", "text": "late"}}}).AssertCode(api.CodeEnded)

	read := r.Owner().Call("chats.read", params{"chat": waiting}).Decode[struct {
		runRead

		Live *struct{} `json:"live"`
	}]("")

	if read.Live != nil {
		t.Error("the reply a run was writing when sleep let go of it still shows, though it is written again after waking")
	}

	sendTo(t, r, queued)

	none := r.Engine().Call("runs.claim", params{}).Decode[struct {
		Run *struct {
			ID string `json:"id"`
		} `json:"run"`
	}]("")

	if none.Run != nil {
		t.Errorf("the engine claimed run %s while the machine slept", none.Run.ID)
	}

	r.Engine().Call("runs.result", params{"run": callingRun.Run.ID, "call": "call_push", "text": "pushed"}).AssertOK()
	callingRun.claim.End()

	waited := r.Owner().Call("chats.read", params{"chat": queued}).Decode[runRead]("")

	if len(waited.Runs) != 1 || waited.Runs[0].Status != "queued" {
		t.Errorf("a run started while the machine slept is %+v, want it queued until the machine wakes", waited.Runs)
	}

	if err := r.Server().Wake(t.Context(), func(context.Context) {}); err != nil {
		t.Fatal(err)
	}

	want := map[string]int{betweenRun.Run.ID: 3, callingRun.Run.ID: 3, waitingRun.Run.ID: 1}
	again := map[string]heldRun{}

	for range 4 {
		got := claims.take()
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

	r.Engine().Call("runs.finish", params{"run": betweenRun.Run.ID}).AssertOK()

	after := r.Owner().Call("chats.read", params{"chat": between}).Decode[runRead]("")

	if len(after.Runs) != 1 || after.Runs[0].Status != "completed" {
		t.Errorf("the run claimed again after waking ended as %+v, want the one run completed", after.Runs)
	}
}

func TestARunStoppedWhileTheMachineSleepsStaysStopped(t *testing.T) {
	t.Parallel()

	r := nytetest.New(t)
	claims := holding(r.Engine())
	chat := newChat(r)

	sendTo(t, r, chat)
	held := claims.take()

	if err := r.Server().Pause(t.Context()); err != nil {
		t.Fatal(err)
	}

	held.claim.End()
	r.Owner().Call("runs.stop", params{"chat": chat, "run": held.Run.ID}).AssertOK()

	if err := r.Server().Wake(t.Context(), func(context.Context) {}); err != nil {
		t.Fatal(err)
	}

	none := r.Engine().Call("runs.claim", params{}).Decode[struct {
		Run *struct {
			ID string `json:"id"`
		} `json:"run"`
	}]("")

	after := r.Owner().Call("chats.read", params{"chat": chat}).Decode[runRead]("")

	if none.Run != nil || len(after.Runs) != 0 {
		t.Errorf("after waking the engine could claim %v and the chat's runs are %+v, want the run, which answered nothing, taken back and nothing to claim", none.Run, after.Runs)
	}
}

func namedChat(t *testing.T, r *nytetest.App, title string) string {
	t.Helper()

	id := nytetest.NewID("chat")
	r.Owner().Call("chats.create", params{"id": id, "title": title}).AssertOK()

	return id
}

func TestConcurrentPauseAndResumeStaySerialized(t *testing.T) {
	t.Parallel()

	r := nytetest.New(t)
	claims := holding(r.Engine())

	waiting, calling := namedChat(t, r, "waiting"), namedChat(t, r, "calling")

	sendTo(t, r, waiting)
	waitingRun := claims.take()

	sendTo(t, r, calling)
	callingRun := claims.take()
	openCall(t, r.Engine(), callingRun.Run.ID, "call_push")

	start := make(chan struct{})
	errs := make(chan error, 16)

	var wg sync.WaitGroup

	for range 8 {
		wg.Go(func() {
			<-start
			errs <- r.Server().Pause(t.Context())
		})
		wg.Go(func() {
			<-start
			errs <- r.Server().Wake(t.Context(), func(context.Context) {})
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

	if err := r.Server().Wake(t.Context(), func(context.Context) {}); err != nil {
		t.Fatal(err)
	}

	after := namedChat(t, r, "after")
	sendTo(t, r, after)

	for {
		got := claims.take()
		if got.Run.ID != waitingRun.Run.ID && got.Run.ID != callingRun.Run.ID {
			r.Engine().Call("runs.finish", params{"run": got.Run.ID}).AssertOK()

			done := r.Owner().Call("chats.read", params{"chat": after}).Decode[runRead]("")

			if len(done.Runs) != 1 || done.Runs[0].Status != "completed" {
				t.Errorf("after concurrent pause and resume the new chat's runs are %+v, want completed", done.Runs)
			}

			return
		}
	}
}

func TestEngineDisconnectWhilePausedQueuesSafeRunsAndFailsOpenCalls(t *testing.T) {
	t.Parallel()

	r := nytetest.New(t)

	dropping := r.Engine().Dial()
	dropClaims := holding(dropping)

	waiting, afterResult, unsafe := namedChat(t, r, "waiting"), namedChat(t, r, "after-result"), namedChat(t, r, "unsafe")

	sendTo(t, r, waiting)
	waitingRun := dropClaims.take()

	sendTo(t, r, afterResult)
	afterResultRun := dropClaims.take()
	openCall(t, dropping, afterResultRun.Run.ID, "call_read")

	sendTo(t, r, unsafe)
	unsafeRun := dropClaims.take()
	openCall(t, dropping, unsafeRun.Run.ID, "call_push")

	watch := r.Owner().Watch("turns.watch", params{"chat": unsafe})
	if err := r.Server().Pause(t.Context()); err != nil {
		t.Fatal(err)
	}

	dropping.Call("runs.result", params{"run": afterResultRun.Run.ID, "call": "call_read", "text": "read"}).AssertOK()

	dropping.Close()
	watch.Until(func(j *nytetest.JSON) bool {
		for _, run := range j.Decode[runRead]("").Runs {
			if run.ID == unsafeRun.Run.ID && run.Status == "failed" {
				return true
			}
		}
		return false
	})
	unsafeTurns := r.Owner().Call("chats.read", params{"chat": unsafe}).Decode[struct {
		Turns []struct {
			ID string `json:"id"`
		} `json:"turns"`
	}]("")

	if len(unsafeTurns.Turns) != 1 {
		t.Fatalf("unsafe chat has %d turns, want 1", len(unsafeTurns.Turns))
	}

	unsafeWork := r.Owner().Call("work.list", params{"chat": unsafe, "turn": unsafeTurns.Turns[0].ID}).Decode[struct {
		Steps []struct {
			Key     string `json:"key"`
			Result  string `json:"result"`
			Outcome string `json:"outcome"`
		} `json:"steps"`
	}]("")

	foundUnknown := false

	for _, step := range unsafeWork.Steps {
		if step.Key == "call:call_push" && step.Result != "" && step.Outcome == "unknown" {
			foundUnknown = true
		}
	}

	if !foundUnknown {
		t.Errorf("open tool call steps are %+v, want call_push recorded with outcome unknown", unsafeWork.Steps)
	}

	claims := holding(r.Engine())

	if err := r.Server().Wake(t.Context(), func(context.Context) {}); err != nil {
		t.Fatal(err)
	}

	want := map[string]int{waitingRun.Run.ID: 1, afterResultRun.Run.ID: 3}
	again := map[string]heldRun{}

	for range len(want) {
		got := claims.take()
		again[got.Run.ID] = got
		r.Engine().Call("runs.finish", params{"run": got.Run.ID}).AssertOK()
	}

	for runID, entries := range want {
		if got, ok := again[runID]; !ok || len(got.History) != entries {
			t.Errorf("after waking run %s was claimed again with %d entries (%t), want %d", runID, len(got.History), ok, entries)
		}
	}

	for _, chat := range []string{waiting, afterResult} {
		after := r.Owner().Call("chats.read", params{"chat": chat}).Decode[runRead]("")

		if len(after.Runs) != 1 || after.Runs[0].Status != "completed" {
			t.Errorf("chat %s runs after resume are %+v, want one completed run", chat, after.Runs)
		}
	}

	if work := r.Owner().Call("server.work", nil).Decode[workRead](""); len(work.Runs) != 0 {
		t.Errorf("after the resumed runs finished the server still has the runs %+v, want none", work.Runs)
	}
}

func TestClosingServerWhilePausedStopsPauseWatchersCleanly(t *testing.T) {
	t.Parallel()

	first := nytetest.New(t)
	server := first.Server()
	claims := holding(first.Engine())
	chat := namedChat(t, first, "paused-close")

	sendTo(t, first, chat)
	held := claims.take()
	openCall(t, first.Engine(), held.Run.ID, "call_push")

	if err := server.Pause(t.Context()); err != nil {
		t.Fatal(err)
	}

	if held.claim.Answered() {
		t.Fatal("pause let go of a run with an open tool call")
	}

	first.Close()
	if err := server.Wake(t.Context(), func(context.Context) {}); err != nil {
		t.Errorf("resume after close returned %v, want nil", err)
	}

	first.Restart()
	after := first.Owner().Call("chats.read", params{"chat": chat}).Decode[runRead]("")

	if len(after.Runs) != 1 || after.Runs[0].Status != "queued" {
		t.Errorf("after restarting from a paused close the chat's runs are %+v, want the open-call run queued again", after.Runs)
	}
}

func TestTheServerWantsTheMacAwakeWhileARunWorksUnlessLetSleep(t *testing.T) {
	t.Parallel()

	r := nytetest.New(t)
	chat := newChat(r)
	awake := r.Server().AwakeWanted(t.Context())
	now := time.Now()

	if wanted, _ := awake(now); wanted {
		t.Fatal("wants the Mac awake with nothing working and nothing connected")
	}

	sendTo(t, r, chat)
	run := claim(r)

	if wanted, _ := awake(now); !wanted {
		t.Fatal("doesn't want the Mac awake while a run works")
	}

	r.Owner().Call("settings.set", params{"id": "agents.sleep", "value": "pause"}).AssertOK()

	if wanted, _ := awake(now); wanted {
		t.Fatal("wants the Mac awake with agents.sleep set to pause")
	}

	r.Owner().Call("settings.set", params{"id": "agents.sleep", "value": "power_adapter"}).AssertOK()

	if wanted, _ := awake(now); !wanted {
		t.Fatal("lets the Mac sleep while a run works with agents.sleep set to power_adapter")
	}

	r.Owner().Call("settings.set", params{"id": "agents.sleep", "value": "keep_awake"}).AssertOK()

	if wanted, _ := awake(now); !wanted {
		t.Fatal("doesn't want the Mac awake with agents.sleep set back to keep_awake")
	}

	r.Engine().Call("runs.finish", params{"run": run.Run.ID}).AssertOK()
	ended := now.Add(10 * time.Minute)
	if wanted, after := awake(ended); !wanted || after != time.Minute {
		t.Fatalf("at the end of a run got awake %t for %s, want a full minute", wanted, after)
	}
	if wanted, after := awake(ended.Add(59 * time.Second)); !wanted || after != time.Second {
		t.Fatalf("after 59 seconds got awake %t for %s, want one more second", wanted, after)
	}
	if wanted, after := awake(ended.Add(time.Minute)); wanted || after != 0 {
		t.Fatalf("after a minute got awake %t with next check in %s, want no hold or timer", wanted, after)
	}
}

func TestARunBetweenChecksRestartsTheMinuteBeforeSleep(t *testing.T) {
	t.Parallel()

	r := nytetest.New(t)
	chat := newChat(r)
	awake := r.Server().AwakeWanted(t.Context())
	now := time.Now()
	awake(now)

	for range 2 {
		sendTo(t, r, chat)
		run := claim(r)
		r.Engine().Call("runs.finish", params{"run": run.Run.ID}).AssertOK()
		now = now.Add(45 * time.Second)
		if wanted, after := awake(now); !wanted || after != time.Minute {
			t.Fatalf("after a short run got awake %t for %s, want a fresh minute", wanted, after)
		}
	}
	if wanted, _ := awake(now.Add(time.Minute)); wanted {
		t.Fatal("wants the Mac awake a minute after the last short run")
	}
}

func TestTheMinuteBeforeSleepStartsWhenTheLastSubagentStops(t *testing.T) {
	t.Parallel()

	r := nytetest.New(t)
	chat := newChat(r)
	awake := r.Server().AwakeWanted(t.Context())
	now := time.Now()
	sendTo(t, r, chat)
	run := claim(r)
	awake(now)
	records := r.Owner().Watch("activity.watch", nil)
	held := r.Engine().Watch("activity.notify", params{"id": chat, "chat": chat, "app": "subagent", "state": "working"})
	records.Until(func(j *nytetest.JSON) bool { return len(j.Decode[[]struct{}]("records")) == 1 })
	r.Engine().Call("runs.finish", params{"run": run.Run.ID}).AssertOK()

	if wanted, after := awake(now.Add(time.Minute)); !wanted || after != 0 {
		t.Fatalf("while a subagent works got awake %t with next check in %s, want a hold without a timer", wanted, after)
	}

	held.Cancel()
	held.End().AssertCode(api.CodeCanceled)
	records.Until(func(j *nytetest.JSON) bool { return len(j.Decode[[]struct{}]("records")) == 0 })
	if wanted, after := awake(now.Add(2 * time.Minute)); !wanted || after != time.Minute {
		t.Fatalf("after the subagent stopped got awake %t for %s, want a full minute", wanted, after)
	}
}
