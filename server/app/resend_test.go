package app_test

import (
	"context"
	"encoding/json/v2"
	"errors"
	"log/slog"
	"net/http"
	"os"
	"path/filepath"
	"testing"
	"time"
	"uuid"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/app"
	"github.com/interfaces-lab/nyte/server/client"
	"github.com/interfaces-lab/nyte/server/connections"
)

type params = map[string]any

type rig struct {
	socket string
	owner  *client.Client
	engine *client.Client

	server                           *app.App
	database, workspace, attachments string
}

func serve(t *testing.T) rig {
	t.Helper()

	sockets, err := os.MkdirTemp("/tmp", "nr-") //nolint:usetesting // t.TempDir is too long for a Unix socket path.
	if err != nil {
		t.Fatal(err)
	}

	t.Cleanup(func() { _ = os.RemoveAll(sockets) })

	database, workspace, attachments := filepath.Join(t.TempDir(), "nyte.db"), t.TempDir(), t.TempDir()

	server, err := app.New(t.Context(), app.Options{Version: "test", Build: "test", Database: database, Workspace: workspace, Attachments: attachments, Stop: func() {}})
	if err != nil {
		t.Fatal(err)
	}

	log := slog.New(slog.NewTextHandler(t.Output(), &slog.HandlerOptions{Level: slog.LevelWarn}))
	ownerSocket, engineSocket := filepath.Join(sockets, "o"), filepath.Join(sockets, "e")
	serving, stopServing := context.WithCancel(context.Background())
	served := make(chan error, 1)

	go func() {
		served <- connections.Serve(serving, server.API, log,
			connections.Socket{Path: ownerSocket, Admit: connections.Owner, Routes: server.Routes},
			connections.Socket{Path: engineSocket, Admit: connections.Engine})
	}()

	t.Cleanup(func() {
		stopServing()

		if stopErr := errors.Join(<-served, server.Close()); stopErr != nil {
			t.Errorf("the server stopped with %v", stopErr)
		}
	})

	dial := func(socket string) *client.Client {
		deadline := time.Now().Add(10 * time.Second)

		for {
			c, err := client.Dial(t.Context(), socket)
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

	return rig{socket: ownerSocket, owner: dial(ownerSocket), engine: dial(engineSocket), server: server, database: database, workspace: workspace, attachments: attachments}
}

func TestWhatTheTerminalCallsCanBeSentAgainAfterADrop(t *testing.T) {
	t.Parallel()

	socket := serve(t).socket

	request, err := http.NewRequestWithContext(t.Context(), http.MethodGet, "http://nyte/api/help", http.NoBody)
	if err != nil {
		t.Fatal(err)
	}

	response, err := connections.Client(socket).Do(request)
	if err != nil {
		t.Fatal(err)
	}

	defer func() { _ = response.Body.Close() }()

	var help struct {
		Properties map[string]struct {
			Repeatable bool `json:"repeatable"`
		} `json:"properties"`
	}

	if err := json.UnmarshalRead(response.Body, &help); err != nil {
		t.Fatal(err)
	}

	for _, method := range []string{
		"git.push", "accounts.login", "inbox.deliver", "inbox.remove",
		"models.list", "catalog.read", "files.list", "files.read", "documents.read",
		"git.status", "git.changes", "git.patches", "git.file", "git.refs", "git.log", "git.blame",
		"terminals.list", "terminals.read", "ports.list", "language.status", "language.tokens",
		"server.tailscale.status", "server.version",
	} {
		described, ok := help.Properties[method]
		if !ok {
			t.Errorf("/api/help doesn't describe %s", method)

			continue
		}

		if !described.Repeatable {
			t.Errorf("%s doesn't say it is repeatable, so a client that loses the connection while it runs reports that it may have run instead of sending it again", method)
		}
	}
}

func TestRemovingAWaitingMessageAgainAnswersAsTheFirstRemoval(t *testing.T) {
	t.Parallel()

	owner := serve(t).owner
	chat, waiting := "chat_"+uuid.NewV7().String(), "entry_"+uuid.NewV7().String()

	for _, step := range []struct {
		method string
		input  params
	}{
		{"chats.create", params{"id": chat}},
		{"chats.send", params{"chat": chat, "id": "entry_" + uuid.NewV7().String(), "text": "first"}},
		{"chats.send", params{"chat": chat, "id": waiting, "text": "later", "delivery": "queue"}},
		{"inbox.remove", params{"chat": chat, "item": waiting}},
	} {
		if err := owner.Call(t.Context(), step.method, step.input, nil); err != nil {
			t.Fatalf("%s: %v", step.method, err)
		}
	}

	if err := owner.Call(t.Context(), "inbox.remove", params{"chat": chat, "item": waiting}, nil); err != nil {
		t.Errorf("removing the same message again answered %v, want it to answer as the first removal did", err)
	}

	never := "entry_" + uuid.NewV7().String()
	if err := owner.Call(t.Context(), "inbox.remove", params{"chat": chat, "item": never}, nil); err == nil {
		t.Error("removing a message that never waited succeeded, want not_found")
	} else if refused, ok := errors.AsType[*api.Error](err); !ok || refused.Code != api.CodeNotFound {
		t.Errorf("removing a message that never waited answered %v, want not_found", err)
	}
}
