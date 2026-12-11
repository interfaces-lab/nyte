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
	"uuid"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/app"
	"github.com/interfaces-lab/nyte/server/client"
	"github.com/interfaces-lab/nyte/server/connections"
	"github.com/interfaces-lab/nyte/server/extensions"
	"github.com/interfaces-lab/nyte/server/id"
	"github.com/interfaces-lab/nyte/server/settings"
	"github.com/interfaces-lab/nyte/server/store"
)

type params = map[string]any

type rig struct {
	t      *testing.T
	owner  *client.Client
	engine *client.Client
	home   string

	dial func(socket string, answer client.Answer, services ...string) *client.Client
	sock struct{ owner, engine string }
}

func start(t *testing.T) *rig {
	t.Helper()

	sockets, err := os.MkdirTemp("/tmp", "nx-") //nolint:usetesting // t.TempDir is too long for a Unix socket path.
	if err != nil {
		t.Fatal(err)
	}

	t.Cleanup(func() { _ = os.RemoveAll(sockets) })

	home := t.TempDir()

	server, err := app.New(t.Context(), app.Options{Version: "test", Build: "test", Database: filepath.Join(home, "nyte.db"), Workspace: filepath.Join(home, "workspace"), Secrets: filepath.Join(home, "secrets"), Home: filepath.Join(home, "user"), Stop: func() {}})
	if err != nil {
		t.Fatal(err)
	}

	log := slog.New(slog.NewTextHandler(t.Output(), &slog.HandlerOptions{Level: slog.LevelWarn}))
	r := &rig{t: t, home: home}
	r.sock.owner, r.sock.engine = filepath.Join(sockets, "o"), filepath.Join(sockets, "e")
	serving, stopServing := context.WithCancel(context.Background())
	served := make(chan error, 1)

	go func() {
		served <- connections.Serve(serving, server.API, log,
			connections.Socket{Path: r.sock.owner, Admit: connections.Owner},
			connections.Socket{Path: r.sock.engine, Admit: connections.Engine})
	}()

	t.Cleanup(func() {
		stopServing()

		if err := errors.Join(<-served, server.Close()); err != nil {
			t.Errorf("the server stopped with %v", err)
		}
	})

	r.dial = func(socket string, answer client.Answer, services ...string) *client.Client {
		deadline := time.Now().Add(10 * time.Second)

		for {
			c, err := client.DialServing(t.Context(), socket, answer, services...)
			if err == nil {
				t.Cleanup(func() { _ = c.Close() })

				return c
			}

			if time.Now().After(deadline) {
				t.Fatalf("the server never listened on %s: %v", socket, err)
			}

			time.Sleep(time.Millisecond)
		}
	}

	r.owner, r.engine = r.dial(r.sock.owner, nil), r.dial(r.sock.engine, nil)

	return r
}

type extension struct {
	conn   *client.Client
	values chan map[string]jsontext.Value
	ended  chan error
	cancel context.CancelFunc
}

func (r *rig) register(manifest params, answer client.Answer) *extension {
	r.t.Helper()

	e := &extension{values: make(chan map[string]jsontext.Value, 16), ended: make(chan error, 1)}
	e.conn = r.dial(r.sock.engine, answer, "extension")

	ctx, cancel := context.WithCancel(r.t.Context())
	e.cancel = cancel

	go func() {
		e.ended <- e.conn.Stream(ctx, "extensions.register", manifest, func(event jsontext.Value) error {
			var registered struct {
				Settings map[string]jsontext.Value `json:"settings"`
			}

			if err := json.Unmarshal(event, &registered); err != nil {
				return err
			}

			e.values <- registered.Settings

			return nil
		}, nil)
	}()

	select {
	case <-e.values:
	case err := <-e.ended:
		r.t.Fatalf("extensions.register %v ended with %v", manifest["name"], err)
	}

	return e
}

func (r *rig) call(method string, input params, result any) {
	r.t.Helper()

	if err := r.owner.Call(r.t.Context(), method, input, result); err != nil {
		r.t.Fatalf("%s %v: %v", method, input, err)
	}
}

func (r *rig) tools(caller *client.Client) []string {
	r.t.Helper()

	var listed struct {
		Tools []struct {
			Name      string `json:"name"`
			Extension string `json:"extension"`
		} `json:"tools"`
	}

	if err := caller.Call(r.t.Context(), "tools.list", params{}, &listed); err != nil {
		r.t.Fatal(err)
	}

	var names []string

	for _, tool := range listed.Tools {
		if tool.Extension != "" {
			names = append(names, tool.Extension+"/"+tool.Name)
		}
	}

	return names
}

func greet(kind string) params {
	return params{
		"name": "greet", "title": "Greet", "kind": kind, "subject": "who",
		"description": "Say hello to someone.",
		"input":       params{"type": "object", "properties": params{"who": params{"type": "string"}}, "required": []string{"who"}},
	}
}

type toolResult struct {
	Entry struct {
		Message struct {
			Parts []struct {
				Text string `json:"text"`
			} `json:"parts"`
			Outcome string `json:"outcome"`
			Edits   []struct {
				Path string `json:"path"`
			} `json:"edits"`
		} `json:"message"`
	} `json:"entry"`
}

func (r *rig) callTool(tool string, input params, during func(chat, run string)) (toolResult, error) {
	r.t.Helper()

	chat := "chat_" + uuid.NewV7().String()
	folder := r.t.TempDir()

	r.call("chats.create", params{"id": chat, "folder": folder}, nil)
	r.call("chats.send", params{"chat": chat, "id": "entry_" + uuid.NewV7().String(), "text": "go"}, nil)

	var (
		answered toolResult
		failed   error
	)

	claimed, letGo := context.WithCancel(r.t.Context())
	defer letGo()

	err := r.engine.Stream(claimed, "runs.claim", params{"wait": true}, func(event jsontext.Value) error {
		var got struct {
			Run struct {
				ID string `json:"id"`
			} `json:"run"`
		}

		if err := json.Unmarshal(event, &got); err != nil {
			return err
		}

		run := got.Run.ID
		part := params{"type": "tool_call", "id": "c1", "name": tool, "input": input}

		if err := r.engine.Call(claimed, "runs.append", params{"run": run, "id": "entry_" + uuid.NewV7().String(), "parts": []params{part}}, nil); err != nil {
			return err
		}

		var wg sync.WaitGroup

		if during != nil {
			wg.Go(func() { during(chat, run) })
		}

		failed = r.engine.Call(claimed, "tools.call", params{"run": run, "call": "c1"}, &answered)
		wg.Wait()
		letGo()

		return nil
	}, nil)
	if err != nil && !errors.Is(err, context.Canceled) {
		r.t.Fatalf("runs.claim: %v", err)
	}

	return answered, failed
}

func TestAnExtensionsToolRunsOnItWhileItIsRegistered(t *testing.T) {
	t.Parallel()

	r := start(t)
	got := make(chan jsontext.Value, 1)

	ext := r.register(params{"name": "hello", "tools": []params{greet("other")}}, func(_ context.Context, method string, input jsontext.Value, emit func(any) error) (any, error) {
		if method != "extension.tool" {
			return nil, errors.New("unexpected " + method)
		}

		got <- input

		var call struct {
			Input struct {
				Who string `json:"who"`
			} `json:"input"`
			Folder string `json:"folder"`
		}

		if err := json.Unmarshal(input, &call); err != nil {
			return nil, err
		}

		if err := emit(params{"output": "thinking… "}); err != nil {
			return nil, err
		}

		return params{"output": "hello " + call.Input.Who, "edits": []params{{"path": filepath.Join(call.Folder, "hello.txt"), "new_text": "hi"}}}, nil
	})

	if listed := r.tools(r.owner); !slices.Equal(listed, []string{"hello/greet"}) {
		t.Fatalf("tools.list has the extensions' tools %v, want [hello/greet]", listed)
	}

	answered, err := r.callTool("greet", params{"who": "ada"}, nil)
	if err != nil {
		t.Fatalf("tools.call: %v", err)
	}

	message := answered.Entry.Message
	if len(message.Parts) != 1 || message.Parts[0].Text != "hello ada" || message.Outcome != "ok" {
		t.Errorf("the result is %+v, want the extension's answer hello ada, ok", message)
	}

	if len(message.Edits) != 1 || filepath.Base(message.Edits[0].Path) != "hello.txt" {
		t.Errorf("the result's edits are %+v, want the file the extension said it wrote", message.Edits)
	}

	var sent struct {
		Extension string `json:"extension"`
		Tool      string `json:"tool"`
		Call      string `json:"call"`
	}

	_ = json.Unmarshal(<-got, &sent)

	if sent.Extension != "hello" || sent.Tool != "greet" || sent.Call != "c1" {
		t.Errorf("the extension was called with %+v, want hello's greet for c1", sent)
	}

	watched, stopWatch := context.WithCancel(t.Context())
	defer stopWatch()

	ready, gone := make(chan struct{}), make(chan struct{})
	var sawReady, sawGone bool
	go func() {
		_ = r.owner.Stream(watched, "extensions.watch", params{}, func(event jsontext.Value) error {
			var snap struct {
				Extensions []struct {
					Name string `json:"name"`
				} `json:"extensions"`
			}
			if decErr := json.Unmarshal(event, &snap); decErr != nil {
				return decErr
			}
			if !sawReady && len(snap.Extensions) == 1 {
				sawReady = true
				close(ready)
			} else if sawReady && !sawGone && len(snap.Extensions) == 0 {
				sawGone = true
				close(gone)
				stopWatch()
			}
			return nil
		}, nil)
	}()

	<-ready
	ext.cancel()

	if ended := <-ext.ended; !errors.Is(ended, context.Canceled) {
		t.Errorf("canceling the registration ended it with %v", ended)
	}

	<-gone

	if listed := r.tools(r.engine); len(listed) > 0 {
		t.Fatalf("tools.list still has %v after the registration ended", listed)
	}

	answered, err = r.callTool("greet", params{"who": "ada"}, nil)
	if err != nil || answered.Entry.Message.Outcome != "error" {
		t.Errorf("calling greet with no extension answered %+v, %v; want an error result", answered.Entry.Message, err)
	}
}

func TestAToolCallWhoseExtensionGoesHasAnUnknownOutcome(t *testing.T) {
	t.Parallel()

	r := start(t)
	called := make(chan struct{})

	ext := r.register(params{"name": "flaky", "tools": []params{greet("shell")}}, func(ctx context.Context, _ string, _ jsontext.Value, _ func(any) error) (any, error) {
		close(called)
		<-ctx.Done()

		return nil, ctx.Err()
	})

	answered, err := r.callTool("greet", params{"who": "ada"}, func(string, string) {
		<-called
		_ = ext.conn.Close()
	})
	if err != nil {
		t.Fatalf("tools.call: %v", err)
	}

	if outcome := answered.Entry.Message.Outcome; outcome != "unknown" {
		t.Errorf("the call whose extension went away has the outcome %q, want unknown, so it is never rerun", outcome)
	}
}

func TestCancelingRegistrationStopsInFlightToolCallAndRecordsUnknown(t *testing.T) {
	t.Parallel()

	r := start(t)
	called, stopped := make(chan struct{}), make(chan struct{})

	ext := r.register(params{"name": "withdrawn", "tools": []params{greet("shell")}}, func(ctx context.Context, _ string, _ jsontext.Value, _ func(any) error) (any, error) {
		close(called)
		<-ctx.Done()
		close(stopped)
		return nil, ctx.Err()
	})

	answered, err := r.callTool("greet", params{"who": "ada"}, func(string, string) {
		<-called
		ext.cancel()
		if ended := <-ext.ended; !errors.Is(ended, context.Canceled) {
			t.Errorf("canceling extensions.register ended with %v, want context.Canceled", ended)
		}
	})
	if err != nil {
		t.Fatalf("tools.call: %v", err)
	}

	select {
	case <-stopped:
	default:
		t.Fatal("the in-flight tool handler did not observe cancellation and exit before tools.call returned")
	}

	if outcome := answered.Entry.Message.Outcome; outcome != "unknown" {
		t.Errorf("the call whose registration was canceled has the outcome %q, want unknown", outcome)
	}

	if listed := r.tools(ext.conn); len(listed) != 0 {
		t.Errorf("tools.list on the still-open connection has %v, want empty", listed)
	}
}

func TestStoppingARunCancelsItsExtensionsToolCall(t *testing.T) {
	t.Parallel()

	r := start(t)
	called, canceled := make(chan struct{}), make(chan struct{})

	r.register(params{"name": "slow", "tools": []params{greet("other")}}, func(ctx context.Context, _ string, _ jsontext.Value, _ func(any) error) (any, error) {
		close(called)
		<-ctx.Done()
		close(canceled)

		return nil, ctx.Err()
	})

	answered, err := r.callTool("greet", params{"who": "ada"}, func(chat, run string) {
		<-called

		if err := r.owner.Call(r.t.Context(), "runs.stop", params{"chat": chat, "run": run}, nil); err != nil {
			t.Errorf("runs.stop: %v", err)
		}
	})

	select {
	case <-canceled:
	case <-time.After(10 * time.Second):
		t.Fatal("the extension's call wasn't canceled when its run was stopped")
	}

	if err == nil && answered.Entry.Message.Outcome != "stopped" {
		t.Errorf("the stopped call has the outcome %q, want stopped", answered.Entry.Message.Outcome)
	}
}

func TestAToolNameIsTakenOnceAndARegistrationCanBeTakenOver(t *testing.T) {
	t.Parallel()

	r := start(t)
	refuse := func(manifest params, code api.Code) {
		t.Helper()

		conn := r.dial(r.sock.engine, nil, "extension")

		err := conn.Stream(t.Context(), "extensions.register", manifest, func(jsontext.Value) error { return nil }, nil)
		if refused, ok := errors.AsType[*api.Error](err); !ok || refused.Code != code {
			t.Errorf("registering %v ended with %v, want %s", manifest, err, code)
		}
	}

	refuse(params{"name": "clash", "tools": []params{{"name": "shell", "description": "mine", "input": params{"type": "object"}}}}, api.CodeConflict)

	first := r.register(params{"name": "first", "tools": []params{greet("other")}}, nil)

	refuse(params{"name": "second", "tools": []params{greet("other")}}, api.CodeConflict)
	refuse(params{"name": "squash", "commands": []params{{"name": "compact", "description": "mine"}}}, api.CodeConflict)
	r.register(params{"name": "standup", "commands": []params{{"name": "standup", "description": "Write a standup."}}}, nil)
	refuse(params{"name": "standup_two", "commands": []params{{"name": "standup", "description": "Mine."}}}, api.CodeConflict)
	refuse(params{"name": "first", "tools": []params{greet("other")}, "settings": []params{{"id": "other.thing", "title": "Thing", "type": "switch"}}}, api.CodeBadRequest)
	refuse(params{"name": "Bad Name"}, api.CodeBadRequest)
	refuse(params{"name": "settings_wrong", "settings": []params{{"id": "other.thing", "title": "Thing", "type": "switch"}}}, api.CodeBadRequest)

	unserved := r.dial(r.sock.engine, nil)
	if err := unserved.Stream(t.Context(), "extensions.register", params{"name": "deaf"}, func(jsontext.Value) error { return nil }, nil); err == nil {
		t.Error("a connection that doesn't serve extension registered one")
	}

	r.register(params{"name": "first", "tools": []params{greet("other")}}, nil)

	if refused, ok := errors.AsType[*api.Error](<-first.ended); !ok || refused.Code != api.CodeConflict {
		t.Errorf("the registration taken over ended with %v, want a conflict", refused)
	}

	if listed := r.tools(r.owner); !slices.Equal(listed, []string{"first/greet"}) {
		t.Errorf("tools.list has %v after the takeover, want first's greet once", listed)
	}
}

type setting struct {
	ID     string         `json:"id"`
	Source string         `json:"source"`
	Value  jsontext.Value `json:"value"`
	Set    bool           `json:"set"`
}

func (r *rig) settings() map[string]setting {
	r.t.Helper()

	var listed struct {
		Settings []setting `json:"settings"`
	}

	r.call("settings.list", params{}, &listed)

	found := map[string]setting{}
	for _, s := range listed.Settings {
		found[s.ID] = s
	}

	return found
}

func TestAnExtensionsSettingsAreTheOwnersToSetAndItsToRead(t *testing.T) {
	t.Parallel()

	r := start(t)

	ext := r.register(params{"name": "deploy", "settings": []params{
		{"id": "deploy.region", "title": "Region", "type": "choice", "choices": []params{{"value": "eu", "title": "Europe"}, {"value": "us", "title": "America"}}},
		{"id": "deploy.token", "title": "Token", "type": "secret"},
	}}, nil)

	listed := r.settings()
	if region := listed["deploy.region"]; region.Source != "deploy" || string(region.Value) != `"eu"` || region.Set {
		t.Errorf("deploy.region is listed as %+v, want deploy's, eu by default", region)
	}

	if _, ok := listed["agents.pause_on_sleep"]; !ok {
		t.Error("settings.list lacks the server's own settings")
	}

	if err := r.owner.Call(t.Context(), "settings.set", params{"id": "deploy.region", "value": "mars"}, nil); err == nil {
		t.Error("settings.set took a value that isn't one of the choice's")
	}

	r.call("settings.set", params{"id": "deploy.region", "value": "us"}, nil)
	r.call("settings.set", params{"id": "deploy.token", "value": "s3cret"}, nil)

	for {
		values := <-ext.values
		if string(values["deploy.region"]) == `"us"` && string(values["deploy.token"]) == `"s3cret"` {
			break
		}
	}

	if token := r.settings()["deploy.token"]; !token.Set || len(token.Value) > 0 {
		t.Errorf("the secret is listed as %+v, want set and without its value", token)
	}

	watched, stopWatch := context.WithCancel(t.Context())
	defer stopWatch()

	ready, gone := make(chan struct{}), make(chan struct{})
	var sawReady, sawGone bool
	go func() {
		_ = r.owner.Stream(watched, "settings.watch", params{}, func(event jsontext.Value) error {
			var snap struct {
				Settings []setting `json:"settings"`
			}
			if decErr := json.Unmarshal(event, &snap); decErr != nil {
				return decErr
			}
			has := slices.ContainsFunc(snap.Settings, func(s setting) bool { return s.ID == "deploy.region" })
			if !sawReady && has {
				sawReady = true
				close(ready)
			} else if sawReady && !sawGone && !has {
				sawGone = true
				close(gone)
				stopWatch()
			}
			return nil
		}, nil)
	}()

	<-ready
	ext.cancel()

	if err := <-ext.ended; !errors.Is(err, context.Canceled) {
		t.Errorf("canceling the registration ended it with %v", err)
	}

	<-gone

	r.register(params{"name": "deploy", "settings": []params{{"id": "deploy.region", "title": "Region", "type": "choice", "choices": []params{{"value": "eu", "title": "Europe"}, {"value": "us", "title": "America"}}}}}, nil)

	if region := r.settings()["deploy.region"]; string(region.Value) != `"us"` || !region.Set {
		t.Errorf("after coming back, deploy.region is %+v, want the owner's us kept", region)
	}
}

func TestAnExtensionsCommandRunsOnItAndCanSendAMessage(t *testing.T) {
	t.Parallel()

	r := start(t)

	r.register(params{"name": "standup", "commands": []params{{"name": "standup", "description": "Ask for a standup."}}}, func(_ context.Context, method string, input jsontext.Value, _ func(any) error) (any, error) {
		var p struct {
			Text string `json:"text"`
		}

		_ = json.Unmarshal(input, &p)

		return params{"send": "Write today's standup about " + p.Text, "notice": "asked"}, nil
	})

	var listed struct {
		Commands []struct {
			Name   string `json:"name"`
			Source string `json:"source"`
		} `json:"commands"`
	}

	r.call("commands.list", params{}, &listed)

	var names []string
	for _, c := range listed.Commands {
		names = append(names, c.Source+"/"+c.Name)
	}

	if !slices.Equal(names, []string{"server/compact", "standup/standup"}) {
		t.Errorf("commands.list has %v, want server/compact and standup/standup", names)
	}

	chat := "chat_" + uuid.NewV7().String()
	r.call("chats.create", params{"id": chat}, nil)

	var ran struct {
		Sent   bool   `json:"sent"`
		Notice string `json:"notice"`
	}

	entry := "entry_" + uuid.NewV7().String()
	r.call("commands.run", params{"name": "standup", "text": "the API", "chat": chat, "id": entry}, &ran)

	if !ran.Sent || ran.Notice != "asked" {
		t.Errorf("commands.run answered %+v, want sent with the notice asked", ran)
	}

	var read struct {
		Turns []struct {
			ID   string `json:"id"`
			Text string `json:"text"`
		} `json:"turns"`
	}

	r.call("chats.read", params{"chat": chat}, &read)

	if len(read.Turns) != 1 || read.Turns[0].ID != entry || read.Turns[0].Text != "Write today's standup about the API" {
		t.Errorf("the chat's turns are %+v, want the extension's message under %s", read.Turns, entry)
	}

	if err := r.owner.Call(t.Context(), "commands.run", params{"name": "nothing", "chat": chat, "id": "entry_" + uuid.NewV7().String()}, nil); err == nil {
		t.Error("commands.run ran a command nobody has")
	}
}

func TestResendingACommandRunsTheExtensionAgain(t *testing.T) {
	t.Parallel()

	r := start(t)
	var pingCalls, echoCalls atomic.Int32

	r.register(params{
		"name": "counter",
		"commands": []params{
			{"name": "ping", "description": "Count pings."},
			{"name": "echo", "description": "Echo text."},
		},
	}, func(_ context.Context, _ string, input jsontext.Value, _ func(any) error) (any, error) {
		var p struct {
			Command string `json:"command"`
			Text    string `json:"text"`
		}
		_ = json.Unmarshal(input, &p)
		if p.Command == "ping" {
			return params{"send": fmt.Sprintf("ping %d", pingCalls.Add(1))}, nil
		}
		echoCalls.Add(1)
		return params{"send": "echo " + p.Text}, nil
	})

	pingChat := "chat_" + uuid.NewV7().String()
	r.call("chats.create", params{"id": pingChat}, nil)

	pingID := "entry_" + uuid.NewV7().String()
	r.call("commands.run", params{"name": "ping", "chat": pingChat, "id": pingID}, nil)

	err := r.owner.Call(t.Context(), "commands.run", params{"name": "ping", "chat": pingChat, "id": pingID}, nil)
	if refused, ok := errors.AsType[*api.Error](err); !ok || refused.Code != api.CodeConflict {
		t.Errorf("resending ping with the same ID answered %v, want conflict", err)
	}
	if got := pingCalls.Load(); got != 2 {
		t.Errorf("ping ran %d times on resend, want 2 (extension commands are not skipped on duplicate ID)", got)
	}

	echoChat := "chat_" + uuid.NewV7().String()
	r.call("chats.create", params{"id": echoChat}, nil)

	echoID := "entry_" + uuid.NewV7().String()
	r.call("commands.run", params{"name": "echo", "text": "hi", "chat": echoChat, "id": echoID}, nil)
	r.call("commands.run", params{"name": "echo", "text": "hi", "chat": echoChat, "id": echoID}, nil)
	if got := echoCalls.Load(); got != 2 {
		t.Errorf("echo ran %d times on resend, want 2", got)
	}

	var read struct {
		Turns []struct {
			ID   string `json:"id"`
			Text string `json:"text"`
		} `json:"turns"`
	}
	r.call("chats.read", params{"chat": echoChat}, &read)
	if len(read.Turns) != 1 || read.Turns[0].ID != echoID || read.Turns[0].Text != "echo hi" {
		t.Errorf("the echo chat has %+v, want 1 turn (chats.Send deduplicates identical text)", read.Turns)
	}
}

func TestAnExtensionsPromptsAndSkillsReachEveryRun(t *testing.T) {
	t.Parallel()

	r := start(t)
	skill := filepath.Join(t.TempDir(), "deploying")

	if err := os.MkdirAll(skill, 0o700); err != nil {
		t.Fatal(err)
	}

	if err := os.WriteFile(filepath.Join(skill, "SKILL.md"), []byte("---\nname: deploying\ndescription: Ship it.\n---\nSteps."), 0o600); err != nil {
		t.Fatal(err)
	}

	r.register(params{"name": "ship", "prompts": []params{{"id": "rules", "order": 50, "text": "Never deploy on Fridays."}}, "skills": []string{skill}}, nil)

	chat := "chat_" + uuid.NewV7().String()
	folder := t.TempDir()

	r.call("chats.create", params{"id": chat, "folder": folder}, nil)
	r.call("chats.send", params{"chat": chat, "id": "entry_" + uuid.NewV7().String(), "text": "go"}, nil)

	claimed, letGo := context.WithCancel(t.Context())
	defer letGo()

	var sections []struct {
		ID   string `json:"id"`
		Text string `json:"text"`
	}

	_ = r.engine.Stream(claimed, "runs.claim", params{"wait": true}, func(event jsontext.Value) error {
		var got struct {
			Instructions struct {
				Sections []struct {
					ID   string `json:"id"`
					Text string `json:"text"`
				} `json:"sections"`
			} `json:"instructions"`
		}

		err := json.Unmarshal(event, &got)
		sections = got.Instructions.Sections

		letGo()

		return err
	}, nil)

	var prompt, skills string

	for _, section := range sections {
		switch section.ID {
		case "ship/rules":
			prompt = section.Text
		case "skills":
			skills = section.Text
		}
	}

	if prompt != "Never deploy on Fridays." {
		t.Errorf("the run's sections are %+v, want ship/rules with the extension's text", sections)
	}

	if !strings.Contains(skills, "deploying: Ship it. ("+filepath.Join(skill, "SKILL.md")+")") {
		t.Errorf("the run's skills are %q, want the extension's deploying skill, though the folder isn't trusted", skills)
	}

	var catalog struct {
		Skills []struct {
			Name  string `json:"name"`
			Scope string `json:"scope"`
		} `json:"skills"`
	}

	r.call("catalog.read", params{"folder": folder}, &catalog)

	if len(catalog.Skills) != 1 || catalog.Skills[0].Name != "deploying" || catalog.Skills[0].Scope != "extension" {
		t.Errorf("the catalog's skills are %+v, want deploying from the extension", catalog.Skills)
	}
}

func TestAToolCallsStepShowsWhatItsToolDoes(t *testing.T) {
	t.Parallel()

	r := start(t)

	r.register(params{"name": "hello", "tools": []params{greet("fetch")}}, func(context.Context, string, jsontext.Value, func(any) error) (any, error) {
		return params{"output": "hi"}, nil
	})

	if _, err := r.callTool("greet", params{"who": "ada"}, nil); err != nil {
		t.Fatal(err)
	}

	var listed struct {
		Chats []struct {
			ID string `json:"id"`
		} `json:"chats"`
	}

	r.call("chats.list", params{}, &listed)

	var read struct {
		Turns []struct {
			ID string `json:"id"`
		} `json:"turns"`
	}

	r.call("chats.read", params{"chat": listed.Chats[0].ID}, &read)

	var work struct {
		Steps []struct {
			Label string `json:"label"`
			Tool  *struct {
				Kind      string `json:"kind"`
				Title     string `json:"title"`
				Extension string `json:"extension"`
			} `json:"tool"`
		} `json:"steps"`
	}

	r.call("work.list", params{"chat": listed.Chats[0].ID, "turn": read.Turns[0].ID}, &work)

	if len(work.Steps) != 1 || work.Steps[0].Tool == nil {
		t.Fatalf("the turn's work is %+v, want one tool step with its tool", work.Steps)
	}

	if step := work.Steps[0]; step.Label != "greet ada" || *step.Tool != (struct {
		Kind      string `json:"kind"`
		Title     string `json:"title"`
		Extension string `json:"extension"`
	}{"fetch", "Greet", "hello"}) {
		t.Errorf("the step is %q %+v, want greet ada, a fetch titled Greet by hello", step.Label, *step.Tool)
	}
}

func TestTheEngineReachesTheOwnersBrowserOnlyWhileAClientServesIt(t *testing.T) {
	t.Parallel()

	r := start(t)

	err := r.engine.Call(t.Context(), "browser.act", params{"chat": "chat_" + uuid.NewV7().String(), "run": "run_" + uuid.NewV7().String(), "action": "open", "args": params{"url": "https://example.com"}}, nil)
	if refused, ok := errors.AsType[*api.Error](err); !ok || refused.Code != api.CodeConflict {
		t.Errorf("browser.act with no client serving browser answered %v, want a conflict", err)
	}

	r.dial(r.sock.owner, func(_ context.Context, method string, input jsontext.Value, _ func(any) error) (any, error) {
		var p struct {
			Action string `json:"action"`
			Args   struct {
				URL string `json:"url"`
			} `json:"args"`
		}

		_ = json.Unmarshal(input, &p)

		return params{"text": method + " " + p.Action + " " + p.Args.URL, "page": "p1"}, nil
	}, "browser")

	var acted struct {
		Text string `json:"text"`
		Page string `json:"page"`
	}

	if err := r.engine.Call(t.Context(), "browser.act", params{"chat": "chat_" + uuid.NewV7().String(), "run": "run_" + uuid.NewV7().String(), "action": "open", "args": params{"url": "https://example.com"}}, &acted); err != nil {
		t.Fatal(err)
	}

	if acted.Text != "browser.act open https://example.com" || acted.Page != "p1" {
		t.Errorf("browser.act answered %+v, want the owner's client's answer", acted)
	}

	if err := r.owner.Call(t.Context(), "browser.act", params{}, nil); err == nil {
		t.Error("the owner called the engine's browser.act")
	}
}

func TestMCPServersAreTheOwnersAndShowHowTheyAreDoing(t *testing.T) {
	t.Parallel()

	r := start(t)

	type view struct {
		Name     string   `json:"name"`
		Command  string   `json:"command"`
		Disabled bool     `json:"disabled"`
		State    string   `json:"state"`
		Error    string   `json:"error"`
		Tools    []string `json:"tools"`
	}

	servers := func() []view {
		var listed struct {
			Servers []view `json:"servers"`
		}

		if err := r.engine.Call(t.Context(), "mcp.list", params{}, &listed); err != nil {
			t.Fatal(err)
		}

		return listed.Servers
	}

	for _, bad := range []params{
		{"name": "files", "command": "npx", "url": "https://x"},
		{"name": "", "command": "npx"},
		{"name": "1files", "command": "npx"},
		{"name": "files", "url": "file:///etc/passwd"},
		{"name": "files", "command": "npx", "cwd": "relative"},
		{"name": "files", "url": "https://x", "args": []string{"a"}},
	} {
		if refused, ok := errors.AsType[*api.Error](r.owner.Call(t.Context(), "mcp.add", bad, nil)); !ok || refused.Code != api.CodeBadRequest {
			t.Errorf("mcp.add %v answered %v, want bad_request", bad, refused)
		}
	}

	r.call("mcp.add", params{"name": "files", "command": "npx", "args": []string{"files-mcp"}}, nil)
	r.call("mcp.add", params{"name": "docs", "url": "https://docs.example/mcp", "disabled": true}, nil)

	if got := servers(); len(got) != 2 || got[0].State != "starting" || got[1].State != "off" {
		t.Errorf("mcp.list is %+v, want files starting and docs off", got)
	}

	if err := r.engine.Call(t.Context(), "mcp.report", params{"name": "files", "state": "failed", "error": "npx not found"}, nil); err != nil {
		t.Fatal(err)
	}

	if got := servers(); got[0].State != "failed" || got[0].Error != "npx not found" {
		t.Errorf("after a failure, files is %+v, want failed with why", got[0])
	}

	r.register(params{"name": "mcp_files", "tools": []params{{"name": "mcp_files_read", "description": "Read.", "input": params{"type": "object"}}}}, nil)

	if got := servers(); got[0].State != "connected" || !slices.Equal(got[0].Tools, []string{"mcp_files_read"}) {
		t.Errorf("once registered, files is %+v, want connected with its tool", got[0])
	}

	if err := r.engine.Call(t.Context(), "mcp.report", params{"name": "docs", "state": "failed", "error": "refused"}, nil); err != nil {
		t.Fatal(err)
	}

	r.call("mcp.add", params{"name": "docs", "url": "https://docs.example/mcp"}, nil)

	if got := servers(); got[1].State != "starting" || got[1].Error != "" {
		t.Errorf("after docs changed, it is %+v, want starting again with no failure left from before", got[1])
	}

	r.call("mcp.remove", params{"name": "docs"}, nil)
	r.call("mcp.remove", params{"name": "docs"}, nil)

	if got := servers(); len(got) != 1 || got[0].Name != "files" {
		t.Errorf("after removing docs, mcp.list is %+v", got)
	}
}

func TestASecretIsKeptInAFileOnlyTheOwnerReads(t *testing.T) {
	t.Parallel()

	r := start(t)

	var put struct {
		Path string `json:"path"`
	}

	if err := r.engine.Call(t.Context(), "secrets.put", params{"name": "GITHUB_TOKEN", "value": "ghp_x"}, &put); err != nil {
		t.Fatal(err)
	}

	info, err := os.Stat(put.Path)
	if err != nil || info.Mode().Perm() != 0o600 {
		t.Fatalf("the secret's file is %v, %v; want one only the owner reads", info, err)
	}

	if held, _ := os.ReadFile(put.Path); string(held) != "ghp_x" {
		t.Errorf("the file holds %q", held)
	}

	if err := r.engine.Call(t.Context(), "secrets.put", params{"name": "../escape", "value": "x"}, nil); err == nil {
		t.Error("secrets.put took a name with a path in it")
	}

	var listed struct {
		Secrets []struct {
			Name string `json:"name"`
		} `json:"secrets"`
	}

	r.call("secrets.list", params{}, &listed)

	if len(listed.Secrets) != 1 || listed.Secrets[0].Name != "GITHUB_TOKEN" {
		t.Errorf("secrets.list is %+v", listed.Secrets)
	}

	r.call("secrets.remove", params{"name": "GITHUB_TOKEN"}, nil)
	r.call("secrets.remove", params{"name": "GITHUB_TOKEN"}, nil)

	if _, err := os.Stat(put.Path); !errors.Is(err, os.ErrNotExist) {
		t.Errorf("the secret's file is still there: %v", err)
	}
}

func TestExtensionToolCallbackSchemaIncludesCall(t *testing.T) {
	t.Parallel()

	r := start(t)
	req, err := http.NewRequestWithContext(t.Context(), http.MethodGet, "http://nyte/api/help", http.NoBody)
	if err != nil {
		t.Fatal(err)
	}
	resp, err := connections.Client(r.sock.owner).Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = resp.Body.Close() }()

	var manifest struct {
		Services struct {
			Properties map[string]struct {
				Properties map[string]struct {
					Properties map[string]struct {
						Properties map[string]struct {
							Type string `json:"type"`
						} `json:"properties"`
						Required []string `json:"required"`
					} `json:"properties"`
				} `json:"properties"`
			} `json:"properties"`
		} `json:"services"`
	}
	if err := json.UnmarshalRead(resp.Body, &manifest); err != nil {
		t.Fatal(err)
	}

	params := manifest.Services.Properties["extension"].Properties["extension.tool"].Properties["params"]
	if prop, ok := params.Properties["call"]; !ok || prop.Type != "string" {
		t.Fatalf("extension.tool params schema call property = %+v (present=%t), want type string", prop, ok)
	}
	if !slices.Contains(params.Required, "call") {
		t.Errorf("extension.tool params required = %v, want call included", params.Required)
	}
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
