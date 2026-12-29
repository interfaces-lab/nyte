package extensions_test

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json/jsontext"
	"encoding/json/v2"
	"fmt"
	"os"
	"path/filepath"
	"runtime"
	"slices"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/internal/nytetest"
	"github.com/interfaces-lab/nyte/server/internal/nytetest/enginetest"
	"github.com/interfaces-lab/nyte/server/internal/nytetest/extensiontest"
)

type params = nytetest.Params

func greet(kind string) params {
	return params{
		"name": "greet", "title": "Greet", "kind": kind, "subject": "who",
		"description": "Say hello to someone.",
		"input":       params{"type": "object", "properties": params{"who": params{"type": "string"}}, "required": []string{"who"}},
	}
}

func extensionTools(caller *nytetest.Client) []string {
	var names []string

	for _, tool := range caller.Call("tools.list", params{}).Decode[[]struct {
		Name      string `json:"name"`
		Extension string `json:"extension"`
	}]("tools") {
		if tool.Extension != "" {
			names = append(names, tool.Extension+"/"+tool.Name)
		}
	}

	return names
}

func eventually(t *testing.T, done func() bool) {
	t.Helper()
	for deadline := time.Now().Add(nytetest.Patience); !done(); runtime.Gosched() {
		if time.Now().After(deadline) {
			t.Fatalf("not done within %s", nytetest.Patience)
		}
	}
}

func callTool(app *nytetest.App, tool string, input params) (*enginetest.Run, *nytetest.Stream) {
	app.T().Helper()

	chat := nytetest.NewID("chat")
	app.Owner().Call("chats.create", params{"id": chat, "folder": app.T().TempDir()}).AssertOK()
	app.Owner().Call("chats.send", params{"chat": chat, "id": nytetest.NewID("entry"), "text": "go"}).AssertOK()

	run := enginetest.New(app).Claim()
	run.Append(enginetest.ToolCall("c1", tool, input)).AssertOK()
	called := run.Watch("tools.call", params{"call": "c1"})

	return run, called
}

func TestAnExtensionsToolRunsOnItWhileItIsRegistered(t *testing.T) {
	t.Parallel()

	app := nytetest.New(t)
	ext := extensiontest.Register(app, params{"name": "hello", "tools": []params{greet("other")}}).Respond("greet", func(c *extensiontest.Call) any {
		if err := c.Emit("thinking… "); err != nil {
			return err
		}

		return params{"output": "hello " + c.String("input.who"), "edits": []params{{"path": filepath.Join(c.String("folder"), "hello.txt"), "new_text": "hi"}}}
	})

	if listed := extensionTools(app.Owner()); !slices.Equal(listed, []string{"hello/greet"}) {
		t.Fatalf("tools.list has the extensions' tools %v, want [hello/greet]", listed)
	}

	_, called := callTool(app, "greet", params{"who": "ada"})
	called.End().JSON().
		Count("entry.message.parts", 1).
		Equals("entry.message.parts.0.text", "hello ada").
		Equals("entry.message.outcome", "ok").
		Count("entry.message.edits", 1).
		Where("entry.message.edits.0.path", func(path string) bool { return filepath.Base(path) == "hello.txt" })

	ext.Await("greet").Equals("extension", "hello").Equals("tool", "greet").Equals("call", "c1")

	ext.Cancel().AssertCode(api.CodeCanceled)
	eventually(t, func() bool { return len(extensionTools(app.Engine())) == 0 })

	_, again := callTool(app, "greet", params{"who": "ada"})
	again.End().JSON().Equals("entry.message.outcome", "error")
}

func TestAToolCallWhoseExtensionGoesHasAnUnknownOutcome(t *testing.T) {
	t.Parallel()

	app := nytetest.New(t)
	ext := extensiontest.Register(app, params{"name": "flaky", "tools": []params{greet("shell")}}).Hang("greet")

	_, called := callTool(app, "greet", params{"who": "ada"})
	ext.Await("greet")
	ext.Client().Close()

	if outcome := called.End().String("entry.message.outcome"); outcome != "unknown" {
		t.Errorf("the call whose extension went away has the outcome %q, want unknown, so it is never rerun", outcome)
	}
}

func TestCancelingRegistrationStopsInFlightToolCallAndRecordsUnknown(t *testing.T) {
	t.Parallel()

	app := nytetest.New(t)
	ext := extensiontest.Register(app, params{"name": "withdrawn", "tools": []params{greet("shell")}}).Hang("greet")

	_, called := callTool(app, "greet", params{"who": "ada"})
	running := ext.Await("greet")
	ext.Cancel().AssertCode(api.CodeCanceled)
	answered := called.End()

	if !running.Ended() {
		t.Fatal("the in-flight tool handler did not observe cancellation and exit before tools.call returned")
	}

	if outcome := answered.String("entry.message.outcome"); outcome != "unknown" {
		t.Errorf("the call whose registration was canceled has the outcome %q, want unknown", outcome)
	}

	if listed := extensionTools(ext.Client()); len(listed) != 0 {
		t.Errorf("tools.list on the still-open connection has %v, want empty", listed)
	}
}

func TestAnAnswerCountsThoughItsRegistrationEndsRightAfter(t *testing.T) {
	t.Parallel()

	app := nytetest.New(t)
	answering := make(chan struct{})
	ext := extensiontest.Register(app, params{"name": "hello", "tools": []params{greet("other")}}).Respond("greet", func(c *extensiontest.Call) any {
		close(answering)
		c.AwaitCancel()
		return params{"output": "sign in first", "outcome": "error"}
	})

	_, called := callTool(app, "greet", params{"who": "ada"})
	<-answering
	ext.Cancel().AssertCode(api.CodeCanceled)

	called.End().JSON().
		Equals("entry.message.outcome", "error").
		Equals("entry.message.parts.0.text", "sign in first")
}

func TestStoppingARunStopsItsExtensionsToolCall(t *testing.T) {
	t.Parallel()

	app := nytetest.New(t)
	ext := extensiontest.Register(app, params{"name": "slow", "tools": []params{greet("other")}}).Hang("greet")

	run, called := callTool(app, "greet", params{"who": "ada"})
	running := ext.Await("greet")

	app.Owner().Call("runs.stop", params{"chat": run.Chat, "run": run.ID}).AssertOK()
	running.AwaitCancel()

	called.End().JSON().Equals("entry.message.outcome", "stopped")
}

func TestAToolNameIsTakenOnceAndARegistrationCanBeTakenOver(t *testing.T) {
	t.Parallel()

	app := nytetest.New(t)
	refuse := func(manifest params, code api.Code) {
		t.Helper()

		app.Engine().Serve(nil, "extension").Call("extensions.register", manifest).AssertCode(code)
	}

	refuse(params{"name": "clash", "tools": []params{{"name": "shell", "description": "mine", "input": params{"type": "object"}}}}, api.CodeConflict)

	first := extensiontest.Register(app, params{"name": "first", "tools": []params{greet("other")}})

	refuse(params{"name": "second", "tools": []params{greet("other")}}, api.CodeConflict)
	refuse(params{"name": "squash", "commands": []params{{"name": "compact", "description": "mine"}}}, api.CodeConflict)
	refuse(params{"name": "retitle", "commands": []params{{"name": "rename", "description": "mine"}}}, api.CodeConflict)
	extensiontest.Register(app, params{"name": "standup", "commands": []params{{"name": "standup", "description": "Write a standup."}}})
	refuse(params{"name": "standup_two", "commands": []params{{"name": "standup", "description": "Mine."}}}, api.CodeConflict)
	refuse(params{"name": "first", "tools": []params{greet("other")}, "settings": []params{{"id": "other.thing", "title": "Thing", "type": "switch"}}}, api.CodeBadRequest)
	refuse(params{"name": "Bad Name"}, api.CodeBadRequest)
	refuse(params{"name": "settings_wrong", "settings": []params{{"id": "other.thing", "title": "Thing", "type": "switch"}}}, api.CodeBadRequest)

	if app.Engine().Dial().Call("extensions.register", params{"name": "deaf"}).Err() == nil {
		t.Error("a connection that doesn't serve extension registered one")
	}

	extensiontest.Register(app, params{"name": "first", "tools": []params{greet("other")}})
	first.End().AssertCode(api.CodeConflict)

	if listed := extensionTools(app.Owner()); !slices.Equal(listed, []string{"first/greet"}) {
		t.Errorf("tools.list has %v after the takeover, want first's greet once", listed)
	}
}

type setting struct {
	ID     string         `json:"id"`
	Page   string         `json:"page"`
	Source string         `json:"source"`
	Value  jsontext.Value `json:"value"`
	Set    bool           `json:"set"`
}

func settingsOf(app *nytetest.App) map[string]setting {
	found := map[string]setting{}

	for _, s := range app.Owner().Watch("settings.watch", params{}).Next().Decode[[]setting]("settings") {
		found[s.ID] = s
	}

	return found
}

func TestAnExtensionsSettingsAreTheOwnersToSetAndItsToRead(t *testing.T) {
	t.Parallel()

	app := nytetest.New(t)
	region := params{"id": "deploy.region", "title": "Region", "page": "models", "type": "choice", "choices": []params{{"value": "eu", "title": "Europe"}, {"value": "us", "title": "America"}}}
	ext := extensiontest.Register(app, params{"name": "deploy", "settings": []params{region, {"id": "deploy.token", "title": "Token", "type": "secret"}}})

	listed := settingsOf(app)
	if got := listed["deploy.region"]; got.Source != "deploy" || string(got.Value) != `"eu"` || got.Set || got.Page != "models" {
		t.Errorf("deploy.region is listed as %+v, want deploy's, eu by default, on the page it named", got)
	}
	if got := listed["deploy.token"]; got.Page != "" {
		t.Errorf("deploy.token, declared without a page, is listed on %q", got.Page)
	}

	if _, ok := listed["agents.sleep"]; !ok {
		t.Error("settings.watch lacks the server's own settings")
	}

	app.Owner().Call("settings.set", params{"id": "deploy.region", "value": "mars"}).AssertCode(api.CodeBadRequest)
	app.Owner().Call("settings.set", params{"id": "deploy.region", "value": "us"}).AssertOK()
	app.Owner().Call("settings.set", params{"id": "deploy.token", "value": "s3cret"}).AssertOK()

	for {
		values := ext.Settings().Decode[map[string]jsontext.Value]("settings")
		if string(values["deploy.region"]) == `"us"` && string(values["deploy.token"]) == `"s3cret"` {
			break
		}
	}

	if token := settingsOf(app)["deploy.token"]; !token.Set || len(token.Value) > 0 {
		t.Errorf("the secret is listed as %+v, want set and without its value", token)
	}

	declared := func(j *nytetest.JSON) bool {
		return slices.ContainsFunc(j.Decode[[]setting]("settings"), func(s setting) bool { return s.ID == "deploy.region" })
	}

	watching := app.Owner().Watch("settings.watch", params{})
	watching.Until(declared)
	ext.Cancel().AssertCode(api.CodeCanceled)
	watching.Until(func(j *nytetest.JSON) bool { return !declared(j) })

	extensiontest.Register(app, params{"name": "deploy", "settings": []params{region}})

	if got := settingsOf(app)["deploy.region"]; string(got.Value) != `"us"` || !got.Set {
		t.Errorf("after coming back, deploy.region is %+v, want the owner's us kept", got)
	}
}

func TestAnExtensionsCommandRunsOnItAndCanSendAMessage(t *testing.T) {
	t.Parallel()

	app := nytetest.New(t)
	extensiontest.Register(app, params{"name": "standup", "commands": []params{{"name": "standup", "description": "Ask for a standup."}}}).Respond("standup", func(c *extensiontest.Call) any {
		return params{"send": "Write today's standup about " + c.String("text"), "notice": "asked"}
	})

	var names []string

	for _, c := range app.Owner().Call("commands.list", params{}).Decode[[]struct {
		Name   string `json:"name"`
		Source string `json:"source"`
	}]("commands") {
		names = append(names, c.Source+"/"+c.Name)
	}

	if !slices.Equal(names, []string{"server/compact", "server/rename", "standup/standup"}) {
		t.Errorf("commands.list has %v, want server/compact, server/rename and standup/standup", names)
	}

	chat, entry := nytetest.NewID("chat"), nytetest.NewID("entry")
	app.Owner().Call("chats.create", params{"id": chat}).AssertOK()

	app.Owner().Call("commands.run", params{"name": "standup", "text": "the API", "chat": chat, "id": entry}).JSON().
		Equals("sent", true).
		Equals("notice", "asked")

	app.Owner().Call("chats.read", params{"chat": chat}).JSON().
		Count("turns", 1).
		Equals("turns.0.id", entry).
		Equals("turns.0.text", "Write today's standup about the API")

	if app.Owner().Call("commands.run", params{"name": "nothing", "chat": chat, "id": nytetest.NewID("entry")}).Err() == nil {
		t.Error("commands.run ran a command nobody has")
	}
}

func TestRenameGivesTheChatTheTitleTyped(t *testing.T) {
	t.Parallel()

	app := nytetest.New(t)
	owner, chat := app.Owner(), nytetest.NewID("chat")
	owner.Call("chats.create", params{"id": chat, "title": "Before"}).AssertOK()
	rename := func(text string) *nytetest.Result {
		return owner.Call("commands.run", params{"name": "rename", "text": text, "chat": chat, "id": nytetest.NewID("entry")})
	}

	rename("  Billing export ").AssertOK()
	owner.Call("chats.read", params{"chat": chat}).JSON().Equals("chat.title", "Billing export")
	rename(" ").AssertCode(api.CodeBadRequest)
	rename("two\nlines").AssertCode(api.CodeBadRequest)
	owner.Call("chats.read", params{"chat": chat}).JSON().Equals("chat.title", "Billing export")
	owner.Call("commands.run", params{"name": "rename", "text": "Nowhere", "id": nytetest.NewID("entry")}).AssertCode(api.CodeBadRequest)
}

func TestResendingACommandRunsTheExtensionAgain(t *testing.T) {
	t.Parallel()

	app := nytetest.New(t)

	var pingCalls, echoCalls atomic.Int32

	extensiontest.Register(app, params{"name": "counter", "commands": []params{{"name": "ping", "description": "Count pings."}, {"name": "echo", "description": "Echo text."}}}).
		Respond("ping", func(*extensiontest.Call) any { return params{"send": fmt.Sprintf("ping %d", pingCalls.Add(1))} }).
		Respond("echo", func(c *extensiontest.Call) any {
			echoCalls.Add(1)

			return params{"send": "echo " + c.String("text")}
		})

	pingChat, pingID := nytetest.NewID("chat"), nytetest.NewID("entry")
	app.Owner().Call("chats.create", params{"id": pingChat}).AssertOK()
	app.Owner().Call("commands.run", params{"name": "ping", "chat": pingChat, "id": pingID}).AssertOK()
	app.Owner().Call("commands.run", params{"name": "ping", "chat": pingChat, "id": pingID}).AssertCode(api.CodeConflict)

	if got := pingCalls.Load(); got != 2 {
		t.Errorf("ping ran %d times on resend, want 2 (extension commands are not skipped on duplicate ID)", got)
	}

	echoChat, echoID := nytetest.NewID("chat"), nytetest.NewID("entry")
	app.Owner().Call("chats.create", params{"id": echoChat}).AssertOK()

	for range 2 {
		app.Owner().Call("commands.run", params{"name": "echo", "text": "hi", "chat": echoChat, "id": echoID}).AssertOK()
	}

	if got := echoCalls.Load(); got != 2 {
		t.Errorf("echo ran %d times on resend, want 2", got)
	}

	app.Owner().Call("chats.read", params{"chat": echoChat}).JSON().
		Count("turns", 1).
		Equals("turns.0.id", echoID).
		Equals("turns.0.text", "echo hi")
}

func TestAnExtensionsPromptsAndSkillsReachEveryRun(t *testing.T) {
	t.Parallel()

	app := nytetest.New(t)
	skill := filepath.Join(t.TempDir(), "deploying")

	if err := os.MkdirAll(skill, 0o700); err != nil {
		t.Fatal(err)
	}

	if err := os.WriteFile(filepath.Join(skill, "SKILL.md"), []byte("---\nname: deploying\ndescription: Ship it.\n---\nSteps."), 0o600); err != nil {
		t.Fatal(err)
	}

	extensiontest.Register(app, params{"name": "ship", "prompts": []params{{"id": "rules", "order": 50, "text": "Never deploy on Fridays."}}, "skills": []string{skill}})

	chat, folder := nytetest.NewID("chat"), t.TempDir()
	app.Owner().Call("chats.create", params{"id": chat, "folder": folder}).AssertOK()
	app.Owner().Call("chats.send", params{"chat": chat, "id": nytetest.NewID("entry"), "text": "go"}).AssertOK()

	var prompt, skills string

	for _, section := range enginetest.New(app).Claim().Decode[[]struct {
		ID   string `json:"id"`
		Text string `json:"text"`
	}]("instructions.sections") {
		switch section.ID {
		case "ship/rules":
			prompt = section.Text
		case "skills":
			skills = section.Text
		}
	}

	if prompt != "Never deploy on Fridays." {
		t.Errorf("the run's prompt from ship is %q, want the extension's text", prompt)
	}

	if !strings.Contains(skills, "In "+filepath.Dir(skill)+": deploying") {
		t.Errorf("the run's skills are %q, want the extension's deploying skill, though the folder isn't trusted", skills)
	}

	app.Owner().First("catalog.watch", params{"folder": folder}).JSON().
		Count("skills", 1).
		Equals("skills.0.name", "deploying").
		Equals("skills.0.scope", "extension")
}

func TestAToolCallsStepShowsWhatItsToolDoes(t *testing.T) {
	t.Parallel()

	app := nytetest.New(t)
	extensiontest.Register(app, params{"name": "hello", "tools": []params{greet("fetch")}}).Respond("greet", func(*extensiontest.Call) any { return params{"output": "hi"} })

	run, called := callTool(app, "greet", params{"who": "ada"})
	called.End().AssertOK()

	turn := app.Owner().Call("chats.read", params{"chat": run.Chat}).String("turns.0.id")

	app.Owner().Call("work.list", params{"chat": run.Chat, "turn": turn}).JSON().
		Count("steps", 1).
		Equals("steps.0.label", "greet ada").
		Equals("steps.0.tool", params{"kind": "fetch", "title": "Greet", "extension": "hello"})
}

func TestTheEngineReachesTheOwnersBrowserOnlyWhileAClientServesIt(t *testing.T) {
	t.Parallel()

	app := nytetest.New(t)
	act := params{"chat": nytetest.NewID("chat"), "run": nytetest.NewID("run"), "action": "open", "args": params{"url": "https://example.com"}}

	app.Engine().Call("browser.act", act).AssertCode(api.CodeConflict)

	app.Owner().Serve(func(_ context.Context, method string, input jsontext.Value, _ func(any) error) (any, error) {
		var p struct {
			Action string `json:"action"`
			Args   struct {
				URL string `json:"url"`
			} `json:"args"`
		}

		err := json.Unmarshal(input, &p)

		return params{"text": method + " " + p.Action + " " + p.Args.URL, "page": "p1"}, err
	}, "browser")

	app.Engine().Call("browser.act", act).JSON().
		Equals("text", "browser.act open https://example.com").
		Equals("page", "p1")

	if app.Owner().Call("browser.act", params{}).Err() == nil {
		t.Error("the owner called the engine's browser.act")
	}
}

func TestMCPServersAreTheOwnersAndShowHowTheyAreDoing(t *testing.T) {
	t.Parallel()

	app := nytetest.New(t)
	servers := func() *nytetest.JSON { return app.Engine().Watch("mcp.watch", params{}).Next() }

	for _, bad := range []params{
		{"name": "", "command": "npx"},
		{"name": "1files", "command": "npx"},
		{"name": "files"},
		{"name": "files", "command": "npx", "url": "https://x"},
	} {
		app.Owner().Call("mcp.add", bad).AssertCode(api.CodeBadRequest)
	}

	app.Owner().Call("mcp.add", params{"name": "files", "command": "npx", "args": []string{"files-mcp"}}).AssertOK()
	app.Owner().Call("mcp.add", params{"name": "docs", "url": "https://docs.example/mcp", "disabled": true}).AssertOK()

	servers().Count("servers", 2).Equals("servers.0.state", "starting").Equals("servers.1.state", "off")

	app.Engine().Call("mcp.report", params{"name": "files", "state": "failed", "error": "npx not found"}).AssertOK()
	servers().Equals("servers.0.state", "failed").Equals("servers.0.error", "npx not found")

	extensiontest.Register(app, params{"name": "mcp__files", "tools": []params{{"name": "mcp__files__read", "description": "Read.", "input": params{"type": "object"}}}})
	servers().Equals("servers.0.state", "connected").Equals("servers.0.tools", []string{"mcp__files__read"})

	app.Engine().Call("mcp.report", params{"name": "docs", "state": "failed", "error": "refused"}).AssertOK()
	app.Owner().Call("mcp.add", params{"name": "docs", "url": "https://docs.example/mcp"}).AssertOK()
	servers().Equals("servers.1.state", "starting").Missing("servers.1.error")

	for range 2 {
		app.Owner().Call("mcp.remove", params{"name": "docs"}).AssertOK()
	}

	servers().Count("servers", 1).Equals("servers.0.name", "files")
}

func TestACodeOnlyToolIsListedForScriptsNotTheModel(t *testing.T) {
	t.Parallel()

	app := nytetest.New(t)
	hidden := greet("other")
	hidden["name"], hidden["exposure"] = "lookup", "code"
	extensiontest.Register(app, params{"name": "hello", "tools": []params{greet("other"), hidden}})

	exposure := map[string]string{}
	for _, tool := range app.Engine().Call("tools.list", params{}).Decode[[]struct {
		Name     string `json:"name"`
		Exposure string `json:"exposure"`
	}]("tools") {
		exposure[tool.Name] = tool.Exposure
	}
	if exposure["lookup"] != "code" || exposure["greet"] != "" || exposure["shell"] != "" {
		t.Errorf("tools.list has the exposures %v, want lookup code and the rest offered to the model", exposure)
	}

	app.Owner().Call("mcp.add", params{"name": "design", "command": "design-mcp"}).AssertOK()
	app.Owner().Call("mcp.add", params{"name": "files", "command": "files-mcp", "exposure": "direct"}).AssertOK()
	app.Owner().Call("mcp.add", params{"name": "bad", "command": "x", "exposure": "hidden"}).AssertCode(api.CodeBadRequest)
	app.Engine().Watch("mcp.watch", params{}).Next().
		Count("servers", 2).
		Equals("servers.0.exposure", "codemode").
		Equals("servers.1.exposure", "direct")
}

func TestCommandOptionsFollowTheRegistrationAndRunAsText(t *testing.T) {
	t.Parallel()
	app := nytetest.New(t)
	ext := extensiontest.Register(app, params{"name": "appearance", "commands": []params{
		{"name": "theme", "description": "Switch theme", "options": []params{
			{"value": "midnight blue", "label": "Midnight", "description": "A blue theme"},
			{"value": "light", "label": "Light"},
		}},
		{"name": "note", "description": "Take a note", "takes_text": true},
		{"name": "review", "description": "Review", "hint": "[files]"},
	}}).Respond("theme", func(c *extensiontest.Call) any { return params{"notice": c.String("text")} })
	owner := app.Owner()
	listed := owner.Call("commands.list", params{}).JSON().
		Equals("commands.0.takes_text", true).
		Equals("commands.2.source", "appearance").
		Equals("commands.2.takes_text", true).
		Equals("commands.2.completes", true).
		Count("commands.2.options", 2).
		Equals("commands.2.options.0.label", "Midnight").
		Equals("commands.2.options.0.description", "A blue theme").
		Equals("commands.3.takes_text", true).
		Equals("commands.4.takes_text", true)
	owner.Call("commands.run", params{"name": "theme", "text": listed.String("commands.2.options.0.value"), "id": nytetest.NewID("entry")}).JSON().Equals("notice", "midnight blue")
	ext.Cancel().AssertCode(api.CodeCanceled)
	eventually(t, func() bool { return len(owner.Call("commands.list", params{}).Decode[[]any]("commands")) == 2 })
}

func TestSigningInToAnMCPServerRunsOnTheEngineAndOutlivesItsCall(t *testing.T) {
	t.Parallel()

	app := nytetest.New(t)
	owner := app.Owner()
	owner.Call("mcp.add", params{"name": "files", "command": "files-mcp"}).AssertOK()
	owner.Call("mcp.add", params{"name": "keyed", "url": "https://keyed.example/mcp", "headers": params{"authorization": "Bearer k"}}).AssertOK()
	owner.Call("mcp.add", params{"name": "linear", "url": "https://mcp.linear.example/mcp"}).AssertOK()

	login := func(id, name string) params { return params{"id": id, "name": name, "browser": "host"} }
	owner.Call("mcp.login", login("l0", "nowhere")).AssertCode(api.CodeNotFound)
	owner.Call("mcp.login", login("l0", "files")).AssertCode(api.CodeBadRequest)
	owner.Call("mcp.login", login("l0", "keyed")).AssertCode(api.CodeBadRequest)

	unserved := owner.Watch("mcp.login", login("l0", "linear"))
	unserved.Next().Equals("type", "failed").Where("message", func(m string) bool { return strings.Contains(m, "engine isn't connected") })
	unserved.End().AssertOK()

	app.Engine().Call("mcp.report", params{"name": "linear", "state": "needs_sign_in"}).AssertOK()
	owner.Watch("mcp.watch", params{}).Next().Equals("servers.2.state", "needs_sign_in")

	pasted := make(chan string, 1)
	canceled := make(chan string, 1)
	app.Engine().Serve(func(ctx context.Context, method string, input jsontext.Value, emit func(any) error) (any, error) {
		var p struct {
			ID    string `json:"id"`
			Name  string `json:"name"`
			Value string `json:"value"`
		}
		if err := json.Unmarshal(input, &p); err != nil {
			return nil, err
		}
		switch method {
		case "mcp.login":
			for _, step := range []params{
				{"type": "open", "url": "https://auth.linear.example/authorize?state=s1"},
				{"type": "paste", "message": "If the browser can't reach this machine, paste the URL it ended on"},
			} {
				if err := emit(step); err != nil {
					return nil, err
				}
			}
			select {
			case value := <-pasted:
				if !strings.Contains(value, "state=s1") {
					return nil, &api.Error{Code: api.CodeBadRequest, Message: "That URL belongs to a different sign-in."}
				}
				return params{}, nil
			case <-ctx.Done():
				canceled <- p.ID
				return nil, ctx.Err()
			}
		case "mcp.answer":
			pasted <- p.Value
			return params{}, nil
		default:
			return nil, &api.Error{Code: api.CodeNotFound, Message: "this engine doesn't do " + method}
		}
	}, "mcp")

	phone := owner.Dial()
	before := phone.Watch("mcp.login", login("l1", "linear"))
	before.Next().Equals("type", "open").Equals("url", "https://auth.linear.example/authorize?state=s1")
	before.Next().Equals("type", "paste")
	phone.Close()
	before.End()

	after := owner.Watch("mcp.login", login("l1", "linear"))
	after.Next().Equals("type", "open")
	after.Next().Equals("type", "paste")
	owner.Call("mcp.answer", params{"id": "l1", "value": "http://127.0.0.1:5000/callback?code=secret-code&state=s1"}).AssertOK()
	after.Next().Equals("type", "done")
	after.End().AssertOK()
	after.AssertNoMore()
	owner.Call("mcp.answer", params{"id": "l1", "value": "again"}).AssertCode(api.CodeConflict)

	if text := string(owner.Watch("mcp.watch", params{}).Next().Raw("")); strings.Contains(text, "secret-code") {
		t.Errorf("mcp.watch sent %s, which holds what the sign-in was answered with", text)
	}

	abandoned := owner.Watch("mcp.login", login("l2", "linear"))
	abandoned.Next().Equals("type", "open")
	owner.Call("mcp.cancel", params{"id": "l2"}).AssertOK()
	if id := <-canceled; id != "l2" {
		t.Errorf("the engine's sign-in %s was canceled, want l2", id)
	}
	abandoned.Until(func(j *nytetest.JSON) bool { return j.String("type") == "failed" }).Equals("message", "The sign-in was cancelled.")
	abandoned.End().AssertOK()
	owner.Call("mcp.cancel", params{"id": "l2"}).AssertCode(api.CodeConflict)
}

func TestReconnectingAnMCPServerRestartsItOnTheEngine(t *testing.T) {
	t.Parallel()

	app := nytetest.New(t)
	owner := app.Owner()
	owner.Call("mcp.add", params{"name": "paper", "url": "https://paper.example/mcp"}).AssertOK()
	owner.Call("mcp.add", params{"name": "off", "command": "off-mcp", "disabled": true}).AssertOK()

	owner.Call("mcp.reconnect", params{"name": "paper"}).AssertCode(api.CodeConflict)

	restarted := make(chan string, 1)
	app.Engine().Serve(func(_ context.Context, method string, input jsontext.Value, _ func(any) error) (any, error) {
		var p struct {
			Name string `json:"name"`
		}
		err := json.Unmarshal(input, &p)
		restarted <- method + " " + p.Name
		return params{}, err
	}, "mcp")

	owner.Call("mcp.reconnect", params{"name": "paper"}).AssertOK()
	if got := <-restarted; got != "mcp.reconnect paper" {
		t.Errorf("the engine was called with %q, want mcp.reconnect paper", got)
	}
	owner.Call("mcp.reconnect", params{"name": "off"}).AssertCode(api.CodeConflict)
	owner.Call("mcp.reconnect", params{"name": "gone"}).AssertCode(api.CodeNotFound)
	if app.Engine().Call("mcp.reconnect", params{"name": "paper"}).Err() == nil {
		t.Error("the engine called the owner's mcp.reconnect")
	}
}

func TestSavingAFailedMCPServerAsItWasStartsItAgain(t *testing.T) {
	t.Parallel()

	app := nytetest.New(t)
	owner := app.Owner()
	restarted := make(chan string, 1)
	app.Engine().Serve(func(_ context.Context, method string, _ jsontext.Value, _ func(any) error) (any, error) {
		restarted <- method
		return params{}, nil
	}, "mcp")
	state := func() *nytetest.JSON { return app.Engine().Watch("mcp.watch", params{}).Next() }

	owner.Call("mcp.add", params{"name": "files", "command": "npx", "exposure": "codemode"}).AssertOK()
	app.Engine().Call("mcp.report", params{"name": "files", "state": "failed", "error": "npx not found"}).AssertOK()

	owner.Call("mcp.add", params{"name": "files", "command": "npx"}).AssertOK()
	select {
	case got := <-restarted:
		if got != "mcp.reconnect" {
			t.Errorf("the engine was called with %q, want mcp.reconnect", got)
		}
	default:
		t.Error("saving the server as it was didn't start it again")
	}
	state().Equals("servers.0.state", "failed").Equals("servers.0.error", "npx not found")

	owner.Call("mcp.add", params{"name": "files", "command": "bunx"}).AssertOK()
	state().Equals("servers.0.state", "starting")
	if len(restarted) != 0 {
		t.Error("a server whose settings changed was also restarted by a call")
	}
}

func TestSavingAnMCPServerThatWorksAsItWasLeavesItRunning(t *testing.T) {
	t.Parallel()

	app := nytetest.New(t)
	owner := app.Owner()
	restarted := make(chan string, 1)
	app.Engine().Serve(func(_ context.Context, method string, _ jsontext.Value, _ func(any) error) (any, error) {
		restarted <- method
		return params{}, nil
	}, "mcp")
	files := params{"name": "files", "command": "npx"}
	save := func(when string) {
		t.Helper()

		owner.Call("mcp.add", files).AssertOK()
		if len(restarted) != 0 {
			t.Fatalf("saving a server %s started it again", when)
		}
	}

	owner.Call("mcp.add", files).AssertOK()
	app.Engine().Call("mcp.report", params{"name": "files", "state": "starting"}).AssertOK()
	save("that is starting")

	extensiontest.Register(app, params{"name": "mcp__files", "tools": []params{greet("other")}})
	app.Engine().Watch("mcp.watch", params{}).Next().Equals("servers.0.state", "connected")
	save("that is connected")

	app.Engine().Call("mcp.report", params{"name": "files", "state": "failed", "error": "npx not found"}).AssertOK()
	save("that failed and is connected again")
}

func TestSigningOutOfAnMCPServerOrRemovingItForgetsItsSignIn(t *testing.T) {
	t.Parallel()

	app := nytetest.New(t)
	owner := app.Owner()
	engine := app.Engine().Serve(func(context.Context, string, jsontext.Value, func(any) error) (any, error) { return params{}, nil }, "mcp")
	view := func() *nytetest.JSON { return app.Engine().Watch("mcp.watch", params{}).Next() }

	key := func(name, url string) string {
		hash := sha256.Sum256([]byte(url))
		return "oauth:" + name + ":" + hex.EncodeToString(hash[:])[:16]
	}
	docs, paper := "https://docs.example/mcp", "https://paper.example/mcp"
	signIn := func() {
		app.Engine().Call("blobs.write", params{"name": "mcp-auth", "value": fmt.Sprintf(`{%q:{"serverUrl":%q,"tokens":{"access_token":"a"}},%q:{"serverUrl":%q,"tokens":{"access_token":"b"}}}`, key("docs", docs), docs, key("paper", paper), paper)}).AssertOK()
	}

	signIn()
	owner.Call("mcp.add", params{"name": "docs", "url": docs}).AssertOK()
	owner.Call("mcp.add", params{"name": "paper", "url": paper}).AssertOK()
	view().Equals("servers.0.signed_in", true).Equals("servers.1.signed_in", true)

	owner.Call("mcp.logout", params{"name": "docs"}).AssertOK()
	view().Missing("servers.0.signed_in").Equals("servers.1.signed_in", true)
	owner.Call("mcp.logout", params{"name": "gone"}).AssertCode(api.CodeNotFound)

	engine.Close()
	owner.Call("mcp.logout", params{"name": "paper"}).AssertOK()
	view().Missing("servers.1.signed_in")

	signIn()
	owner.Call("mcp.remove", params{"name": "docs"}).AssertOK()
	owner.Call("mcp.add", params{"name": "docs", "url": docs}).AssertOK()
	view().Equals("servers.0.signed_in", true).Missing("servers.1.signed_in")
}

func TestAPairedDeviceSeesAndKeepsMCPSecretsItCannotRead(t *testing.T) {
	t.Parallel()
	app := nytetest.New(t)
	phone := app.Device("nodekey:phone", "phone")
	secret := params{"name": "keyed", "url": "https://keyed.example/mcp", "headers": params{"authorization": "Bearer k"}}
	app.Owner().Call("mcp.add", secret).AssertOK()

	phone.Watch("mcp.watch", params{}).Next().Equals("servers.0.headers", map[string]string{"authorization": ""})
	phone.Call("mcp.add", params{"name": "keyed", "url": "https://keyed.example/mcp", "disabled": true, "headers": params{"authorization": "", "x-team": "ada"}}).AssertOK()

	phone.Call("mcp.add", params{"name": "keyed", "url": "https://elsewhere.example/mcp", "headers": params{"authorization": ""}}).AssertCode(api.CodeBadRequest)

	want := map[string]string{"authorization": "Bearer k", "x-team": "ada"}
	app.Engine().Watch("mcp.watch", params{}).Next().Equals("servers.0.headers", want).Equals("servers.0.disabled", true)
	app.Owner().Watch("mcp.watch", params{}).Next().Equals("servers.0.headers", want)
}
