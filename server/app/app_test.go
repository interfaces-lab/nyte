package app_test

import (
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"github.com/interfaces-lab/nyte/server/app"
)

func TestManifestListsEveryMethodWithItsCallers(t *testing.T) {
	t.Parallel()

	server, err := app.New(t.Context(), app.Options{Version: "test", Build: "test", Database: filepath.Join(t.TempDir(), "nyte.db"), Stop: func() {}})
	if err != nil {
		t.Fatal(err)
	}

	t.Cleanup(func() { _ = server.Close() })

	type method struct {
		name    string
		callers string
		streams bool
	}

	want := []method{
		{"chats.compare", "owner", false},
		{"chats.create", "owner", false},
		{"chats.edit", "owner", false},
		{"chats.get", "owner", false},
		{"chats.history", "owner", false},
		{"chats.list", "owner", false},
		{"chats.move", "owner", false},
		{"chats.send", "owner", false},
		{"chats.tree", "owner", false},
		{"chats.watch", "owner", true},
		{"inbox.deliver", "owner", false},
		{"inbox.edit", "owner", false},
		{"inbox.list", "owner", false},
		{"inbox.remove", "owner", false},
		{"inbox.reorder", "owner", false},
		{"runs.append", "engine", false},
		{"runs.claim", "engine", true},
		{"runs.finish", "engine", false},
		{"runs.get", "owner", false},
		{"runs.result", "engine", false},
		{"runs.stop", "owner", false},
		{"runs.take", "engine", false},
		{"server.stop", "owner", false},
		{"server.version", "owner engine", false},
		{"tools.call", "engine", false},
		{"tools.list", "engine", false},
	}

	var got []method

	for _, described := range server.API.Manifest().Methods {
		got = append(got, method{described.Name, strings.Join(described.Callers, " "), described.Events != nil})
	}

	if !slices.Equal(got, want) {
		t.Errorf("the manifest lists\n%v\nwant\n%v", got, want)
	}
}
