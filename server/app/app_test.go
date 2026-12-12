package app_test

import (
	"context"
	"encoding/json/jsontext"
	"encoding/json/v2"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/app"
	"github.com/interfaces-lab/nyte/server/canvas"
	"github.com/interfaces-lab/nyte/server/id"
	"github.com/interfaces-lab/nyte/server/nytetest"
)

func TestServerVersionNamesTheServerByItsStore(t *testing.T) {
	t.Parallel()

	type version struct {
		Version string `json:"version"`
		Build   string `json:"build"`
		ID      string `json:"id"`
		Name    string `json:"name"`
		Schema  string `json:"schema"`
	}

	ask := func(database string) version {
		t.Helper()

		server, err := app.New(t.Context(), app.Options{Version: "1.2.3", Build: "abc", Database: database, Workspace: t.TempDir(), Stop: func() {}})
		if err != nil {
			t.Fatal(err)
		}

		defer func() { _ = server.Close() }()

		a := nytetest.NewRegistry(t, server.API)
		defer a.Close()
		return a.Engine().Call("server.version", nil).Decode[version]("")
	}

	first := filepath.Join(t.TempDir(), "nyte.db")
	before, again, other := ask(first), ask(first), ask(filepath.Join(t.TempDir(), "nyte.db"))

	host, err := os.Hostname()
	if err != nil {
		t.Fatal(err)
	}

	if before.Version != "1.2.3" || before.Build != "abc" || before.Name != host || !strings.HasPrefix(before.ID, "server_") {
		t.Errorf("server.version answered %+v, want the version, the build, a server ID and the machine's name %q", before, host)
	}

	if hash := app.Manifest().Hash(); before.Schema != hash || len(hash) != 12 {
		t.Errorf("server.version answered the schema %q, want the manifest's hash %q", before.Schema, hash)
	}

	if again.ID != before.ID || other.ID == before.ID {
		t.Errorf("the server's ID is %s, then %s on the same store and %s on another; want it kept with its store", before.ID, again.ID, other.ID)
	}
}

func TestOnlyTheServersOwnMachineStopsItOrChangesHowItIsReached(t *testing.T) {
	t.Parallel()

	var local []string

	for _, described := range app.Manifest().Methods {
		if described.Local {
			local = append(local, described.Name)
		}
	}

	want := []string{"server.pairing.close", "server.pairing.confirm", "server.pairing.open", "server.pairing.reject", "server.pairing.remove", "server.pairing.watch", "server.stop", "server.tailscale.disable", "server.tailscale.enable", "server.tailscale.logout"}
	if !slices.Equal(local, want) {
		t.Errorf("the methods only the server's machine may call are %v, want %v", local, want)
	}
}

func TestAStreamOpensAgainAfterADropOnlyWhenItStartsFromTheWholeState(t *testing.T) {
	t.Parallel()

	var reopened []string

	for _, described := range app.Manifest().Methods {
		if described.Events != nil && described.Repeatable {
			reopened = append(reopened, described.Name)
		}
	}

	want := []string{"accounts.login", "activity.watch", "canvas.watch", "catalog.watch", "chats.watch", "documents.open", "files.follow", "files.watch", "git.watch", "language.diagnostics", "mcp.login", "mcp.watch", "models.watch", "ports.watch", "push.foreground", "server.pairing.watch", "server.tailscale.watch", "settings.watch", "terminals.watch", "turns.watch", "work.watch", "workspaces.watch"}
	if !slices.Equal(reopened, want) {
		t.Errorf("the streams a client opens again after a dropped connection are %v, want %v", reopened, want)
	}
}

func TestTheChatsWritesSayWhetherTheyCanBeResent(t *testing.T) {
	t.Parallel()

	want := map[string][2]bool{
		"chats.create": {true, true},
		"chats.send":   {true, true},
		"chats.edit":   {true, true},
		"chats.update": {false, true},
		"chats.move":   {false, true},
		"runs.stop":    {true, false},
	}

	for _, described := range app.Manifest().Methods {
		said, ok := want[described.Name]
		if !ok {
			continue
		}

		if got := [2]bool{described.Repeatable, described.Ordered}; got != said {
			t.Errorf("%s says repeatable and ordered %v, want %v", described.Name, got, said)
		}
	}
}

func TestServerStartsWithEveryRegistryLoaded(t *testing.T) {
	t.Parallel()

	var services []string
	for _, s := range app.Manifest().Services {
		services = append(services, s.Name)
	}

	if want := []string{"browser", "canvas", "extension", "mcp", "models"}; !slices.Equal(services, want) {
		t.Fatalf("manifest services = %v, want %v", services, want)
	}

	running := nytetest.New(t)
	var gotClient canvas.ClientRenderParams
	drawer := running.Owner().Serve(func(_ context.Context, method string, raw jsontext.Value, _ func(any) error) (any, error) {
		if method != "canvas.render" {
			return nil, &api.Error{Code: api.CodeNotFound, Message: "unexpected callback " + method}
		}

		if unmarshalErr := json.Unmarshal(raw, &gotClient); unmarshalErr != nil {
			return nil, unmarshalErr
		}

		return canvas.ClientRenderResult{}, nil
	}, "canvas")
	drawer.Call("server.version", nil).AssertOK()
	chat := nytetest.NewID("chat")
	running.Owner().Call("chats.create", nytetest.Params{"id": chat}).AssertOK()
	rendered := running.Engine().Call("canvas.render", nytetest.Params{
		"chat":   chat,
		"run":    id.NewRun(),
		"call":   "call_1",
		"title":  "Smoke",
		"source": `export default function View() { return <div>ok</div>; }`,
	}).Decode[canvas.RenderResult]("")
	if rendered.Canvas == "" || len(rendered.Errors) != 0 {
		t.Fatalf("canvas.render answered %+v, want a canvas without errors", rendered)
	}

	if gotClient.Code == "" || gotClient.Runtime != 1 || gotClient.Canvas != rendered.Canvas {
		t.Fatalf("canvas client callback received code=%d runtime=%d canvas=%q, want a compiled runtime 1 module named %s", len(gotClient.Code), gotClient.Runtime, gotClient.Canvas, rendered.Canvas)
	}
}
