package push_test

import (
	"net/http"
	"runtime"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/interfaces-lab/nyte/server/nytetest"
	"github.com/interfaces-lab/nyte/server/nytetest/apnstest"
	"github.com/interfaces-lab/nyte/server/nytetest/enginetest"
	"github.com/interfaces-lab/nyte/server/push"
)

type params = nytetest.Params

var (
	phoneToken = strings.Repeat("a1", 32)
	ipadToken  = strings.Repeat("b2", 32)
	liveToken  = strings.Repeat("c3", 40)
	startToken = strings.Repeat("d4", 40)
)

func start(t *testing.T) (*apnstest.APNs, *nytetest.App) {
	t.Helper()
	apple := apnstest.New(t)
	app := nytetest.New(t, apple.Option())
	apple.Configure(app)
	return apple, app
}

func chat(app *nytetest.App, title string) string {
	created := nytetest.NewID("chat")
	app.Owner().Call("chats.create", params{"id": created, "title": title}).AssertOK()
	return created
}

func send(app *nytetest.App, chat, text string) {
	app.Owner().Call("chats.send", params{"chat": chat, "id": nytetest.NewID("entry"), "text": text}).AssertOK()
}

func ask(app *nytetest.App, record, kind, chat string) *nytetest.Stream {
	return app.Engine().Watch("activity.notify", params{"id": record, "app": "agent", "state": "blocked", "kind": kind, "title": "Which branch?", "chat": chat})
}

func devices(t *testing.T, app *nytetest.App, want func([]push.Registered) bool) []push.Registered {
	t.Helper()
	deadline := time.Now().Add(nytetest.Patience)
	for {
		listed := app.Owner().Call("push.devices", params{}).Decode[[]push.Registered]("devices")
		if want(listed) {
			return listed
		}
		if time.Now().After(deadline) {
			t.Fatalf("push.devices never showed what the test wanted; last %+v", listed)
		}
		runtime.Gosched()
	}
}

func TestAPairedDeviceIsAlertedWhenAChatNeedsTheOwner(t *testing.T) {
	t.Parallel()

	apple, app := start(t)
	server := app.Owner().Call("server.version", params{}).String("id")
	app.Device("nodekey:phone", "Phone").Call("push.register", params{"topic": "dev.nyte.ios", "environment": "production", "token": phoneToken}).AssertOK()
	app.Device("nodekey:ipad", "iPad").Call("push.register", params{"topic": "dev.nyte.ios.dev", "environment": "sandbox", "token": strings.ToUpper(ipadToken)}).AssertOK()

	waiting := chat(app, "Ship the release")
	ask(app, "ask/1", "question", waiting)

	got := map[string]apnstest.Push{}
	for range 2 {
		push := apple.Next()
		got[push.Token] = push
	}
	phone, ipad := got[phoneToken], got[ipadToken]
	if phone.Environment != "production" || phone.Topic != "dev.nyte.ios" || ipad.Environment != "sandbox" || ipad.Topic != "dev.nyte.ios.dev" {
		t.Fatalf("the phone's push went to %s for %q and the iPad's to %s for %q; want each to its own environment and app", phone.Environment, phone.Topic, ipad.Environment, ipad.Topic)
	}
	for _, push := range []apnstest.Push{phone, ipad} {
		if !push.HTTP2 || !push.Signed || push.Type != "alert" || push.Priority != "10" {
			t.Errorf("a push went over HTTP/2 %v, signed %v, as %q at priority %q; want a signed HTTP/2 alert at 10", push.HTTP2, push.Signed, push.Type, push.Priority)
		}
		push.JSON.
			Equals("aps.alert.title", "Ship the release").
			Equals("aps.alert.body", "Needs your answer").
			Equals("aps.category", "needs-you").
			Equals("aps.thread-id", waiting).
			Equals("nyte.server", server).
			Equals("nyte.chat", waiting).
			Equals("nyte.record", "ask/1").
			Equals("nyte.kind", "question")
	}

	ask(app, "ask/2", "permission", waiting)
	apple.Next().JSON.Equals("aps.alert.body", "Needs your approval").Equals("nyte.record", "ask/2")
}

func TestRunsThatEndAlertAsTheNotificationSettingsSay(t *testing.T) {
	t.Parallel()

	apple, app := start(t)
	app.Device("nodekey:phone", "Phone").Call("push.register", params{"topic": "dev.nyte.ios", "environment": "production", "token": phoneToken}).AssertOK()
	engine := enginetest.New(app)
	worked := chat(app, "Fix the build")

	send(app, worked, "fix it")
	engine.Claim().Finish()
	send(app, worked, "try again")
	engine.Claim().Fail("the model gave up\n  after three tries")

	failed := apple.Next()
	failed.JSON.
		Equals("aps.category", "failed").
		Equals("aps.alert.title", "Fix the build").
		Equals("aps.alert.body", "Failed: the model gave up after three tries").
		Has("nyte.run")

	app.Owner().Call("settings.set", params{"id": "notifications.done", "value": true}).AssertOK()
	send(app, worked, "once more")
	engine.Claim().Finish()
	apple.Next().JSON.Equals("aps.category", "done").Equals("aps.alert.body", "Done")

	app.Owner().Call("settings.set", params{"id": "notifications.enabled", "value": false}).AssertOK()
	send(app, worked, "and again")
	engine.Claim().Finish()
	app.Owner().Call("settings.set", params{"id": "notifications.enabled", "value": true}).AssertOK()
	ask(app, "ask/1", "secret", worked)
	apple.Next().JSON.Equals("aps.category", "needs-you").Equals("aps.alert.body", "Needs a secret")
}

func TestADeviceInTheForegroundIsSentNothing(t *testing.T) {
	t.Parallel()

	apple, app := start(t)
	// The server goes through the devices by key, so the iPad's turn has
	// passed by the time the phone is pushed.
	ipad := app.Device("nodekey:ipad", "iPad")
	ipad.Call("push.register", params{"topic": "dev.nyte.ios", "environment": "production", "token": ipadToken}).AssertOK()
	app.Device("nodekey:phone", "Phone").Call("push.register", params{"topic": "dev.nyte.ios", "environment": "production", "token": phoneToken}).AssertOK()
	front := ipad.Watch("push.foreground", params{})
	front.Next()
	app.Owner().Call("push.devices", params{}).JSON().Equals("devices.0.device", "nodekey:ipad").Equals("devices.0.foreground", true)

	waiting := chat(app, "Ship the release")
	ask(app, "ask/1", "question", waiting)
	if got := apple.Next(); got.Token != phoneToken {
		t.Fatalf("the iPad in the foreground was pushed %s", got.JSON.Raw(""))
	}

	front.Cancel()
	front.End()
	ask(app, "ask/2", "question", waiting)
	for range 2 {
		if got := apple.Next(); got.JSON.String("nyte.record") != "ask/2" {
			t.Errorf("after the iPad left the foreground it was pushed %s, want only ask/2", got.JSON.Raw(""))
		}
	}
}

func TestTheLiveActivityFollowsTheChatsThatWorkAndWait(t *testing.T) {
	t.Parallel()

	apple, app := start(t)
	engine := enginetest.New(app)
	worked := chat(app, "Port the server")
	send(app, worked, "go")
	app.Device("nodekey:phone", "Phone").Call("push.register", params{"topic": "dev.nyte.ios", "environment": "production", "activity_token": liveToken}).AssertOK()

	working := apple.Next()
	if working.Token != liveToken || working.Type != "liveactivity" || working.Topic != "dev.nyte.ios.push-type.liveactivity" || working.Priority != "5" || !working.Signed {
		t.Fatalf("the Live Activity was pushed to a token of its own %v, as %q for %q at %q, signed %v", working.Token == liveToken, working.Type, working.Topic, working.Priority, working.Signed)
	}
	working.JSON.
		Equals("aps.event", "update").
		Has("aps.stale-date").
		Equals("aps.content-state.props.working_count", 1).
		Equals("aps.content-state.props.working.0.chat", worked).
		Equals("aps.content-state.props.working.0.title", "Port the server").
		Has("aps.content-state.props.working.0.since").
		Equals("aps.content-state.props.waiting_count", 0)

	run := engine.Claim()
	asked := ask(app, "ask/1", "question", worked)
	apple.Until(func(p apnstest.Push) bool {
		return p.JSON.Decode[int]("aps.content-state.props.waiting_count") == 1
	}).JSON.
		Equals("aps.content-state.props.waiting.0.chat", worked).
		Equals("aps.content-state.props.waiting.0.kind", "question").
		Equals("aps.content-state.props.working_count", 0)

	asked.Cancel()
	run.Finish()
	apple.Until(func(p apnstest.Push) bool { return p.JSON.String("aps.event") == "end" }).JSON.
		Has("aps.dismissal-date").
		Equals("aps.content-state.props.working_count", 0).
		Equals("aps.content-state.props.waiting_count", 0)

	devices(t, app, func(listed []push.Registered) bool { return len(listed) == 0 })
}

func TestAPushToStartTokenStartsTheLiveActivity(t *testing.T) {
	t.Parallel()

	apple, app := start(t)
	app.Device("nodekey:phone", "Phone").Call("push.register", params{
		"topic": "dev.nyte.ios", "environment": "production", "start_token": startToken,
		"attributes_type": "VoltraDynamicLiveActivity_work", "attributes": params{"name": "nyte-work", "deepLinkUrl": "nyte://"},
	}).AssertOK()

	worked := chat(app, "Port the server")
	send(app, worked, "go")
	started := apple.Next()
	if started.Token != startToken || started.Type != "liveactivity" || started.Priority != "10" {
		t.Fatalf("the start went to the start token %v as %q at %q", started.Token == startToken, started.Type, started.Priority)
	}
	started.JSON.
		Equals("aps.event", "start").
		Equals("aps.attributes-type", "VoltraDynamicLiveActivity_work").
		Equals("aps.attributes.name", "nyte-work").
		Equals("aps.alert.title", "Port the server").
		Equals("aps.alert.body", "Working").
		Equals("aps.content-state.props.working_count", 1)
}

func TestOnlyAPairedDeviceRegistersAndItsTokensStayOnTheServer(t *testing.T) {
	t.Parallel()

	_, app := start(t)
	app.Owner().Call("push.register", params{"topic": "dev.nyte.ios", "environment": "production", "token": phoneToken}).AssertCode("bad_request")

	phone := app.Device("nodekey:phone", "Phone")
	for _, refused := range []params{
		{"topic": "dev.nyte.ios", "environment": "production", "token": "not hex"},
		{"topic": "not a bundle", "environment": "production", "token": phoneToken},
		{"topic": "dev.nyte.ios", "environment": "staging", "token": phoneToken},
		{"topic": "dev.nyte.ios", "environment": "production"},
		{"topic": "dev.nyte.ios", "environment": "production", "start_token": startToken},
		{"topic": "dev.nyte.ios", "environment": "production", "token": phoneToken, "attributes_type": "Work"},
	} {
		phone.Call("push.register", refused).AssertCode("bad_request")
	}

	phone.Call("push.register", params{"topic": "dev.nyte.ios", "environment": "production", "token": phoneToken, "activity_token": liveToken}).AssertOK()
	listed := app.Owner().Call("push.devices", params{})
	if raw := string(listed.JSON().Raw("")); strings.Contains(raw, phoneToken) || strings.Contains(raw, liveToken) {
		t.Fatalf("push.devices sent a token: %s", raw)
	}
	listed.JSON().
		Equals("devices.0.device", "nodekey:phone").
		Equals("devices.0.name", "Phone").
		Equals("devices.0.environment", "production").
		Equals("devices.0.alerts", true).
		Equals("devices.0.activity", true).
		Missing("devices.0.start")

	phone.Call("push.unregister", params{}).AssertOK()
	app.Owner().Call("push.devices", params{}).JSON().Count("devices", 0)
}

func TestATokenAPNsNoLongerTakesIsForgotten(t *testing.T) {
	t.Parallel()

	apple, app := start(t)
	app.Device("nodekey:phone", "Phone").Call("push.register", params{"topic": "dev.nyte.ios", "environment": "production", "token": phoneToken}).AssertOK()
	apple.Refuse(phoneToken, http.StatusGone, "Unregistered")

	ask(app, "ask/1", "question", chat(app, "Ship the release"))
	apple.Next()
	devices(t, app, func(listed []push.Registered) bool { return len(listed) == 0 })
}

func TestADeviceTheServerNoLongerPairsLosesItsRegistration(t *testing.T) {
	t.Parallel()

	_, app := start(t)
	app.Device("nodekey:phone", "Phone").Call("push.register", params{"topic": "dev.nyte.ios", "environment": "production", "token": phoneToken}).AssertOK()
	app.Owner().Call("push.devices", params{}).JSON().Count("devices", 1)

	app.Restart()
	app.Owner().Call("push.devices", params{}).JSON().Count("devices", 0)
}

func TestPushTestSaysWhetherTheKeyWorksAndTheKeyIsNeverSent(t *testing.T) {
	t.Parallel()

	apple := apnstest.New(t)
	app := nytetest.New(t, apple.Option())
	app.Device("nodekey:phone", "Phone").Call("push.register", params{"topic": "dev.nyte.ios", "environment": "production", "token": phoneToken}).AssertOK()
	app.Owner().Call("push.test", params{}).AssertCode("conflict")

	apple.Configure(app)
	app.Owner().Call("push.test", params{}).JSON().
		Equals("devices.0.device", "nodekey:phone").
		Equals("devices.0.sent", true)
	apple.Next().JSON.Equals("aps.category", "test")

	app.Owner().Call("settings.set", params{"id": push.SettingKeyID, "value": "WRONGKEY00"}).AssertOK()
	app.Owner().Call("push.test", params{}).JSON().Equals("devices.0.error", "InvalidProviderToken")

	shown := app.Owner().Watch("settings.watch", params{}).Next()
	if raw := string(shown.Raw("")); strings.Contains(raw, strings.Split(apple.Key(), "\n")[1]) {
		t.Fatalf("settings.watch sent the APNs key")
	}
	shown.Where("settings", func(listed []setting) bool {
		i := slices.IndexFunc(listed, func(s setting) bool { return s.ID == push.SettingKey })
		return i >= 0 && listed[i].Set && listed[i].Value == nil
	})
}

type setting struct {
	ID    string `json:"id"`
	Set   bool   `json:"set"`
	Value any    `json:"value"`
}
