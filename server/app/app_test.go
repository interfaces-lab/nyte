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
		{"blobs.read", "engine", false},
		{"blobs.write", "engine", false},
		{"catalog.read", "owner", false},
		{"catalog.watch", "owner", true},
		{"chats.create", "owner", false},
		{"chats.edit", "owner", false},
		{"chats.list", "owner", false},
		{"chats.move", "owner", false},
		{"chats.read", "owner", false},
		{"chats.send", "owner", false},
		{"chats.update", "owner", false},
		{"chats.watch", "owner", true},
		{"documents.change", "owner", false},
		{"documents.open", "owner", true},
		{"documents.read", "owner", false},
		{"documents.reload", "owner", false},
		{"documents.save", "owner", false},
		{"engine.hello", "engine", false},
		{"engine.publish", "engine", false},
		{"engine.reply", "engine", false},
		{"engine.serve", "engine", true},
		{"engine.step", "engine", false},
		{"entries.list", "owner", false},
		{"entries.read", "owner", false},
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
		{"git.discard", "owner", false},
		{"git.file", "owner", false},
		{"git.log", "owner", false},
		{"git.patches", "owner", false},
		{"git.push", "owner", false},
		{"git.refs", "owner", false},
		{"git.restore", "owner", false},
		{"git.stage", "owner", false},
		{"git.status", "owner", false},
		{"git.unstage", "owner", false},
		{"git.watch", "owner", true},
		{"inbox.deliver", "owner", false},
		{"inbox.remove", "owner", false},
		{"language.diagnostics", "owner", true},
		{"language.request", "owner", false},
		{"language.status", "owner", false},
		{"models.list", "owner", false},
		{"models.refresh", "owner", false},
		{"models.set_default", "owner", false},
		{"models.set_listing", "owner", false},
		{"models.watch", "owner", true},
		{"ports.forward", "owner", false},
		{"ports.list", "owner", false},
		{"ports.watch", "owner", true},
		{"questions.answer", "owner", false},
		{"runs.append", "engine", false},
		{"runs.ask", "engine", false},
		{"runs.attachment", "engine", false},
		{"runs.claim", "engine", true},
		{"runs.compact", "engine", false},
		{"runs.finish", "engine", false},
		{"runs.progress", "engine", false},
		{"runs.result", "engine", false},
		{"runs.stop", "owner", false},
		{"runs.take", "engine", false},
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
		{"terminals.attach", "owner", true},
		{"terminals.list", "owner", false},
		{"terminals.read", "owner", false},
		{"terminals.remove", "owner", false},
		{"terminals.resize", "owner", false},
		{"terminals.start", "owner", false},
		{"terminals.stop", "owner", false},
		{"terminals.watch", "owner", true},
		{"terminals.write", "owner", false},
		{"tools.call", "engine", false},
		{"tools.list", "engine", false},
		{"turns.list", "owner", false},
		{"turns.watch", "owner", true},
		{"work.list", "owner", false},
		{"work.watch", "owner", true},
		{"workspace.trust", "owner", false},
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

	want := []string{"catalog.watch", "chats.watch", "documents.open", "files.follow", "files.watch", "git.watch", "language.diagnostics", "models.watch", "ports.watch", "server.pairing.watch", "server.tailscale.watch", "terminals.watch", "turns.watch", "work.watch"}
	if !slices.Equal(reopened, want) {
		t.Errorf("the streams a client opens again after a dropped connection are %v, want %v", reopened, want)
	}
}

// TestTheChatsWritesSayWhetherTheyCanBeResent pins which chat writes a
// client may send again after a dropped connection. move and update set
// state, so a late copy would set it again over newer work: they wait their
// turn but aren't repeatable.
func TestTheChatsWritesSayWhetherTheyCanBeResent(t *testing.T) {
	t.Parallel()

	want := map[string][2]bool{
		"chats.create":     {true, true},
		"chats.send":       {true, true},
		"chats.edit":       {true, true},
		"chats.update":     {false, true},
		"chats.move":       {false, true},
		"runs.stop":        {true, false},
		"questions.answer": {false, false},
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
