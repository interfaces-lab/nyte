package extensions

import (
	"cmp"
	"context"
	"slices"
	"strings"

	"github.com/google/jsonschema-go/jsonschema"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/modules/models"
	"github.com/interfaces-lab/nyte/server/store"
)

// MCPState says how an MCP server is doing.
type MCPState string

const (
	// mcpKept is the store setting that keeps the owner's MCP servers.
	mcpKept = "mcp"
	// MCPPrefix starts the name of the extension that registers an MCP
	// server's tools. The server's name follows it.
	MCPPrefix = "mcp__"

	// MCPStarting is a server the engine is starting.
	MCPStarting MCPState = "starting"
	// MCPConnected is a server whose tools are offered.
	MCPConnected MCPState = "connected"
	// MCPNeedsSignIn is a server that asks for an OAuth sign-in, which
	// mcp.login does.
	MCPNeedsSignIn MCPState = "needs_sign_in"
	// MCPFailed is a server that failed, with the reason in its view's Error.
	MCPFailed MCPState = "failed"
	// MCPOff is a server the owner disabled.
	MCPOff MCPState = "off"

	// MCPDirect offers a server's tools to the model as tools of their own.
	MCPDirect MCPExposure = "direct"
	// MCPCodemode leaves a server's tools to codemode scripts.
	MCPCodemode MCPExposure = "codemode"
)

// JSONSchema returns the JSON Schema the API checks an MCPState against.
func (MCPState) JSONSchema() *jsonschema.Schema {
	return &jsonschema.Schema{Type: "string", Enum: []any{MCPStarting, MCPConnected, MCPNeedsSignIn, MCPFailed, MCPOff}}
}

// MCPExposure says how a model reaches an MCP server's tools.
type MCPExposure string

// JSONSchema returns the JSON Schema the API checks an MCPExposure against.
func (MCPExposure) JSONSchema() *jsonschema.Schema {
	return &jsonschema.Schema{Type: "string", Enum: []any{MCPDirect, MCPCodemode}}
}

// MCPServer is an MCP server the owner added: a command that speaks MCP over
// its stdin and stdout, or a URL that speaks it over HTTP.
type MCPServer struct {
	api.Object
	Name    MCPName `json:"name"`
	Command string  `json:"command,omitzero" jsonschema:"the program that serves MCP over its stdin and stdout; give it or url"`
	// Args are the arguments Command runs with.
	Args     []string          `json:"args,omitzero"`
	Env      map[string]string `json:"env,omitzero" jsonschema:"variables added to the program's environment"`
	Dir      string            `json:"cwd,omitzero" jsonschema:"the absolute folder the program runs in"`
	URL      string            `json:"url,omitzero" jsonschema:"an http or https address serving MCP over streamable HTTP; give it or command"`
	Headers  map[string]string `json:"headers,omitzero" jsonschema:"headers sent with every request to url"`
	Disabled bool              `json:"disabled,omitzero" jsonschema:"kept, but not started"`
	Exposure MCPExposure       `json:"exposure,omitzero" jsonschema:"how the model reaches its tools: direct, offered to the model as tools of their own, or codemode, called only from codemode scripts, which find them with searchTools(); codemode when left out"`
}

// MCPName is an MCP server's name: lowercase letters, digits and
// underscores, starting with a letter, at most 35 bytes. MCPPrefix and the
// name make the Name of the extension that registers its tools.
type MCPName string

// JSONSchema returns the JSON Schema the API checks an MCPName against.
func (MCPName) JSONSchema() *jsonschema.Schema {
	return &jsonschema.Schema{Type: "string", Pattern: "^[a-z][a-z0-9_]{0,34}$"}
}

// MCPView is an MCP server with how it is doing, as mcp.watch sends it.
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

func (e *Extensions) mcpWatch(ctx context.Context, _ api.Caller, _ api.None, emit func(mcpResult) error) (api.None, error) {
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

func (e *Extensions) mcpAdd(ctx context.Context, _ api.Owner, s MCPServer) (api.None, error) {
	switch {
	case s.Command == "" && s.URL == "":
		return api.None{}, apiErrorf(api.CodeBadRequest, "mcp.add: give command or url")
	case s.Command != "" && s.URL != "":
		return api.None{}, apiErrorf(api.CodeBadRequest, "mcp.add: give command or url, not both")
	}
	return api.None{}, e.keepMCP(ctx, s.Name, func(servers []MCPServer) []MCPServer {
		if at := slices.IndexFunc(servers, func(old MCPServer) bool { return old.Name == s.Name }); at >= 0 {
			servers[at] = s
			return servers
		}
		return append(servers, s)
	})
}

func (e *Extensions) mcpRemove(ctx context.Context, _ api.Owner, p mcpNameParams) (api.None, error) {
	return api.None{}, e.keepMCP(ctx, p.Name, func(servers []MCPServer) []MCPServer {
		return slices.DeleteFunc(servers, func(old MCPServer) bool { return old.Name == p.Name })
	})
}

// keepMCP saves the MCP servers as change leaves them, forgets the last report
// on the server called name, and wakes mcp.watch.
func (e *Extensions) keepMCP(ctx context.Context, name MCPName, change func([]MCPServer) []MCPServer) error {
	if err := e.store.Write(ctx, func(tx *store.Tx) error {
		servers, err := store.Setting[[]MCPServer](ctx, tx, mcpKept)
		if err != nil {
			return err
		}
		return store.PutSetting(ctx, tx, mcpKept, change(servers))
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

// mcpEngine holds the mcp service's callbacks, which the server calls on the
// engine.
type mcpEngine struct {
	service   *api.Service
	login     api.Callback[mcpLoginParams, models.Step, api.None]
	answer    api.Callback[mcpAnswerParams, api.None, api.None]
	reconnect api.Callback[mcpNameParams, api.None, api.None]
}

// keptMCP returns the MCP server the owner added under name, or a not_found
// *api.Error.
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
