package cli

import (
	"cmp"
	"context"
	"encoding/json/jsontext"
	"encoding/json/v2"
	"errors"
	"fmt"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"time"

	"github.com/coder/websocket"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/connections"
)

const answerWithin = 30 * time.Second

var errSilent = errors.New("the server sent nothing in time")

type manifest struct {
	Methods []described `json:"methods"`
}

type described struct {
	Name        string         `json:"name"`
	Description string         `json:"description"`
	Callers     []string       `json:"callers"`
	Params      jsontext.Value `json:"params"`
	Events      jsontext.Value `json:"events,omitzero"`
	Result      jsontext.Value `json:"result"`
}

func connectionLost(dir, method string) *failure {
	return &failure{
		reason:   "unknown_outcome",
		exit:     exitFailed,
		headline: "Lost the connection to the Nyte server before " + method + " answered",
		rows:     []row{{"Home", filepath.Dir(dir)}},
		next:     []step{{label: "Check it", argv: []string{"nyte", "server", "status"}}},
	}
}

func serverDir(home string) (string, error) {
	home = cmp.Or(home, os.Getenv("NYTE_HOME"))

	if home != "" {
		return filepath.Join(home, "server"), nil
	}

	user, err := os.UserHomeDir()
	if err != nil {
		return "", err
	}

	return filepath.Join(user, ".nyte", "server"), nil
}

func ownerSocket(dir string) string {
	return filepath.Join(dir, api.OwnerSocket)
}

func engineSocket(dir string) string {
	return filepath.Join(dir, api.EngineSocket)
}

func httpClient(dir string) *http.Client {
	return &http.Client{Transport: &http.Transport{DialContext: func(ctx context.Context, _, _ string) (net.Conn, error) {
		return (&net.Dialer{}).DialContext(ctx, "unix", ownerSocket(dir))
	}}}
}

func fetchManifest(ctx context.Context, dir string) (manifest, error) {
	ctx, cancel := context.WithTimeout(ctx, 2*time.Second)
	defer cancel()

	request, err := http.NewRequestWithContext(ctx, http.MethodGet, "http://nyte/api/help", http.NoBody)
	if err != nil {
		return manifest{}, err
	}

	response, err := httpClient(dir).Do(request)
	if err != nil {
		return manifest{}, serverNotRunning(dir)
	}

	defer func() { _ = response.Body.Close() }()

	var found manifest

	if err := json.UnmarshalRead(response.Body, &found); err != nil {
		return manifest{}, fmt.Errorf("read the server's /api/help: %w", err)
	}

	return found, nil
}

// call sends one request and returns its response, passing events to onEvent
// on the way. It gives up if the server sends nothing for answerWithin; once a
// first frame has arrived a stream may run for as long as it likes.
func call(ctx context.Context, dir, method string, params jsontext.Value, onEvent func(jsontext.Value) error) (jsontext.Value, *api.Error, error) {
	ctx, cancel := context.WithCancelCause(ctx)
	defer cancel(nil)

	silent := time.AfterFunc(answerWithin, func() { cancel(errSilent) })
	defer silent.Stop()

	conn, _, err := websocket.Dial(ctx, "ws://nyte/api/control", &websocket.DialOptions{HTTPClient: httpClient(dir)})
	if err != nil {
		return nil, nil, serverNotRunning(dir)
	}

	defer func() { _ = conn.CloseNow() }()

	// The library stops reading at 32 KB unless told otherwise, and a chat's
	// history is larger than that. The server is this machine's own.
	conn.SetReadLimit(-1)

	frame, err := json.Marshal(connections.Request{Type: "request", ID: "1", Method: method, Params: params})
	if err != nil {
		return nil, nil, err
	}

	if writeErr := conn.Write(ctx, websocket.MessageText, frame); writeErr != nil {
		return nil, nil, cmp.Or(context.Cause(ctx), error(connectionLost(dir, method)))
	}

	for {
		_, data, err := conn.Read(ctx)
		if err != nil {
			return nil, nil, cmp.Or(context.Cause(ctx), error(connectionLost(dir, method)))
		}

		silent.Stop()

		var reply connections.Frame

		if err := json.Unmarshal(data, &reply); err != nil {
			return nil, nil, fmt.Errorf("read the server's reply to %s: %w", method, err)
		}

		if reply.Type != "event" {
			return reply.Result, reply.Error, nil
		}

		if err := onEvent(reply.Event); err != nil {
			return nil, nil, err
		}
	}
}
