package cli

import (
	"cmp"
	"context"
	"encoding/json/jsontext"
	"encoding/json/v2"
	"errors"
	"fmt"
	"io/fs"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"syscall"
	"time"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/client"
	"github.com/interfaces-lab/nyte/server/connections"
)

const (
	answerWithin = 30 * time.Second
	probeWithin  = 2 * time.Second

	reasonNotRunning = "server_not_running"
)

var errSilent = errors.New("the server sent nothing in time")

// paths are where a home keeps its server's files.
type paths struct {
	home      string
	server    string
	owner     string
	engine    string
	database  string
	workspace string
	tailscale string
	log       string
}

func (e *env) paths() (paths, error) {
	home := cmp.Or(e.home, os.Getenv("NYTE_HOME"))

	if home == "" {
		user, err := os.UserHomeDir()
		if err != nil {
			return paths{}, err
		}

		home = filepath.Join(user, ".nyte")
	}

	server := filepath.Join(home, "server")

	return paths{
		home:      home,
		server:    server,
		owner:     filepath.Join(server, api.OwnerSocket),
		engine:    filepath.Join(server, api.EngineSocket),
		database:  filepath.Join(server, "nyte.db"),
		workspace: filepath.Join(server, "workspace"),
		tailscale: filepath.Join(server, "tailscale"),
		log:       filepath.Join(server, "server.log"),
	}, nil
}

func serverNotRunning(p paths) *failure {
	return &failure{
		reason:   reasonNotRunning,
		exit:     exitUsage,
		headline: "Can't reach the Nyte server: it isn't running",
		rows:     []row{{"Home", p.home}},
		next:     []step{{label: "Start it", argv: []string{"nyte", "server", "start"}}},
	}
}

func notRunning(err error) bool {
	failed, ok := errors.AsType[*failure](err)

	return ok && failed.reason == reasonNotRunning
}

// unreachable explains a connection that couldn't be opened. Only a socket
// that is missing, or that nothing listens on, means the server isn't
// running. Any other failure is a server in trouble, and a command that took
// it for a stopped one would report a stop that never happened.
func unreachable(p paths, err error) *failure {
	_, statErr := os.Stat(p.owner)

	if errors.Is(statErr, fs.ErrNotExist) || errors.Is(err, syscall.ECONNREFUSED) {
		return serverNotRunning(p)
	}

	return &failure{
		reason:   "server_unreachable",
		exit:     exitFailed,
		headline: "Can't reach the Nyte server: its socket is there, but connecting failed",
		rows:     []row{{"Home", p.home}, {"Reason", printable(err.Error())}},
		next:     []step{{label: "Check it", argv: []string{"nyte", "server", "status"}}},
	}
}

var errNoSuchMethod = errors.New("the server has no such method")

// fetchHelp reads the running server's manifest into found, or one method of
// it, with the types its schemas name, when method isn't empty. What the
// server sent is kept as it is, because decoding a schema loses the order of
// its properties.
func fetchHelp(ctx context.Context, p paths, method string, found any) error {
	ctx, cancel := context.WithTimeout(ctx, probeWithin)
	defer cancel()

	address := "http://nyte/api/help"

	if method != "" {
		address += "?method=" + url.QueryEscape(method)
	}

	request, err := http.NewRequestWithContext(ctx, http.MethodGet, address, http.NoBody)
	if err != nil {
		return err
	}

	response, err := connections.Client(p.owner).Do(request)
	if err != nil {
		return unreachable(p, err)
	}

	defer func() { _ = response.Body.Close() }()

	if response.StatusCode == http.StatusNotFound {
		return errNoSuchMethod
	}

	if err := json.UnmarshalRead(response.Body, found); err != nil {
		return fmt.Errorf("read the server's /api/help: %w", err)
	}

	return nil
}

// call sends one request and returns its result, passing events to onEvent on
// the way. A refusal comes back as the server's *api.Error. It gives up if the
// server sends nothing for within; once a first frame has arrived a stream may
// run for as long as it likes.
func call(ctx context.Context, p paths, method string, params jsontext.Value, within time.Duration, onEvent func(jsontext.Value) error) (jsontext.Value, error) {
	ctx, cancel := context.WithCancelCause(ctx)
	defer cancel(nil)

	silent := time.AfterFunc(within, func() { cancel(errSilent) })
	defer silent.Stop()

	lost := func(broken *failure) error {
		cause := context.Cause(ctx)

		if errors.Is(cause, errSilent) {
			return &failure{
				reason:   "unknown_outcome",
				exit:     exitFailed,
				headline: fmt.Sprintf("The Nyte server didn't answer %s within %d s", method, int(within.Seconds())),
				rows:     []row{{"Home", p.home}},
				next:     []step{{label: "Check it", argv: []string{"nyte", "server", "status"}}},
			}
		}

		if cause != nil {
			return cause
		}

		return broken
	}

	conn, err := client.Dial(ctx, p.owner)
	if err != nil {
		return nil, lost(unreachable(p, err))
	}

	defer func() { _ = conn.Close() }()

	var wrap func(jsontext.Value) error
	if onEvent != nil {
		wrap = func(event jsontext.Value) error {
			silent.Stop()

			return onEvent(event)
		}
	}

	var result jsontext.Value

	err = conn.Stream(ctx, method, params, wrap, &result)
	if err == nil {
		return result, nil
	}

	if refused, ok := errors.AsType[*api.Error](err); ok {
		return nil, refused
	}

	if errors.Is(err, client.ErrClosed) || ctx.Err() != nil {
		return nil, lost(&failure{
			reason:   "unknown_outcome",
			exit:     exitFailed,
			headline: "Lost the connection to the Nyte server before " + method + " answered",
			rows:     []row{{"Home", p.home}},
			next:     []step{{label: "Check it", argv: []string{"nyte", "server", "status"}}},
		})
	}

	return nil, err
}
