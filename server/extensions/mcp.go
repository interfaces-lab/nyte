package extensions

import (
	"cmp"
	"context"
	"errors"
	"slices"
	"strings"

	"github.com/google/jsonschema-go/jsonschema"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/models"
	"github.com/interfaces-lab/nyte/server/store"
)

type MCPState string

const (
	mcpKept   = "mcp"
	MCPPrefix = "mcp__"

	MCPStarting    MCPState = "starting"
	MCPConnected   MCPState = "connected"
	MCPNeedsSignIn MCPState = "needs_sign_in"
	MCPFailed      MCPState = "failed"
	MCPOff         MCPState = "off"

	MCPDirect   MCPExposure = "direct"
	MCPCodemode MCPExposure = "codemode"
)

func (MCPState) JSONSchema() *jsonschema.Schema {
	return &jsonschema.Schema{Type: "string", Enum: []any{MCPStarting, MCPConnected, MCPNeedsSignIn, MCPFailed, MCPOff}}
}

// MCPExposure says how a model reaches an MCP server's tools.
type MCPExposure string

func (MCPExposure) JSONSchema() *jsonschema.Schema {
	return &jsonschema.Schema{Type: "string", Enum: []any{MCPDirect, MCPCodemode}}
}

type MCPServer struct {
	api.Object
	Name     string            `json:"name" jsonschema:"lowercase letters, digits and underscores, starting with a letter, at most 35 bytes"`
	Command  string            `json:"command,omitzero" jsonschema:"the program that serves MCP over its stdin and stdout; give it or url"`
	Args     []string          `json:"args,omitzero"`
	Env      map[string]string `json:"env,omitzero" jsonschema:"variables added to the program's environment"`
	Dir      string            `json:"cwd,omitzero" jsonschema:"the absolute folder the program runs in"`
	URL      string            `json:"url,omitzero" jsonschema:"an http or https address serving MCP over streamable HTTP; give it or command"`
	Headers  map[string]string `json:"headers,omitzero" jsonschema:"headers sent with every request to url"`
	Disabled bool              `json:"disabled,omitzero" jsonschema:"kept, but not started"`
	Exposure MCPExposure       `json:"exposure,omitzero" jsonschema:"how the model reaches its tools: direct, offered to the model as tools of their own, or codemode, called only from codemode scripts, which find them with searchTools(); codemode when left out"`
}

type MCPView struct {
	MCPServer
	State MCPState `json:"state" jsonschema:"starting; connected; needs_sign_in, when the server asks for an OAuth sign-in, done with mcp.login; failed; or off, when it is disabled"`
	Error string   `json:"error,omitzero" jsonschema:"why it failed"`
	Tools []string `json:"tools" jsonschema:"the names of the tools it offers, as tools.list has them"`
}

type mcpResult struct {
	api.Object
	Servers []MCPView `json:"servers"`
}

type mcpNameParams struct {
	api.Object
	Name string `json:"name"`
}

type mcpReportParams struct {
	api.Object
	Name  string   `json:"name"`
	State MCPState `json:"state"`
	Error string   `json:"error,omitzero"`
}

func (e *Extensions) mcpViews(ctx context.Context) (mcpResult, <-chan struct{}, error) {
	e.mu.Lock()
	changed := e.changed
	e.mu.Unlock()

	kept, err := store.Setting[[]MCPServer](ctx, e.store, mcpKept)
	if err != nil {
		return mcpResult{}, nil, err
	}

	e.mu.Lock()
	defer e.mu.Unlock()
	views := make([]MCPView, len(kept))
	for i, s := range kept {
		view := MCPView{MCPServer: s, State: MCPStarting}
		view.Exposure = cmp.Or(s.Exposure, MCPCodemode)
		if s.Disabled {
			view.State = MCPOff
		} else if r := e.byName[MCPPrefix+s.Name]; r != nil {
			view.State = MCPConnected
			for _, tool := range r.tools {
				view.Tools = append(view.Tools, tool.Name)
			}
		} else if report, ok := e.reports[s.Name]; ok {
			view.State, view.Error = report.State, report.Error
		}
		views[i] = view
	}
	return mcpResult{Servers: views}, changed, nil
}

func (e *Extensions) mcpList(ctx context.Context, _ api.Caller, _ api.None) (mcpResult, error) {
	res, _, err := e.mcpViews(ctx)
	return res, err
}

func (e *Extensions) mcpWatch(ctx context.Context, _ api.Caller, _ api.None, emit func(mcpResult) error) (api.None, error) {
	for {
		servers, changed, err := e.mcpViews(ctx)
		if err != nil {
			return api.None{}, err
		}
		if err := emit(servers); err != nil {
			return api.None{}, err
		}
		select {
		case <-ctx.Done():
			return api.None{}, ctx.Err()
		case <-changed:
		}
	}
}

func (e *Extensions) mcpAdd(ctx context.Context, _ api.Owner, s MCPServer) (api.None, error) {
	switch {
	case !validName(s.Name, nameLimit-len(MCPPrefix), ""):
		return api.None{}, apiErrorf(api.CodeBadRequest, "mcp.add: name is %q; give lowercase letters, digits and underscores, starting with a letter, at most %d bytes", s.Name, nameLimit-len(MCPPrefix))
	case (s.Command == "") == (s.URL == ""):
		return api.None{}, apiErrorf(api.CodeBadRequest, "mcp.add: give command or url, not both")
	}
	return api.None{}, e.keepMCP(ctx, s.Name, func(kept []MCPServer) []MCPServer {
		if at := slices.IndexFunc(kept, func(old MCPServer) bool { return old.Name == s.Name }); at >= 0 {
			kept[at] = s
			return kept
		}
		return append(kept, s)
	})
}

func (e *Extensions) mcpRemove(ctx context.Context, _ api.Owner, p mcpNameParams) (api.None, error) {
	return api.None{}, e.keepMCP(ctx, p.Name, func(kept []MCPServer) []MCPServer {
		return slices.DeleteFunc(kept, func(old MCPServer) bool { return old.Name == p.Name })
	})
}

func (e *Extensions) keepMCP(ctx context.Context, name string, change func([]MCPServer) []MCPServer) error {
	if err := e.store.Write(ctx, func(tx *store.Tx) error {
		kept, err := store.Setting[[]MCPServer](ctx, tx, mcpKept)
		if err != nil {
			return err
		}
		return store.PutSetting(ctx, tx, mcpKept, change(kept))
	}); err != nil {
		return err
	}
	e.mu.Lock()
	delete(e.reports, name)
	e.wake()
	e.mu.Unlock()
	return nil
}

func (e *Extensions) mcpReport(_ context.Context, _ api.Engine, p mcpReportParams) (api.None, error) {
	e.mu.Lock()
	defer e.mu.Unlock()
	if e.reports[p.Name] != p {
		e.reports[p.Name] = p
		e.wake()
	}
	return api.None{}, nil
}

type mcpLoginParams struct {
	api.Object
	ID      string `json:"id"`
	Name    string `json:"name"`
	Browser string `json:"browser,omitzero" jsonschema:"host when the browser is on the server's machine, elsewhere otherwise"`
}

type mcpAnswerParams struct {
	api.Object
	ID    string `json:"id"`
	Value string `json:"value"`
}

type mcpCancelParams struct {
	api.Object
	ID string `json:"id"`
}

type mcpEngine struct {
	service   *api.Service
	login     api.Callback[mcpLoginParams, models.Step, api.None]
	answer    api.Callback[mcpAnswerParams, api.None, api.None]
	reconnect api.Callback[mcpNameParams, api.None, api.None]
}

func newMCPEngine() mcpEngine {
	service := api.NewService[api.Engine]("mcp", "What the engine does when the owner signs in to an MCP server or reconnects one. The owner's call of the same name brings each one to the latest engine connection that serves mcp; with none, those calls fail.")
	return mcpEngine{
		service:   service,
		login:     api.StreamCallback[mcpLoginParams, models.Step, api.None](service, "mcp.login", "Sign in to the MCP server with this name over OAuth, under the ID the owner made. Send each step as an event: open, the sign-in page's URL; paste, when the owner may send back the address the browser ended on with mcp.answer; waiting, nothing to do yet. Keep what the sign-in yields where only the engine reads it, reconnect the server, then answer; or fail with why not. The server cancels the call when the owner cancels the sign-in, or when nobody has followed it for ten minutes."),
		answer:    api.DefineCallback[mcpAnswerParams, api.None](service, "mcp.answer", "Take the owner's answer to the paste step of the MCP sign-in with this ID. Refuse it when that sign-in isn't waiting for one."),
		reconnect: api.DefineCallback[mcpNameParams, api.None](service, "mcp.reconnect", "Stop the MCP server with this name and start it again."),
	}
}

func (e *Extensions) keptMCP(ctx context.Context, name string) (MCPServer, error) {
	kept, err := store.Setting[[]MCPServer](ctx, e.store, mcpKept)
	if err != nil {
		return MCPServer{}, err
	}
	at := slices.IndexFunc(kept, func(s MCPServer) bool { return s.Name == name })
	if at < 0 {
		return MCPServer{}, apiErrorf(api.CodeNotFound, "no MCP server is named %q; mcp.list names the ones there are", name)
	}
	return kept[at], nil
}

func (e *Extensions) mcpLogin(ctx context.Context, _ api.Owner, p mcpLoginParams, emit func(models.Step) error) (api.None, error) {
	s, err := e.keptMCP(ctx, p.Name)
	if err != nil {
		return api.None{}, err
	}
	if s.URL == "" {
		return api.None{}, apiErrorf(api.CodeBadRequest, "mcp.login: %s runs a command, so it has nothing to sign in to", s.Name)
	}
	for header := range s.Headers {
		if strings.EqualFold(header, "authorization") {
			return api.None{}, apiErrorf(api.CodeBadRequest, "mcp.login: %s sends its own Authorization header", s.Name)
		}
	}
	return api.None{}, e.signIns.Follow(ctx, p.ID, func(ctx context.Context, step func(models.Step)) error {
		_, err := e.mcpEngine.login.Call(ctx, p, func(shown models.Step) error {
			step(shown)
			return nil
		})
		return engineRefused(err)
	}, emit)
}

func (e *Extensions) mcpAnswer(ctx context.Context, _ api.Owner, p mcpAnswerParams) (api.None, error) {
	if err := e.signIns.Going(p.ID); err != nil {
		return api.None{}, err
	}
	_, err := e.mcpEngine.answer.Call(ctx, p, nil)
	return api.None{}, engineRefused(err)
}

func (e *Extensions) mcpCancel(_ context.Context, _ api.Owner, p mcpCancelParams) (api.None, error) {
	return api.None{}, e.signIns.Cancel(p.ID)
}

func (e *Extensions) mcpReconnect(ctx context.Context, _ api.Owner, p mcpNameParams) (api.None, error) {
	s, err := e.keptMCP(ctx, p.Name)
	if err != nil {
		return api.None{}, err
	}
	if s.Disabled {
		return api.None{}, apiErrorf(api.CodeConflict, "mcp.reconnect: %s is disabled; enable it with mcp.add", s.Name)
	}
	_, err = e.mcpEngine.reconnect.Call(ctx, p, nil)
	return api.None{}, engineRefused(err)
}

func engineRefused(err error) error {
	switch refused, ok := errors.AsType[*api.Error](err); {
	case err == nil:
		return nil
	case errors.Is(err, api.ErrNotServed):
		return &api.Error{Code: api.CodeConflict, Message: "no engine is connected to do this; it is started with the server"}
	case errors.Is(err, api.ErrAnswererGone):
		return &api.Error{Code: api.CodeConflict, Message: "The engine went away before it answered."}
	case ok:
		return &api.Error{Code: api.CodeConflict, Message: refused.Message}
	default:
		return err
	}
}
