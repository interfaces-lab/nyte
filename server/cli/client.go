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
	"github.com/interfaces-lab/nyte/server/internal/agentenv"
)

const (
	answerWithin     = 30 * time.Second
	probeWithin      = 2 * time.Second
	reasonNotRunning = "server_not_running"
	reasonUnknown    = "unknown_outcome"
	reasonKept       = "server_kept_running"
	reasonLost       = "unsaved_text_lost"
)

var (
	errSilent       = errors.New("the server sent nothing in time")
	errNoSuchMethod = errors.New("the server has no such method")
)

type paths struct {
	home      string
	server    string
	owner     string
	engine    string
	bin       string
	database  string
	workspace string
	tailscale string
	log       string
}

func (e *env) paths() (paths, error) {
	home := cmp.Or(e.home, os.Getenv(agentenv.Home))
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
		bin:       filepath.Join(server, "bin"),
		database:  filepath.Join(server, "nyte.db"),
		workspace: filepath.Join(server, "workspace"),
		tailscale: filepath.Join(server, "tailscale"),
		log:       filepath.Join(server, "server.log"),
	}, nil
}

func notRunning(err error) bool {
	failed, ok := errors.AsType[*failure](err)
	return ok && failed.reason == reasonNotRunning
}

func unreachable(p paths, err error) *failure {
	if _, statErr := os.Stat(p.owner); errors.Is(statErr, fs.ErrNotExist) || errors.Is(err, syscall.ECONNREFUSED) {
		return &failure{
			reason:   reasonNotRunning,
			headline: "Can't reach the Nyte server: it isn't running",
			rows:     []row{{"Home", p.home}},
			next:     []step{{label: "Start it", argv: []string{"nyte", "server", "start"}}},
		}
	}
	return &failure{
		reason:   "server_unreachable",
		headline: "Can't reach the Nyte server: its socket is there, but connecting failed",
		rows:     []row{{"Home", p.home}, {"Reason", printable(err.Error())}},
		next:     []step{{label: "Check it", argv: []string{"nyte", "server", "status"}}},
	}
}

func fetchHelp(ctx context.Context, p paths, method string, found any) error {
	ctx, cancel := context.WithTimeout(ctx, probeWithin)
	defer cancel()

	address := "http://nyte/api/help"
	if method != "" {
		address += "?method=" + url.QueryEscape(method)
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, address, http.NoBody)
	if err != nil {
		return err
	}
	resp, err := connections.Client(p.owner).Do(req)
	if err != nil {
		return unreachable(p, err)
	}
	defer func() { _ = resp.Body.Close() }()

	if resp.StatusCode == http.StatusNotFound {
		return errNoSuchMethod
	}
	if err := json.UnmarshalRead(resp.Body, found); err != nil {
		return fmt.Errorf("read /api/help: %w", err)
	}
	return nil
}

func call(ctx context.Context, p paths, method string, params any, within time.Duration, onEvent func(jsontext.Value) error) (jsontext.Value, error) {
	ctx, cancel := context.WithCancelCause(ctx)
	defer cancel(nil)

	silent := time.AfterFunc(within, func() { cancel(errSilent) })
	defer silent.Stop()

	lost := func(broken *failure) error {
		cause := context.Cause(ctx)
		if errors.Is(cause, errSilent) {
			return &failure{
				reason:   reasonUnknown,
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
		return nil, refusal(method, refused)
	}
	if errors.Is(err, client.ErrClosed) || ctx.Err() != nil {
		return nil, lost(&failure{
			reason:   reasonUnknown,
			headline: "Lost the connection to the Nyte server before " + method + " answered",
			rows:     []row{{"Home", p.home}},
			next:     []step{{label: "Check it", argv: []string{"nyte", "server", "status"}}},
		})
	}
	return nil, err
}
