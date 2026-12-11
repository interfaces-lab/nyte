package extensions

import (
	"context"
	"path/filepath"
	"slices"
	"strings"

	"github.com/google/jsonschema-go/jsonschema"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/store"
)

type MCPState string

const (
	mcpKept   = "mcp"
	MCPPrefix = "mcp_"

	MCPStarting  MCPState = "starting"
	MCPConnected MCPState = "connected"
	MCPFailed    MCPState = "failed"
	MCPOff       MCPState = "off"
)

func (MCPState) JSONSchema() *jsonschema.Schema {
	return &jsonschema.Schema{Type: "string", Enum: []any{MCPStarting, MCPConnected, MCPFailed, MCPOff}}
}

type MCPServer struct {
	api.Object
	Name     string            `json:"name" jsonschema:"lowercase letters, digits and underscores, starting with a letter, at most 36 bytes"`
	Command  string            `json:"command,omitzero" jsonschema:"the program that serves MCP over its stdin and stdout; give it or url"`
	Args     []string          `json:"args,omitzero"`
	Env      map[string]string `json:"env,omitzero" jsonschema:"variables added to the program's environment"`
	Dir      string            `json:"cwd,omitzero" jsonschema:"the absolute folder the program runs in"`
	URL      string            `json:"url,omitzero" jsonschema:"an http or https address serving MCP over streamable HTTP; give it or command"`
	Headers  map[string]string `json:"headers,omitzero" jsonschema:"headers sent with every request to url"`
	Disabled bool              `json:"disabled,omitzero" jsonschema:"kept, but not started"`
}

type MCPView struct {
	MCPServer
	State MCPState `json:"state"`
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
		view := MCPView{MCPServer: s, State: MCPStarting, Tools: []string{}}
		if s.Disabled {
			view.State = MCPOff
		} else if r := e.byName[MCPPrefix+s.Name]; r != nil {
			view.State = MCPConnected
			view.Tools = make([]string, len(r.view.Tools))
			for j, tool := range r.view.Tools {
				view.Tools[j] = tool.Name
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
	return watch(ctx, emit, e.mcpViews)
}

func (e *Extensions) mcpAdd(ctx context.Context, _ api.Owner, s MCPServer) (api.None, error) {
	switch {
	case !validName(s.Name, nameLimit-len(MCPPrefix), ""):
		return api.None{}, apiErrorf(api.CodeBadRequest, "mcp.add: name is %q; give lowercase letters, digits and underscores, starting with a letter, at most %d bytes", s.Name, nameLimit-len(MCPPrefix))
	case (s.Command == "") == (s.URL == ""):
		return api.None{}, apiErrorf(api.CodeBadRequest, "mcp.add: give command or url, not both")
	case s.URL != "" && !strings.HasPrefix(s.URL, "http://") && !strings.HasPrefix(s.URL, "https://"):
		return api.None{}, apiErrorf(api.CodeBadRequest, "mcp.add: url is %q; give an http or https address", s.URL)
	case s.Dir != "" && !filepath.IsAbs(s.Dir):
		return api.None{}, apiErrorf(api.CodeBadRequest, "mcp.add: cwd is %q; give an absolute path", s.Dir)
	case s.URL != "" && (len(s.Args) > 0 || len(s.Env) > 0 || s.Dir != ""):
		return api.None{}, apiErrorf(api.CodeBadRequest, "mcp.add: args, env and cwd are for a command, not a url")
	case s.Command != "" && len(s.Headers) > 0:
		return api.None{}, apiErrorf(api.CodeBadRequest, "mcp.add: headers are for a url, not a command")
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
