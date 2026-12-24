package app_test

import (
	"context"
	"encoding/json/jsontext"
	"encoding/json/v2"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/app"
	"github.com/interfaces-lab/nyte/server/internal/id"
	"github.com/interfaces-lab/nyte/server/internal/nytetest"
	"github.com/interfaces-lab/nyte/server/modules/canvas"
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

		server, err := app.New(t.Context(), app.Options{Version: "1.2.3", Build: "abc", Database: database, Workspace: t.TempDir(), Attachments: t.TempDir(), Trees: t.TempDir(), Name: "Studio (dev)", Stop: func() {}})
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

	if before.Version != "1.2.3" || before.Build != "abc" || before.Name != "Studio (dev)" || !strings.HasPrefix(before.ID, "server_") {
		t.Errorf("server.version answered %+v, want the version, the build, a server ID and the name the server starts with", before)
	}

	if hash := app.Manifest().Hash(); before.Schema != hash || len(hash) != 12 {
		t.Errorf("server.version answered the schema %q, want the manifest's hash %q", before.Schema, hash)
	}

	if again.ID != before.ID || other.ID == before.ID {
		t.Errorf("the server's ID is %s, then %s on the same store and %s on another; want it kept with its store", before.ID, again.ID, other.ID)
	}
}

func TestAServerWithoutFoldersToKeepOutputAndTreesInRefusesToStart(t *testing.T) {
	t.Parallel()

	server, err := app.New(t.Context(), app.Options{Version: "1.2.3", Database: filepath.Join(t.TempDir(), "nyte.db"), Workspace: t.TempDir()})
	if server != nil || err == nil || err.Error() != "chats.Options is missing Trees, Outputs" {
		t.Errorf("app.New answered %v, want it to refuse and name what is missing", err)
	}
}

func TestAServerIsCalledWhatItsOwnerNamesItOnEveryDevice(t *testing.T) {
	t.Parallel()

	running := nytetest.New(t)
	following := running.Device("nodekey:phone", "iPhone").Watch("server.watch", nil)
	following.Next().Equals("name", "Test Mac").Equals("id", running.Owner().Call("server.version", nil).String("id"))

	running.Owner().Call("server.rename", params{"name": "  Studio "}).AssertOK().JSON().Equals("name", "Studio")
	following.Next().Equals("name", "Studio")

	running.Device("nodekey:tablet", "iPad").Call("server.rename", params{"name": "Den"}).AssertOK()
	following.Next().Equals("name", "Den")
	following.Cancel()

	running.Owner().Call("server.rename", params{"name": strings.Repeat("n", 65)}).AssertCode(api.CodeBadRequest)

	running.Restart()
	running.Owner().Call("server.version", nil).AssertOK().JSON().Equals("name", "Den").Missing("address")

	running.Owner().Call("server.rename", params{"name": ""}).AssertOK().JSON().Equals("name", "Test Mac")
}

func TestRenamingTheServerNamesItsTailnetDevice(t *testing.T) {
	t.Parallel()

	running := nytetest.New(t)
	hostname := func() string {
		watch := running.Owner().Watch("server.tailscale.watch", nil)
		defer watch.Cancel()
		return watch.Next().String("hostname")
	}

	running.Owner().Call("server.rename", params{"name": "Studio"}).AssertOK()
	if got := hostname(); got != "studio-nyte" {
		t.Errorf("named Studio, the server asks the tailnet for %q, want studio-nyte", got)
	}

	running.Device("nodekey:tablet", "iPad").Call("server.rename", params{"name": "Nyte Den"}).AssertOK()
	if got := hostname(); got != "nyte-den" {
		t.Errorf("named Nyte Den from a paired device, the server asks the tailnet for %q, want nyte-den", got)
	}

	running.Restart()
	if got := hostname(); got != "nyte-den" {
		t.Errorf("after a restart the server asks the tailnet for %q, want nyte-den kept", got)
	}

	running.Owner().Call("server.rename", params{"name": ""}).AssertOK()
	if got := hostname(); got != "nyte" {
		t.Errorf("with its name put back, the server asks the tailnet for %q, want nyte, the hostname it started with", got)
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

	want := []string{"accounts.login", "activity.watch", "canvas.watch", "catalog.watch", "chats.watch", "debug.sessions", "debug.watch", "desks.watch", "documents.open", "files.follow", "files.watch", "git.watch", "language.diagnostics", "mcp.login", "mcp.watch", "models.watch", "ports.watch", "review.watch", "server.pairing.watch", "server.tailscale.watch", "server.watch", "settings.watch", "terminals.watch", "turns.watch", "work.watch", "workspaces.watch"}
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
		flags, ok := want[described.Name]
		if !ok {
			continue
		}

		if got := [2]bool{described.Repeatable, described.Ordered}; got != flags {
			t.Errorf("%s says repeatable and ordered %v, want %v", described.Name, got, flags)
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

		if err := json.Unmarshal(raw, &gotClient); err != nil {
			return nil, err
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

func TestVersionNamesTheServersHome(t *testing.T) {
	t.Parallel()

	running := nytetest.New(t)

	running.Owner().Call("server.version", nil).AssertOK().JSON().Equals("home", running.UserHome())
}
