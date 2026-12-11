package extensions_test

import (
	"context"
	"encoding/json/jsontext"
	"encoding/json/v2"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/client"
	"github.com/interfaces-lab/nyte/server/connections"
	"github.com/interfaces-lab/nyte/server/extensions"
	"github.com/interfaces-lab/nyte/server/id"
	"github.com/interfaces-lab/nyte/server/nytetest"
	"github.com/interfaces-lab/nyte/server/nytetest/enginetest"
	"github.com/interfaces-lab/nyte/server/nytetest/extensiontest"
	"github.com/interfaces-lab/nyte/server/settings"
	"github.com/interfaces-lab/nyte/server/store"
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

	watching := app.Owner().Watch("extensions.watch", params{})
	watching.Until(func(j *nytetest.JSON) bool { return len(j.Decode[[]any]("extensions")) == 1 })
	ext.Cancel().AssertCode(api.CodeCanceled)
	watching.Until(func(j *nytetest.JSON) bool { return len(j.Decode[[]any]("extensions")) == 0 })

	if listed := extensionTools(app.Engine()); len(listed) > 0 {
		t.Fatalf("tools.list still has %v after the registration ended", listed)
	}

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

func TestStoppingARunCancelsItsExtensionsToolCall(t *testing.T) {
	t.Parallel()

	app := nytetest.New(t)
	ext := extensiontest.Register(app, params{"name": "slow", "tools": []params{greet("other")}}).Hang("greet")

	run, called := callTool(app, "greet", params{"who": "ada"})
	running := ext.Await("greet")

	app.Owner().Call("runs.stop", params{"chat": run.Chat, "run": run.ID}).AssertOK()
	running.AwaitCancel()

	if answered := called.End(); answered.Err() == nil && answered.String("entry.message.outcome") != "stopped" {
		t.Errorf("the stopped call has the outcome %q, want stopped", answered.String("entry.message.outcome"))
	}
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
	Source string         `json:"source"`
	Value  jsontext.Value `json:"value"`
	Set    bool           `json:"set"`
}

func settingsOf(app *nytetest.App) map[string]setting {
	found := map[string]setting{}

	for _, s := range app.Owner().Call("settings.list", params{}).Decode[[]setting]("settings") {
		found[s.ID] = s
	}

	return found
}

func TestAnExtensionsSettingsAreTheOwnersToSetAndItsToRead(t *testing.T) {
	t.Parallel()

	app := nytetest.New(t)
	region := params{"id": "deploy.region", "title": "Region", "type": "choice", "choices": []params{{"value": "eu", "title": "Europe"}, {"value": "us", "title": "America"}}}
	ext := extensiontest.Register(app, params{"name": "deploy", "settings": []params{region, {"id": "deploy.token", "title": "Token", "type": "secret"}}})

	listed := settingsOf(app)
	if got := listed["deploy.region"]; got.Source != "deploy" || string(got.Value) != `"eu"` || got.Set {
		t.Errorf("deploy.region is listed as %+v, want deploy's, eu by default", got)
	}

	if _, ok := listed["agents.pause_on_sleep"]; !ok {
		t.Error("settings.list lacks the server's own settings")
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

	if !slices.Equal(names, []string{"server/compact", "standup/standup"}) {
		t.Errorf("commands.list has %v, want server/compact and standup/standup", names)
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

	if !strings.Contains(skills, "deploying: Ship it. ("+filepath.Join(skill, "SKILL.md")+")") {
		t.Errorf("the run's skills are %q, want the extension's deploying skill, though the folder isn't trusted", skills)
	}

	app.Owner().Call("catalog.read", params{"folder": folder}).JSON().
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
	servers := func() *nytetest.JSON { return app.Engine().Call("mcp.list", params{}).JSON() }

	for _, bad := range []params{
		{"name": "files", "command": "npx", "url": "https://x"},
		{"name": "", "command": "npx"},
		{"name": "1files", "command": "npx"},
		{"name": "files", "url": "file:///etc/passwd"},
		{"name": "files", "command": "npx", "cwd": "relative"},
		{"name": "files", "url": "https://x", "args": []string{"a"}},
	} {
		app.Owner().Call("mcp.add", bad).AssertCode(api.CodeBadRequest)
	}

	app.Owner().Call("mcp.add", params{"name": "files", "command": "npx", "args": []string{"files-mcp"}}).AssertOK()
	app.Owner().Call("mcp.add", params{"name": "docs", "url": "https://docs.example/mcp", "disabled": true}).AssertOK()

	servers().Count("servers", 2).Equals("servers.0.state", "starting").Equals("servers.1.state", "off")

	app.Engine().Call("mcp.report", params{"name": "files", "state": "failed", "error": "npx not found"}).AssertOK()
	servers().Equals("servers.0.state", "failed").Equals("servers.0.error", "npx not found")

	extensiontest.Register(app, params{"name": "mcp_files", "tools": []params{{"name": "mcp_files_read", "description": "Read.", "input": params{"type": "object"}}}})
	servers().Equals("servers.0.state", "connected").Equals("servers.0.tools", []string{"mcp_files_read"})

	app.Engine().Call("mcp.report", params{"name": "docs", "state": "failed", "error": "refused"}).AssertOK()
	app.Owner().Call("mcp.add", params{"name": "docs", "url": "https://docs.example/mcp"}).AssertOK()
	servers().Equals("servers.1.state", "starting").Missing("servers.1.error")

	for range 2 {
		app.Owner().Call("mcp.remove", params{"name": "docs"}).AssertOK()
	}

	servers().Count("servers", 1).Equals("servers.0.name", "files")
}

func TestASecretIsKeptInAFileOnlyTheOwnerReads(t *testing.T) {
	t.Parallel()

	app := nytetest.New(t)
	path := app.Engine().Call("secrets.put", params{"name": "GITHUB_TOKEN", "value": "ghp_x"}).String("path")

	info, err := os.Stat(path)
	if err != nil || info.Mode().Perm() != 0o600 {
		t.Fatalf("the secret's file is %v, %v; want one only the owner reads", info, err)
	}

	if held, _ := os.ReadFile(path); string(held) != "ghp_x" {
		t.Errorf("the file holds %q", held)
	}

	if app.Engine().Call("secrets.put", params{"name": "../escape", "value": "x"}).Err() == nil {
		t.Error("secrets.put took a name with a path in it")
	}

	app.Owner().Call("secrets.list", params{}).JSON().Count("secrets", 1).Equals("secrets.0.name", "GITHUB_TOKEN")

	for range 2 {
		app.Owner().Call("secrets.remove", params{"name": "GITHUB_TOKEN"}).AssertOK()
	}

	if _, err := os.Stat(path); !errors.Is(err, os.ErrNotExist) {
		t.Errorf("the secret's file is still there: %v", err)
	}
}

func TestExtensionToolCallbackSchemaIncludesCall(t *testing.T) {
	t.Parallel()

	app := nytetest.New(t)

	req, err := http.NewRequestWithContext(t.Context(), http.MethodGet, "http://nyte/api/help", http.NoBody)
	if err != nil {
		t.Fatal(err)
	}

	resp, err := connections.Client(app.Owner().Socket()).Do(req)
	if err != nil {
		t.Fatal(err)
	}

	defer func() { _ = resp.Body.Close() }()

	var manifest jsontext.Value
	if err := json.UnmarshalRead(resp.Body, &manifest); err != nil {
		t.Fatal(err)
	}

	nytetest.NewJSON(t, "the manifest", manifest).Scope("services.properties.extension.properties.extension\\.tool.properties.params", func(p *nytetest.JSON) {
		p.Equals("properties.call.type", "string").Where("required", func(required []string) bool { return slices.Contains(required, "call") })
	})
}

type noopAnswerer struct {
	toolReply jsontext.Value
	cmdReply  jsontext.Value
}

func (a noopAnswerer) Answer(_ context.Context, method string, _ jsontext.Value, _ func(jsontext.Value) error) (jsontext.Value, error) {
	if method == "extension.tool" {
		return a.toolReply, nil
	}
	return a.cmdReply, nil
}

func BenchmarkExtensionDispatch(b *testing.B) {
	st, err := store.Open(b.Context(), filepath.Join(b.TempDir(), "bench.db"))
	if err != nil {
		b.Fatal(err)
	}
	b.Cleanup(func() { _ = st.Close() })

	exts := extensions.New(st, settings.New(st, nil), nil)
	reg := api.NewRegistry(exts.Methods()...)
	offer, err := reg.Offer(api.Engine{}, []string{"extension"})
	if err != nil {
		b.Fatal(err)
	}

	answerer := noopAnswerer{
		toolReply: jsontext.Value(`{"output":"ok"}`),
		cmdReply:  jsontext.Value(`{"notice":"ok"}`),
	}

	var wg sync.WaitGroup
	regCtx, stopRegs := context.WithCancel(b.Context())
	b.Cleanup(func() {
		stopRegs()
		wg.Wait()
	})

	for i := range 8 {
		name := fmt.Sprintf("ext_%d", i)
		tools := make([]params, 4)
		for j := range tools {
			tools[j] = params{
				"name":        fmt.Sprintf("%s_tool_%d", name, j),
				"description": "Bench tool.",
				"input":       params{"type": "object", "properties": params{"who": params{"type": "string"}}, "required": []string{"who"}},
			}
		}
		cmds := make([]params, 2)
		for j := range cmds {
			cmds[j] = params{"name": fmt.Sprintf("%s_cmd_%d", name, j), "description": "Bench cmd."}
		}
		prompts := make([]params, 2)
		for j := range prompts {
			prompts[j] = params{"id": fmt.Sprintf("p%d", j), "order": 20 + j, "text": "Bench prompt."}
		}
		raw, marshalErr := json.Marshal(params{"name": name, "tools": tools, "commands": cmds, "prompts": prompts})
		if marshalErr != nil {
			b.Fatal(marshalErr)
		}
		ready := make(chan struct{})
		wg.Go(func() {
			var once sync.Once
			_, _ = reg.Call(offer.Bind(regCtx, answerer), api.Engine{}, "extensions.register", raw, func(jsontext.Value) error {
				once.Do(func() { close(ready) })
				return nil
			})
		})
		<-ready
	}

	b.Run("run_tool", func(b *testing.B) {
		ctx := b.Context()
		call := extensions.Call{
			Tool:  "ext_7_tool_3",
			Input: api.JSONObject(`{"who":"ada"}`),
			Chat:  id.NewChat(),
			Run:   id.NewRun(),
			Call:  "c1",
		}
		show := func(string) {}
		b.ReportAllocs()
		b.ResetTimer()
		for b.Loop() {
			if _, outcome, _, ok := exts.Run(ctx, call, show); !ok || outcome != "ok" {
				b.Fatalf("Run: ok=%v outcome=%q", ok, outcome)
			}
		}
	})

	b.Run("run_command", func(b *testing.B) {
		ctx := b.Context()
		raw := jsontext.Value(fmt.Sprintf(`{"name":"ext_7_cmd_1","text":"hi","id":%q}`, id.NewEntry().String()))
		b.ReportAllocs()
		b.ResetTimer()
		for b.Loop() {
			if _, apiErr := reg.Call(ctx, api.Owner{}, "commands.run", raw, nil); apiErr != nil {
				b.Fatalf("commands.run: %v", apiErr)
			}
		}
	})

	b.Run("tools", func(b *testing.B) {
		b.ReportAllocs()
		b.ResetTimer()
		for b.Loop() {
			if got := exts.Tools(); len(got) != 32 {
				b.Fatalf("Tools: len=%d", len(got))
			}
		}
	})

	b.Run("added", func(b *testing.B) {
		b.ReportAllocs()
		b.ResetTimer()
		for b.Loop() {
			if got := exts.Added(); len(got.Sections) != 16 {
				b.Fatalf("Added: len=%d", len(got.Sections))
			}
		}
	})

	b.Run("extensions_list", func(b *testing.B) {
		ctx := b.Context()
		empty := jsontext.Value(`{}`)
		b.ReportAllocs()
		b.ResetTimer()
		for b.Loop() {
			if _, apiErr := reg.Call(ctx, api.Owner{}, "extensions.list", empty, nil); apiErr != nil {
				b.Fatalf("extensions.list: %v", apiErr)
			}
		}
	})

	b.Run("commands_list", func(b *testing.B) {
		ctx := b.Context()
		empty := jsontext.Value(`{}`)
		b.ReportAllocs()
		b.ResetTimer()
		for b.Loop() {
			if _, apiErr := reg.Call(ctx, api.Owner{}, "commands.list", empty, nil); apiErr != nil {
				b.Fatalf("commands.list: %v", apiErr)
			}
		}
	})
}

func BenchmarkExtensionCommandSocket(b *testing.B) {
	sockets, err := os.MkdirTemp("/tmp", "nxb-") //nolint:usetesting // b.TempDir is too long for a Unix socket path.
	if err != nil {
		b.Fatal(err)
	}
	b.Cleanup(func() { _ = os.RemoveAll(sockets) })

	st, err := store.Open(b.Context(), filepath.Join(b.TempDir(), "bench.db"))
	if err != nil {
		b.Fatal(err)
	}
	b.Cleanup(func() { _ = st.Close() })

	exts := extensions.New(st, settings.New(st, nil), nil)
	reg := api.NewRegistry(exts.Methods()...)
	log := slog.New(slog.NewTextHandler(b.Output(), &slog.HandlerOptions{Level: slog.LevelError}))
	ownerSock, engineSock := filepath.Join(sockets, "o"), filepath.Join(sockets, "e")

	serving, stopServing := context.WithCancel(context.Background())
	served := make(chan error, 1)
	go func() {
		served <- connections.Serve(serving, reg, log,
			connections.Socket{Path: ownerSock, Admit: connections.Owner},
			connections.Socket{Path: engineSock, Admit: connections.Engine})
	}()
	b.Cleanup(func() {
		stopServing()
		if serveErr := <-served; serveErr != nil {
			b.Errorf("Serve: %v", serveErr)
		}
	})

	dial := func(sock string, answer client.Answer, services ...string) *client.Client {
		deadline := time.Now().Add(10 * time.Second)
		for {
			c, dialErr := client.DialServing(b.Context(), sock, answer, services...)
			if dialErr == nil {
				b.Cleanup(func() { _ = c.Close() })
				return c
			}
			if time.Now().After(deadline) {
				b.Fatalf("dial %s: %v", sock, dialErr)
			}
			time.Sleep(time.Millisecond)
		}
	}

	owner := dial(ownerSock, nil)
	extConn := dial(engineSock, func(context.Context, string, jsontext.Value, func(any) error) (any, error) {
		return params{"notice": "ok"}, nil
	}, "extension")

	regCtx, cancelReg := context.WithCancel(b.Context())
	ready, regDone := make(chan struct{}), make(chan error, 1)
	go func() {
		var once sync.Once
		regDone <- extConn.Stream(regCtx, "extensions.register", params{
			"name":     "bench",
			"commands": []params{{"name": "ping", "description": "Ping."}},
		}, func(jsontext.Value) error {
			once.Do(func() { close(ready) })
			return nil
		}, nil)
	}()
	b.Cleanup(func() {
		cancelReg()
		if regErr := <-regDone; regErr != nil && !errors.Is(regErr, context.Canceled) {
			b.Errorf("extensions.register: %v", regErr)
		}
	})
	<-ready

	req := params{"name": "ping", "text": "hi", "id": id.NewEntry().String()}
	var resp struct {
		Notice string `json:"notice"`
	}
	ctx := b.Context()
	b.ReportAllocs()
	b.ResetTimer()
	for b.Loop() {
		if callErr := owner.Call(ctx, "commands.run", req, &resp); callErr != nil {
			b.Fatalf("commands.run: %v", callErr)
		}
	}
}
