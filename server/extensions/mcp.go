package extensions

import (
	"cmp"
	"context"
	"slices"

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

	MCPDirect   MCPExposure = "direct"
	MCPCodemode MCPExposure = "codemode"
)

func (MCPState) JSONSchema() *jsonschema.Schema {
	return &jsonschema.Schema{Type: "string", Enum: []any{MCPStarting, MCPConnected, MCPFailed, MCPOff}}
}

// MCPExposure says how a model reaches an MCP server's tools.
type MCPExposure string

func (MCPExposure) JSONSchema() *jsonschema.Schema {
	return &jsonschema.Schema{Type: "string", Enum: []any{MCPDirect, MCPCodemode}}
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
	Exposure MCPExposure       `json:"exposure,omitzero" jsonschema:"how the model reaches its tools: direct, offered to the model as tools of their own, or codemode, called only from codemode scripts, which find them with searchTools(); codemode when left out"`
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
