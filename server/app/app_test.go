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
	"github.com/interfaces-lab/nyte/server/client"
	"github.com/interfaces-lab/nyte/server/id"
)

func TestManifestListsEveryMethodWithItsCallers(t *testing.T) {
	t.Parallel()

	type method struct {
		name    string
		callers string
		streams bool
	}

	want := []method{
		{"accounts.answer", "owner", false},
		{"accounts.cancel", "owner", false},
		{"accounts.login", "owner", true},
		{"accounts.remove", "owner", false},
		{"accounts.rename", "owner", false},
		{"accounts.select", "owner", false},
		{"activity.act", "owner", false},
		{"activity.notify", "engine", true},
		{"activity.watch", "owner", true},
		{"blobs.read", "engine", false},
		{"blobs.write", "engine", false},
		{"browser.act", "engine", false},
		{"canvas.compile", "owner engine", false},
		{"canvas.render", "engine", false},
		{"catalog.read", "owner", false},
		{"catalog.watch", "owner", true},
		{"chats.archive", "owner", false},
		{"chats.compact", "owner", false},
		{"chats.create", "owner", false},
		{"chats.delete", "owner", false},
		{"chats.edit", "owner", false},
		{"chats.fork", "owner", false},
		{"chats.list", "owner", false},
		{"chats.mark_read", "owner", false},
		{"chats.move", "owner", false},
		{"chats.read", "owner", false},
		{"chats.send", "owner", false},
		{"chats.update", "owner", false},
		{"chats.watch", "owner", true},
		{"commands.list", "owner", false},
		{"commands.run", "owner", false},
		{"documents.change", "owner", false},
		{"documents.open", "owner", true},
		{"documents.read", "owner", false},
		{"documents.reload", "owner", false},
		{"documents.save", "owner", false},
		{"engine.hello", "engine", false},
		{"engine.publish", "engine", false},
		{"entries.list", "owner", false},
		{"entries.read", "owner", false},
		{"extensions.list", "owner engine", false},
		{"extensions.register", "engine", true},
		{"extensions.watch", "owner", true},
		{"files.follow", "owner", true},
		{"files.list", "owner", false},
		{"files.mkdir", "owner", false},
		{"files.move", "owner", false},
		{"files.read", "owner", false},
		{"files.remove", "owner", false},
		{"files.search", "owner", true},
		{"files.watch", "owner", true},
		{"files.write", "owner", false},
		{"git.blame", "owner", false},
		{"git.branch", "owner", false},
		{"git.changes", "owner", false},
		{"git.checkout", "owner", false},
		{"git.commit", "owner", false},
		{"git.diffs", "owner", false},
		{"git.discard", "owner", false},
		{"git.file", "owner", false},
		{"git.log", "owner", false},
		{"git.patches", "owner", false},
		{"git.push", "owner", false},
		{"git.refs", "owner", false},
		{"git.stage", "owner", false},
		{"git.status", "owner", false},
		{"git.unstage", "owner", false},
		{"git.watch", "owner", true},
		{"inbox.deliver", "owner", false},
		{"inbox.edit", "owner", false},
		{"inbox.hold", "owner", false},
		{"inbox.move", "owner", false},
		{"inbox.remove", "owner", false},
		{"language.diagnostics", "owner", true},
		{"language.request", "owner", false},
		{"language.status", "owner", false},
		{"language.tokens", "owner", false},
		{"mcp.add", "owner", false},
		{"mcp.list", "owner engine", false},
		{"mcp.remove", "owner", false},
		{"mcp.report", "engine", false},
		{"mcp.watch", "owner engine", true},
		{"models.list", "owner", false},
		{"models.refresh", "owner", false},
		{"models.set_default", "owner", false},
		{"models.set_listing", "owner", false},
		{"models.watch", "owner", true},
		{"ports.forward", "owner", false},
		{"ports.list", "owner", false},
		{"ports.watch", "owner", true},
		{"runs.append", "engine", false},
		{"runs.attachment", "engine", false},
		{"runs.claim", "engine", true},
		{"runs.compact", "engine", false},
		{"runs.continue", "engine", true},
		{"runs.finish", "engine", false},
		{"runs.hold", "engine", true},
		{"runs.progress", "engine", false},
		{"runs.read", "engine", false},
		{"runs.result", "engine", false},
		{"runs.stop", "owner", false},
		{"runs.take", "engine", false},
		{"secrets.list", "owner", false},
		{"secrets.put", "engine", false},
		{"secrets.remove", "owner", false},
		{"server.pairing.close", "owner", false},
		{"server.pairing.confirm", "owner", false},
		{"server.pairing.open", "owner", false},
		{"server.pairing.reject", "owner", false},
		{"server.pairing.remove", "owner", false},
		{"server.pairing.request", "stranger", true},
		{"server.pairing.watch", "owner", true},
		{"server.stop", "owner", false},
		{"server.tailscale.disable", "owner", false},
		{"server.tailscale.enable", "owner", false},
		{"server.tailscale.logout", "owner", false},
		{"server.tailscale.status", "owner", false},
		{"server.tailscale.watch", "owner", true},
		{"server.version", "owner engine", false},
		{"settings.list", "owner engine", false},
		{"settings.reset", "owner", false},
		{"settings.set", "owner", false},
		{"settings.watch", "owner", true},
		{"terminals.attach", "owner", true},
		{"terminals.list", "owner", false},
		{"terminals.read", "owner", false},
		{"terminals.remove", "owner", false},
		{"terminals.resize", "owner", false},
		{"terminals.screen", "owner", false},
		{"terminals.start", "owner", false},
		{"terminals.stop", "owner", false},
		{"terminals.watch", "owner", true},
		{"terminals.write", "owner", false},
		{"tools.call", "engine", false},
		{"tools.list", "owner engine", false},
		{"tools.run", "engine", false},
		{"turns.list", "owner", false},
		{"turns.watch", "owner", true},
		{"usage.list", "owner", false},
		{"work.list", "owner", false},
		{"work.watch", "owner", true},
		{"workspace.trust", "owner", false},
		{"workspaces.add", "owner", false},
		{"workspaces.list", "owner", false},
		{"workspaces.remove", "owner", false},
		{"workspaces.update", "owner", false},
		{"workspaces.watch", "owner", true},
	}

	var got []method

	for _, described := range app.Manifest().Methods {
		got = append(got, method{described.Name, strings.Join(described.Callers, " "), described.Events != nil})
	}

	if !slices.Equal(got, want) {
		t.Errorf("the manifest lists\n%v\nwant\n%v", got, want)
	}
}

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

		answer, refused := server.API.Call(context.Background(), api.Engine{}, "server.version", nil, func(jsontext.Value) error { return nil })
		if refused != nil {
			t.Fatal(refused)
		}

		var got version

		if err := json.Unmarshal(answer, &got); err != nil {
			t.Fatal(err)
		}

		return got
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

	want := []string{"accounts.login", "activity.watch", "catalog.watch", "chats.watch", "documents.open", "extensions.watch", "files.follow", "files.watch", "git.watch", "language.diagnostics", "mcp.watch", "models.watch", "ports.watch", "server.pairing.watch", "server.tailscale.watch", "settings.watch", "terminals.watch", "turns.watch", "work.watch", "workspaces.watch"}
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

	if want := []string{"browser", "canvas", "extension", "models"}; !slices.Equal(services, want) {
		t.Fatalf("manifest services = %v, want %v", services, want)
	}

	sockets, err := os.MkdirTemp("/tmp", "nyte-app-") //nolint:usetesting // t.TempDir is too long for a Unix socket path.
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = os.RemoveAll(sockets) })

	running := boot(t, filepath.Join(t.TempDir(), "nyte.db"), sockets)

	var compiled canvas.CompileResult
	if callErr := running.owner.Call(t.Context(), "canvas.compile", canvas.CompileParams{
		Source: `export default function View() { return <div>ok</div>; }`,
	}, &compiled); callErr != nil {
		t.Fatalf("canvas.compile: %v", callErr)
	}

	if len(compiled.Errors) != 0 || compiled.Code == "" || compiled.Runtime != 1 {
		t.Fatalf("canvas.compile answered %+v, want compiled runtime 1 module", compiled)
	}

	var gotClient canvas.ClientRenderParams
	drawer, err := client.DialServing(t.Context(), running.socket, func(_ context.Context, method string, raw jsontext.Value, _ func(any) error) (any, error) {
		if method != "canvas.render" {
			return nil, &api.Error{Code: api.CodeNotFound, Message: "unexpected callback " + method}
		}

		if unmarshalErr := json.Unmarshal(raw, &gotClient); unmarshalErr != nil {
			return nil, unmarshalErr
		}

		return canvas.RenderResult{Canvas: "cv_loaded"}, nil
	}, "canvas")
	if err != nil {
		t.Fatalf("dial serving canvas: %v", err)
	}
	t.Cleanup(func() { _ = drawer.Close() })

	if callErr := drawer.Call(t.Context(), "server.version", nil, nil); callErr != nil {
		t.Fatalf("sync serving connection: %v", callErr)
	}

	var rendered canvas.RenderResult
	if callErr := running.engine.Call(t.Context(), "canvas.render", canvas.RenderParams{
		Chat:   id.NewChat(),
		Run:    id.NewRun(),
		Call:   "call_1",
		Title:  "Smoke",
		Source: `export default function View() { return <div>ok</div>; }`,
	}, &rendered); callErr != nil {
		t.Fatalf("canvas.render: %v", callErr)
	}

	if rendered.Canvas != "cv_loaded" || len(rendered.Errors) != 0 {
		t.Fatalf("canvas.render answered %+v, want canvas cv_loaded without errors", rendered)
	}

	if gotClient.Code != compiled.Code || gotClient.Hash != compiled.Hash || gotClient.Runtime != 1 {
		t.Fatalf("canvas client callback received code=%d hash=%q runtime=%d, want compiled output", len(gotClient.Code), gotClient.Hash, gotClient.Runtime)
	}
}
