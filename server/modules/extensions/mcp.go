package extensions

import (
	"cmp"
	"context"
	"maps"
	"slices"
	"strings"

	"github.com/google/jsonschema-go/jsonschema"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/modules/models"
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

type MCPExposure string

func (MCPExposure) JSONSchema() *jsonschema.Schema {
	return &jsonschema.Schema{Type: "string", Enum: []any{MCPDirect, MCPCodemode}}
}

type MCPServer struct {
	api.Object
	Name     MCPName           `json:"name"`
	Command  string            `json:"command,omitzero" jsonschema:"the program that serves MCP over its stdin and stdout; give it or url"`
	Args     []string          `json:"args,omitzero"`
	Env      map[string]string `json:"env,omitzero" jsonschema:"variables added to the program's environment"`
	Dir      string            `json:"cwd,omitzero" jsonschema:"the absolute folder the program runs in"`
	URL      string            `json:"url,omitzero" jsonschema:"an http or https address serving MCP over streamable HTTP; give it or command"`
	Headers  map[string]string `json:"headers,omitzero" jsonschema:"headers sent with every request to url"`
	Disabled bool              `json:"disabled,omitzero" jsonschema:"kept, but not started"`
	Exposure MCPExposure       `json:"exposure,omitzero" jsonschema:"how the model reaches its tools: direct, offered to the model as tools of their own, or codemode, called only from codemode scripts, which find them with searchTools(); codemode when left out"`
}

type MCPName string

func (MCPName) JSONSchema() *jsonschema.Schema {
	return &jsonschema.Schema{Type: "string", Pattern: "^[a-z][a-z0-9_]{0,34}$"}
}

type MCPView struct {
	MCPServer
	State MCPState `json:"state" jsonschema:"starting, connected, needs_sign_in when the server asks for an OAuth sign-in that mcp.login does, failed, or off when it is disabled"`
	Error string   `json:"error,omitzero" jsonschema:"why it failed"`
	Tools []string `json:"tools" jsonschema:"the names of the tools it offers, as tools.list has them"`
}

type mcpResult struct {
	api.Object
	Servers []MCPView `json:"servers"`
}

type mcpNameParams struct {
	api.Object
	Name MCPName `json:"name"`
}

type mcpReportParams struct {
	api.Object
	Name  MCPName  `json:"name"`
	State MCPState `json:"state"`
	Error string   `json:"error,omitzero"`
}

func (e *Extensions) mcpWatch(ctx context.Context, caller api.Caller, _ api.None, emit func(mcpResult) error) (api.None, error) {
	for {
		e.mu.Lock()
		changed := e.changed
		e.mu.Unlock()

		servers, err := store.Setting[[]MCPServer](ctx, e.store, mcpKept)
		if err != nil {
			return api.None{}, err
		}

		e.mu.Lock()
		views := make([]MCPView, len(servers))
		for i, s := range servers {
			view := MCPView{MCPServer: s, State: MCPStarting}
			view.Exposure = cmp.Or(s.Exposure, MCPCodemode)
			if onDevice(caller) {
				view.Env, view.Headers = withoutValues(s.Env), withoutValues(s.Headers)
			}
			if s.Disabled {
				view.State = MCPOff
			} else if r := e.byName[MCPPrefix+string(s.Name)]; r != nil {
				view.State = MCPConnected
				for _, tool := range r.tools {
					view.Tools = append(view.Tools, tool.Name)
				}
			} else if report, ok := e.reports[s.Name]; ok {
				view.State, view.Error = report.State, report.Error
			}
			views[i] = view
		}
		e.mu.Unlock()

		if err := emit(mcpResult{Servers: views}); err != nil {
			return api.None{}, err
		}
		select {
		case <-ctx.Done():
			return api.None{}, ctx.Err()
		case <-changed:
		}
	}
}

func onDevice(caller api.Caller) bool {
	owner, ok := caller.(api.Owner)
	return ok && owner.Device != nil
}

func withoutValues(secrets map[string]string) map[string]string {
	names := maps.Clone(secrets)
	for name := range names {
		names[name] = ""
	}
	return names
}

func (s *MCPServer) keepValues(old MCPServer) error {
	moved := s.Command != old.Command || !slices.Equal(s.Args, old.Args) || s.Dir != old.Dir || s.URL != old.URL
	for _, values := range []struct{ given, kept map[string]string }{{s.Env, old.Env}, {s.Headers, old.Headers}} {
		for name, value := range values.given {
			kept := values.kept[name]
			if value != "" || kept == "" {
				continue
			}
			if moved {
				return apiErrorf(api.CodeBadRequest, "mcp.add: %s now runs or connects somewhere else, so give the value of %s again", s.Name, name)
			}
			values.given[name] = kept
		}
	}
	return nil
}

func (e *Extensions) mcpAdd(ctx context.Context, caller api.Owner, s MCPServer) (api.None, error) {
	switch {
	case s.Command == "" && s.URL == "":
		return api.None{}, apiErrorf(api.CodeBadRequest, "mcp.add: give command or url")
	case s.Command != "" && s.URL != "":
		return api.None{}, apiErrorf(api.CodeBadRequest, "mcp.add: give command or url, not both")
	}
	return api.None{}, e.keepMCP(ctx, s.Name, func(servers []MCPServer) ([]MCPServer, error) {
		if at := slices.IndexFunc(servers, func(old MCPServer) bool { return old.Name == s.Name }); at >= 0 {
			if onDevice(caller) {
				if err := s.keepValues(servers[at]); err != nil {
					return nil, err
				}
			}
			servers[at] = s
			return servers, nil
		}
		return append(servers, s), nil
	})
}

func (e *Extensions) mcpRemove(ctx context.Context, _ api.Owner, p mcpNameParams) (api.None, error) {
	return api.None{}, e.keepMCP(ctx, p.Name, func(servers []MCPServer) ([]MCPServer, error) {
		return slices.DeleteFunc(servers, func(old MCPServer) bool { return old.Name == p.Name }), nil
	})
}

func (e *Extensions) keepMCP(ctx context.Context, name MCPName, change func([]MCPServer) ([]MCPServer, error)) error {
	if err := e.store.Write(ctx, func(tx *store.Tx) error {
		servers, err := store.Setting[[]MCPServer](ctx, tx, mcpKept)
		if err != nil {
			return err
		}
		if servers, err = change(servers); err != nil {
			return err
		}
		return store.PutSetting(ctx, tx, mcpKept, servers)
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
	ID      string  `json:"id"`
	Name    MCPName `json:"name"`
	Browser string  `json:"browser,omitzero" jsonschema:"host when the browser is on the server's machine, elsewhere otherwise"`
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

func (e *Extensions) keptMCP(ctx context.Context, name MCPName) (MCPServer, error) {
	servers, err := store.Setting[[]MCPServer](ctx, e.store, mcpKept)
	if err != nil {
		return MCPServer{}, err
	}
	at := slices.IndexFunc(servers, func(s MCPServer) bool { return s.Name == name })
	if at < 0 {
		return MCPServer{}, apiErrorf(api.CodeNotFound, "no MCP server is named %q; mcp.watch names the ones there are", name)
	}
	return servers[at], nil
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
		_, err := e.mcpEngine.login.Call(ctx, p, func(s models.Step) error {
			step(s)
			return nil
		})
		return models.EngineError(err)
	}, emit)
}

func (e *Extensions) mcpAnswer(ctx context.Context, _ api.Owner, p mcpAnswerParams) (api.None, error) {
	if err := e.signIns.Going(p.ID); err != nil {
		return api.None{}, err
	}
	_, err := e.mcpEngine.answer.Call(ctx, p, nil)
	return api.None{}, models.EngineError(err)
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
	return api.None{}, models.EngineError(err)
}
