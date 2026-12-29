package activity_test

import (
	"context"
	"errors"
	"slices"
	"testing"
	"time"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/internal/id"
	"github.com/interfaces-lab/nyte/server/internal/nytetest"
	"github.com/interfaces-lab/nyte/server/internal/nytetest/enginetest"
	"github.com/interfaces-lab/nyte/server/modules/activity"
)

type params = nytetest.Params

type record struct {
	ID      string   `json:"id"`
	App     string   `json:"app"`
	State   string   `json:"state"`
	Kind    string   `json:"kind"`
	Title   string   `json:"title"`
	Late    bool     `json:"late"`
	Actions []action `json:"actions"`
}

type action struct {
	ID    string `json:"id"`
	Label string `json:"label"`
}

type act struct {
	Action string `json:"action"`
	Text   string `json:"text"`
}

func until(stream *nytetest.Stream, holds func([]record) bool) []record {
	return stream.Until(func(event *nytetest.JSON) bool {
		return holds(event.Decode[[]record]("records"))
	}).Decode[[]record]("records")
}

func shows(id string) func([]record) bool {
	return func(records []record) bool {
		return slices.ContainsFunc(records, func(r record) bool { return r.ID == id })
	}
}

func lacks(id string) func([]record) bool {
	return func(records []record) bool { return !shows(id)(records) }
}

var approval = params{
	"id": "mcp/github", "app": "mcp", "state": "blocked", "kind": "permission", "title": "Use github's tools?",
	"actions": []params{{"id": "allow", "label": "Allow"}, {"id": "deny", "label": "Deny"}},
}

func TestAnActTheRecordDoesntOfferIsRefusedAndTheRecordKeepsWaiting(t *testing.T) {
	t.Parallel()

	app := nytetest.New(t)
	owner := app.Owner()
	seen := owner.Watch("activity.watch", params{})
	engine := app.Engine()
	held := engine.Watch("activity.notify", approval)
	question := engine.Watch("activity.notify", params{"id": "ask/1", "app": "agent", "state": "blocked", "kind": "question", "title": "Which branch?"})

	until(seen, func(records []record) bool {
		return shows("mcp/github")(records) && shows("ask/1")(records)
	})

	owner.Call("activity.act", params{"id": "mcp/github", "text": "yes"}).AssertCode(api.CodeBadRequest)

	owner.Call("activity.act", params{"id": "ask/1", "text": "main"}).AssertOK()

	if got := question.Next().Decode[act](""); got != (act{Text: "main"}) {
		t.Errorf("the question's holder got %+v, want the text main", got)
	}

	until(seen, func(records []record) bool {
		return shows("mcp/github")(records) && lacks("ask/1")(records)
	})
	held.AssertNoMore()
}

func TestASecretRecordTakesEitherTextOrAnOfferedAction(t *testing.T) {
	t.Parallel()

	app := nytetest.New(t)
	owner := app.Owner()
	seen := owner.Watch("activity.watch", params{})
	engine := app.Engine()
	typed := engine.Watch("activity.notify", params{
		"id": "secret/1", "app": "agent", "state": "blocked", "kind": "secret", "title": "API key",
		"actions": []params{{"id": "decline", "label": "Decline"}},
	})
	declined := engine.Watch("activity.notify", params{
		"id": "secret/2", "app": "agent", "state": "blocked", "kind": "secret", "title": "API key",
		"actions": []params{{"id": "decline", "label": "Decline"}},
	})
	plain := engine.Watch("activity.notify", params{
		"id": "secret/3", "app": "agent", "state": "blocked", "kind": "secret", "title": "Token",
	})

	shown := until(seen, func(records []record) bool {
		return shows("secret/1")(records) && shows("secret/2")(records) && shows("secret/3")(records)
	})
	for _, rec := range shown {
		if rec.Kind != "secret" {
			t.Errorf("record %q has kind %q, want secret", rec.ID, rec.Kind)
		}
	}

	for _, c := range []struct {
		name  string
		given params
	}{
		{"both text and action", params{"id": "secret/1", "text": "sk-123", "action": "decline"}},
		{"neither text nor action", params{"id": "secret/1"}},
		{"an unoffered action", params{"id": "secret/1", "action": "skip"}},
		{"an action for a secret without actions", params{"id": "secret/3", "action": "decline"}},
	} {
		t.Log(c.name)
		owner.Call("activity.act", c.given).AssertCode(api.CodeBadRequest)
	}

	owner.Call("activity.act", params{"id": "secret/1", "text": "sk-123"}).AssertOK()

	if got := typed.Next().Decode[act](""); got != (act{Text: "sk-123"}) {
		t.Errorf("the secret's holder got %+v, want the text sk-123", got)
	}

	until(seen, func(records []record) bool {
		return lacks("secret/1")(records) && shows("secret/2")(records) && shows("secret/3")(records)
	})

	owner.Call("activity.act", params{"id": "secret/1", "action": "decline"}).AssertCode(api.CodeNotFound)

	owner.Call("activity.act", params{"id": "secret/2", "action": "decline"}).AssertOK()

	if got := declined.Next().Decode[act](""); got != (act{Action: "decline"}) {
		t.Errorf("the declined secret's holder got %+v, want the action decline", got)
	}

	until(seen, lacks("secret/2"))

	owner.Call("activity.act", params{"id": "secret/2", "text": "sk-123"}).AssertCode(api.CodeNotFound)

	owner.Call("activity.act", params{"id": "secret/3", "text": "sk-456"}).AssertOK()

	if got := plain.Next().Decode[act](""); got != (act{Text: "sk-456"}) {
		t.Errorf("the actionless secret's holder got %+v, want the text sk-456", got)
	}

	until(seen, lacks("secret/3"))
	typed.AssertNoMore()
	plain.AssertNoMore()
}

func TestARecordGoesWithItsHolderUnlessItIsDoneOrFailed(t *testing.T) {
	t.Parallel()

	app := nytetest.New(t)
	owner := app.Owner()
	seen := owner.Watch("activity.watch", params{})
	engine := app.Engine()
	working := engine.Watch("activity.notify", params{"id": "job/1", "app": "job", "state": "working", "actions": []params{{"id": "stop", "label": "Stop"}}})
	finished := engine.Watch("activity.notify", params{"id": "job/2", "app": "job", "state": "done", "msg": "exited with code 0"})

	until(seen, func(records []record) bool { return shows("job/1")(records) && shows("job/2")(records) })

	working.Cancel()
	working.End().AssertCode(api.CodeCanceled)

	until(seen, func(records []record) bool {
		return lacks("job/1")(records) && shows("job/2")(records)
	})

	finished.Cancel()
	finished.End().AssertCode(api.CodeCanceled)

	until(seen, shows("job/2"))

	owner.Call("activity.act", params{"id": "job/2", "text": "ok"}).AssertCode(api.CodeConflict)
}

func TestOnlyABlockedRecordTakesAKind(t *testing.T) {
	t.Parallel()

	app := nytetest.New(t)
	seen := app.Owner().Watch("activity.watch", params{})
	engine := app.Engine()

	for _, state := range []string{"idle", "working", "done", "error"} {
		engine.Watch("activity.notify", params{"id": "ask/" + state, "app": "agent", "state": state, "kind": "question"}).End().AssertCode(api.CodeBadRequest)
	}

	engine.Watch("activity.notify", params{"id": "ask/plain", "app": "agent", "state": "blocked", "title": "Ready?"})

	until(seen, func(records []record) bool { return len(records) == 1 && records[0].ID == "ask/plain" })
}

func TestNotifyingAgainReplacesTheRecordAndOnlyItsConnectionMay(t *testing.T) {
	t.Parallel()

	app := nytetest.New(t)
	owner := app.Owner()
	seen := owner.Watch("activity.watch", params{})
	engine := app.Engine()
	first := engine.Watch("activity.notify", params{"id": "mcp/github", "app": "mcp", "state": "working", "title": "Connecting"})

	until(seen, shows("mcp/github"))

	engine.Dial().Call("activity.notify", params{"id": "mcp/github", "app": "mcp", "state": "error"}).AssertCode(api.CodeConflict)

	second := engine.Watch("activity.notify", params{"id": "mcp/github", "app": "mcp", "state": "idle", "title": "Connected"})

	first.End().AssertOK()

	until(seen, func(records []record) bool {
		return len(records) == 1 && records[0].State == "idle" && records[0].Title == "Connected"
	})

	second.Cancel()
	second.End().AssertCode(api.CodeCanceled)

	until(seen, lacks("mcp/github"))
}

func newActivity(t *testing.T, steer activity.Steer) *activity.Activity {
	t.Helper()

	doing, err := activity.New(activity.Options{Steer: steer, Wake: func(id.Chat) {}, Blocked: func(id.Chat) {}})
	if err != nil {
		t.Fatal(err)
	}
	return doing
}

func TestWorkingSubagentsReportsStartsAndStopsButNotProgress(t *testing.T) {
	t.Parallel()

	doing := newActivity(t, func(context.Context, id.Chat, string, string) error { return nil })
	_, idle := doing.WorkingSubagents()
	record := activity.Record{ID: "review", App: "subagent", State: activity.StateWorking, Chat: new(id.NewChat())}
	holder, err := doing.Hold(record)
	if err != nil {
		t.Fatal(err)
	}
	select {
	case <-idle:
	default:
		t.Fatal("starting a subagent didn't wake the watcher")
	}
	count, running := doing.WorkingSubagents()
	if count != 1 {
		t.Fatalf("got %d working subagents, want 1", count)
	}
	record.Msg = "checking tests"
	holder.Update(record)
	replacement, err := doing.Hold(record)
	if err != nil {
		t.Fatal(err)
	}
	holder.Release()
	select {
	case <-running:
		t.Fatal("reporting progress woke the watcher")
	default:
	}
	replacement.Release()
	select {
	case <-running:
	default:
		t.Fatal("releasing the last subagent didn't wake the watcher")
	}
	if count, _ := doing.WorkingSubagents(); count != 0 {
		t.Fatalf("got %d working subagents after release, want 0", count)
	}
}

func TestWorkingSubagentsKeepsCountingAfterOneFinishes(t *testing.T) {
	t.Parallel()

	doing := newActivity(t, func(context.Context, id.Chat, string, string) error { return nil })
	hold := func(name string, state activity.State) *activity.Holder {
		t.Helper()
		holder, err := doing.Hold(activity.Record{ID: name, App: "subagent", State: state, Chat: new(id.NewChat())})
		if err != nil {
			t.Fatal(err)
		}
		return holder
	}
	check := func(want int) {
		t.Helper()
		if got, _ := doing.WorkingSubagents(); got != want || len(doing.Subagents()) != want {
			t.Fatalf("counted %d working subagents, listed %d, want %d", got, len(doing.Subagents()), want)
		}
	}
	first := hold("first", activity.StateWorking)
	second := hold("second", activity.StateWorking)
	check(2)
	hold("first", activity.StateDone).Release()
	first.Release()
	check(1)
	second.Release()
	check(0)
}

func TestAnActOnABlockedRecordFailsWhenItsHolderLetsGoBeforeTakingIt(t *testing.T) {
	t.Parallel()

	doing := newActivity(t, func(context.Context, id.Chat, string, string) error { return nil })
	owner := nytetest.NewRegistry(t, api.NewRegistry(doing.Methods()...)).Owner()
	seen := owner.Watch("activity.watch", params{})

	holder, err := doing.Hold(activity.Record{ID: "mcp/github", App: "mcp", State: activity.StateBlocked, Kind: activity.KindPermission, Title: "Use github's tools?", Actions: []activity.Action{{ID: "allow", Label: "Allow"}}})
	if err != nil {
		t.Fatal(err)
	}

	until(seen, shows("mcp/github"))

	acted := owner.Watch("activity.act", params{"id": "mcp/github", "action": "allow"})

	until(seen, lacks("mcp/github"))

	holder.Release()

	acted.End().AssertCode(api.CodeConflict)
}

func TestQuestionsHandOffBetweenTwoOwnerConnections(t *testing.T) {
	t.Parallel()
	a := nytetest.New(t)
	desktop, phone := a.Owner(), a.Owner().Dial()
	first, second := desktop.Watch("activity.watch", nil), phone.Watch("activity.watch", nil)
	first.Next().Count("records", 0)
	second.Next().Count("records", 0)
	questions := []params{
		{"question": "Runtime?", "options": []params{{"label": "Go"}, {"label": "Node"}}},
		{"question": "Checks?", "multiple": true, "options": []params{{"label": "Lint"}, {"label": "Test"}}},
	}
	held := a.Engine().Watch("activity.notify", params{"id": "setup", "app": "agent", "state": "blocked", "kind": "question", "questions": questions})
	first.Next().Equals("records.0.questions", questions)
	second.Next().Equals("records.0.questions", questions)
	phone.Call("activity.act", params{"id": "setup", "answers": [][]string{{"Go", "Node"}, {"Lint"}}}).AssertCode(api.CodeBadRequest)
	answers := [][]string{{"Go"}, {"Lint", "Test"}}
	onPhone := phone.Watch("activity.act", params{"id": "setup", "answers": answers})
	onDesktop := desktop.Watch("activity.act", params{"id": "setup", "dismiss": true})
	reply := held.Next()
	if onPhone.End().Err() == nil {
		onDesktop.End().AssertCode(api.CodeNotFound)
		reply.Equals("answers", answers).Missing("dismiss")
	} else {
		onPhone.End().AssertCode(api.CodeNotFound)
		onDesktop.End().AssertOK()
		reply.Equals("dismiss", true).Missing("answers")
	}
	first.Next().Count("records", 0)
	second.Next().Count("records", 0)
}

func newChat(app *nytetest.App) string {
	chat := nytetest.NewID("chat")
	app.Owner().Call("chats.create", params{"id": chat}).AssertOK()

	return chat
}

func TestALateQuestionsAnswerReachesItsChatAfterTheAskerHasGone(t *testing.T) {
	t.Parallel()

	app := nytetest.New(t)
	owner := app.Owner()
	seen := owner.Watch("activity.watch", params{})
	chat := newChat(app)
	owner.Call("chats.send", params{"chat": chat, "id": nytetest.NewID("entry"), "text": "set it up"}).AssertOK()
	engine := enginetest.New(app)
	run := engine.Claim()

	worker := app.Engine().Dial()
	held := worker.Watch("activity.notify", params{
		"id": "ask/late", "app": "agent", "state": "blocked", "kind": "question", "title": "Branch, Checks", "chat": chat, "run": run.ID,
		"questions": []params{
			{"question": "Which branch?", "options": []params{{"label": "main"}, {"label": "dev"}}},
			{"question": "Which checks?", "multiple": true, "options": []params{{"label": "Test"}, {"label": "Lint"}}},
		},
	})
	until(seen, shows("ask/late"))

	app.Engine().Call("activity.leave", params{"id": "ask/late"}).AssertCode(api.CodeConflict)
	worker.Call("activity.leave", params{"id": "ask/late"}).AssertOK()
	held.End().AssertOK()

	until(seen, func(records []record) bool {
		return slices.ContainsFunc(records, func(r record) bool { return r.ID == "ask/late" && r.Late && r.State == "blocked" })
	})

	worker.Close()

	owner.Call("activity.act", params{"id": "ask/late", "answers": [][]string{{""}, {"Test", "Lint"}}}).AssertOK()
	until(seen, lacks("ask/late"))
	owner.Call("activity.act", params{"id": "ask/late", "dismiss": true}).AssertCode(api.CodeNotFound)

	said := "The user answered your earlier question:\nWhich branch?: Unanswered\nWhich checks?: Lint, Test"
	owner.Call("chats.read", params{"chat": chat}).JSON().Count("inbox", 1).Equals("inbox.0.text", said).Equals("inbox.0.delivery", "steer").
		Equals("inbox.0.answers.question", "Branch, Checks")

	run.Finish()
	engine.Claim()
	owner.Call("chats.read", params{"chat": chat}).JSON().Count("turns", 2).Missing("turns.0.answers").
		Equals("turns.1.text", said).Equals("turns.1.answers.question", "Branch, Checks")
}

func TestALateQuestionOnAnIdleChatStartsARunAndADismissalSendsNothing(t *testing.T) {
	t.Parallel()

	app := nytetest.New(t)
	owner := app.Owner()
	seen := owner.Watch("activity.watch", params{})
	chat := newChat(app)
	engine := app.Engine()
	asked := func(id string) *nytetest.Stream {
		return engine.Watch("activity.notify", params{"id": id, "app": "agent", "state": "blocked", "kind": "question", "title": "Ask", "chat": chat, "questions": []params{{"question": "Name?"}}})
	}
	dismissed, answered := asked("ask/dismissed"), asked("ask/answered")
	loose := engine.Watch("activity.notify", params{"id": "ask/loose", "app": "agent", "state": "blocked", "kind": "question", "title": "Which?"})
	permission := engine.Watch("activity.notify", approval)

	until(seen, func(records []record) bool {
		return shows("ask/dismissed")(records) && shows("ask/answered")(records) && shows("ask/loose")(records) && shows("mcp/github")(records)
	})

	engine.Call("activity.leave", params{"id": "ask/nobody"}).AssertCode(api.CodeNotFound)
	engine.Call("activity.leave", params{"id": "ask/loose"}).AssertCode(api.CodeBadRequest)
	engine.Call("activity.leave", params{"id": "mcp/github"}).AssertCode(api.CodeBadRequest)

	for _, left := range []string{"ask/dismissed", "ask/answered"} {
		engine.Call("activity.leave", params{"id": left}).AssertOK()
	}
	dismissed.End().AssertOK()
	answered.End().AssertOK()

	owner.Call("activity.act", params{"id": "ask/dismissed", "dismiss": true}).AssertOK()
	until(seen, lacks("ask/dismissed"))
	owner.Call("chats.read", params{"chat": chat}).JSON().Count("turns", 0).Count("inbox", 0)

	owner.Call("activity.act", params{"id": "ask/answered", "text": "  Nyte  "}).AssertOK()
	enginetest.New(app).Claim()
	owner.Call("chats.read", params{"chat": chat}).JSON().Count("turns", 1).Equals("turns.0.text", "The user answered your earlier question:\nName?: Nyte").
		Equals("turns.0.answers.question", "Name?")

	loose.AssertNoMore()
	permission.AssertNoMore()
}

func TestALateAnswerThatCantReachItsChatStaysForAnotherUnlessTheChatIsGone(t *testing.T) {
	t.Parallel()

	asked, outcome := make(chan string), make(chan error)
	doing := newActivity(t, func(_ context.Context, _ id.Chat, _, text string) error {
		select {
		case asked <- text:
		case <-t.Context().Done():
			return t.Context().Err()
		}

		select {
		case err := <-outcome:
			return err
		case <-t.Context().Done():
			return t.Context().Err()
		}
	})
	steered := func() string {
		t.Helper()

		select {
		case text := <-asked:
			return text
		case <-time.After(nytetest.Patience):
			t.Fatalf("no answer reached a chat within %s", nytetest.Patience)

			return ""
		}
	}
	app := nytetest.NewRegistry(t, api.NewRegistry(doing.Methods()...))
	owner, engine := app.Owner(), app.Engine()
	seen := owner.Watch("activity.watch", params{})

	for _, left := range []string{"ask/kept", "ask/gone"} {
		held := engine.Watch("activity.notify", params{"id": left, "app": "agent", "state": "blocked", "kind": "question", "chat": nytetest.NewID("chat"), "questions": []params{{"question": "Name?"}}})
		until(seen, shows(left))
		engine.Call("activity.leave", params{"id": left}).AssertOK()
		held.End().AssertOK()
	}

	failing := owner.Watch("activity.act", params{"id": "ask/kept", "text": "Nyte"})
	if got, want := steered(), "The user answered your earlier question:\nName?: Nyte"; got != want {
		t.Errorf("the chat was sent %q, want %q", got, want)
	}
	owner.Call("activity.act", params{"id": "ask/kept", "dismiss": true}).AssertCode(api.CodeConflict)
	outcome <- errors.New("the disk is full")
	failing.End().AssertCode(api.CodeInternal)

	kept := owner.Watch("activity.watch", params{}).Next().Decode[[]record]("records")
	if !slices.ContainsFunc(kept, func(r record) bool { return r.ID == "ask/kept" && r.Late && r.State == "blocked" }) {
		t.Errorf("after a failed answer the owner sees %+v, want ask/kept still late and blocked", kept)
	}

	retried := owner.Watch("activity.act", params{"id": "ask/kept", "text": "Nyte"})
	steered()
	outcome <- nil
	retried.End().AssertOK()
	until(seen, lacks("ask/kept"))

	gone := owner.Watch("activity.act", params{"id": "ask/gone", "text": "Nyte"})
	steered()
	outcome <- &api.Error{Code: api.CodeNotFound, Message: "the chat doesn't exist"}
	gone.End().AssertCode(api.CodeNotFound)
	until(seen, lacks("ask/gone"))
	owner.Call("activity.act", params{"id": "ask/gone", "text": "Nyte"}).AssertCode(api.CodeNotFound)
}

func TestDeletingAChatWithdrawsItsLateQuestionsAndArchivingKeepsThem(t *testing.T) {
	t.Parallel()

	app := nytetest.New(t)
	owner, engine := app.Owner(), app.Engine()
	seen := owner.Watch("activity.watch", params{})
	deleted, archived := newChat(app), newChat(app)

	for left, chat := range map[string]string{"ask/deleted": deleted, "ask/archived": archived} {
		held := engine.Watch("activity.notify", params{"id": left, "app": "agent", "state": "blocked", "kind": "question", "chat": chat, "questions": []params{{"question": "Name?"}}})
		until(seen, shows(left))
		engine.Call("activity.leave", params{"id": left}).AssertOK()
		held.End().AssertOK()
	}

	owner.Call("chats.archive", params{"chat": archived, "archived": true}).AssertOK()
	owner.Call("chats.delete", params{"chat": deleted}).AssertOK()

	if left := until(seen, lacks("ask/deleted")); !shows("ask/archived")(left) {
		t.Errorf("after the delete the owner sees %+v, want ask/archived still there", left)
	}
	owner.Call("activity.act", params{"id": "ask/deleted", "text": "Nyte"}).AssertCode(api.CodeNotFound)

	owner.Call("activity.act", params{"id": "ask/archived", "text": "Nyte"}).AssertOK()
	enginetest.New(app).Claim()
	owner.Call("chats.read", params{"chat": archived}).JSON().Count("turns", 1).Equals("turns.0.text", "The user answered your earlier question:\nName?: Nyte")
}
