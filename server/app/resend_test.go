package app_test

import (
	"encoding/json/v2"
	"net/http"
	"testing"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/connections"
	"github.com/interfaces-lab/nyte/server/internal/nytetest"
)

type params = nytetest.Params

func TestWhatTheTerminalCallsCanBeSentAgainAfterADrop(t *testing.T) {
	t.Parallel()

	socket := nytetest.New(t).Owner().Socket()

	request, err := http.NewRequestWithContext(t.Context(), http.MethodGet, "http://nyte/api/help", http.NoBody)
	if err != nil {
		t.Fatal(err)
	}

	client := connections.Client(socket)
	defer client.CloseIdleConnections()
	response, err := client.Do(request)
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
		"models.watch", "catalog.watch", "files.watch", "files.read", "documents.read",
		"git.status", "git.changes", "git.patches", "git.file", "git.refs", "git.log", "git.blame",
		"terminals.watch", "terminals.read", "ports.watch", "language.status", "language.tokens",
		"server.tailscale.watch", "server.version",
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

	owner := nytetest.New(t).Owner()
	chat, waiting := nytetest.NewID("chat"), nytetest.NewID("entry")

	for _, step := range []struct {
		method string
		input  params
	}{
		{"chats.create", params{"id": chat}},
		{"chats.send", params{"chat": chat, "id": nytetest.NewID("entry"), "text": "first"}},
		{"chats.send", params{"chat": chat, "id": waiting, "text": "later", "delivery": "queue"}},
		{"inbox.remove", params{"chat": chat, "item": waiting}},
	} {
		owner.Call(step.method, step.input).AssertOK()
	}
	owner.Call("inbox.remove", params{"chat": chat, "item": waiting}).AssertOK()
	owner.Call("inbox.remove", params{"chat": chat, "item": nytetest.NewID("entry")}).AssertCode(api.CodeNotFound)
}
