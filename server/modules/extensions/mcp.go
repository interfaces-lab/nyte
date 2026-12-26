package extensions

import (
	"cmp"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json/jsontext"
	"encoding/json/v2"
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
	// SignedIn is about the address it has now: a sign-in is kept for one address.
	SignedIn bool `json:"signed_in,omitzero" jsonschema:"whether a sign-in mcp.login made is kept for it, for mcp.logout to forget"`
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

		var (
			servers []MCPServer
			kept    map[string]jsontext.Value
		)
		err := e.store.Read(ctx, func(from *store.Snapshot) error {
			var err error
			if servers, err = store.Setting[[]MCPServer](ctx, from, mcpKept); err != nil {
				return err
			}
			kept, err = mcpSignIns(ctx, from)
			return err
		})
		if err != nil {
			return api.None{}, err
		}

		e.mu.Lock()
		views := make([]MCPView, len(servers))
		for i, s := range servers {
			view := MCPView{MCPServer: s, State: MCPStarting, SignedIn: signedIn(kept[s.signInKey()])}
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
	same := false
	if err := e.keepMCP(ctx, func(_ *store.Tx, servers []MCPServer) ([]MCPServer, error) {
		if at := slices.IndexFunc(servers, func(old MCPServer) bool { return old.Name == s.Name }); at >= 0 {
			if onDevice(caller) {
				if err := s.keepValues(servers[at]); err != nil {
					return nil, err
				}
			}
			same = s.startsAs(servers[at])
			servers[at] = s
			return servers, nil
		}
		return append(servers, s), nil
	}); err != nil {
		return api.None{}, err
	}

	if !same {
		e.forgetReport(s.Name)
		return api.None{}, nil
	}
	e.mu.Lock()
	failed := e.reports[s.Name].State == MCPFailed && e.byName[MCPPrefix+string(s.Name)] == nil
	e.mu.Unlock()
	if failed && !s.Disabled {
		// The engine restarts a server only when its settings change, so a save
		// that means try again asks for it. Without an engine there is none to ask.
		_, _ = e.mcpEngine.reconnect.Call(ctx, mcpNameParams{Name: s.Name}, nil)
	}
	return api.None{}, nil
}

// startsAs says whether the engine would start s as it started old.
func (s MCPServer) startsAs(old MCPServer) bool {
	return s.Disabled == old.Disabled && s.Command == old.Command && s.Dir == old.Dir && s.URL == old.URL &&
		slices.Equal(s.Args, old.Args) && maps.Equal(s.Env, old.Env) && maps.Equal(s.Headers, old.Headers) &&
		cmp.Or(s.Exposure, MCPCodemode) == cmp.Or(old.Exposure, MCPCodemode)
}

func (e *Extensions) mcpRemove(ctx context.Context, _ api.Owner, p mcpNameParams) (api.None, error) {
	if err := e.keepMCP(ctx, func(tx *store.Tx, servers []MCPServer) ([]MCPServer, error) {
		return slices.DeleteFunc(servers, func(old MCPServer) bool { return old.Name == p.Name }), forgetSignIns(ctx, tx, p.Name)
	}); err != nil {
		return api.None{}, err
	}
	e.forgetReport(p.Name)
	return api.None{}, nil
}

func (e *Extensions) mcpLogout(ctx context.Context, _ api.Owner, p mcpNameParams) (api.None, error) {
	s, err := e.keptMCP(ctx, p.Name)
	if err != nil {
		return api.None{}, err
	}
	if err := e.store.Write(ctx, func(tx *store.Tx) error { return forgetSignIns(ctx, tx, p.Name) }); err != nil {
		return api.None{}, err
	}
	e.forgetReport(p.Name)
	if !s.Disabled {
		// The sign-in is gone whatever the engine says. One that isn't connected
		// starts every server anew when it comes.
		_, _ = e.mcpEngine.reconnect.Call(ctx, p, nil)
	}
	return api.None{}, nil
}

// The engine keeps its MCP sign-ins in one blob, by server name and address.
const mcpSignInBlob = "mcp-auth"

func (s MCPServer) signInKey() string {
	hash := sha256.Sum256([]byte(s.URL))
	return signInPrefix(s.Name) + hex.EncodeToString(hash[:])[:16]
}

func signInPrefix(name MCPName) string { return "oauth:" + string(name) + ":" }

func mcpSignIns(ctx context.Context, from store.Reader) (map[string]jsontext.Value, error) {
	blob, found, err := store.GetBlob(ctx, from, mcpSignInBlob)
	if err != nil || !found {
		return nil, err
	}
	var kept map[string]jsontext.Value
	err = json.Unmarshal([]byte(blob.Value), &kept)
	return kept, err
}

func signedIn(kept jsontext.Value) bool {
	var state struct {
		Tokens jsontext.Value `json:"tokens"`
	}
	return len(kept) > 0 && json.Unmarshal(kept, &state) == nil && len(state.Tokens) > 0
}

func forgetSignIns(ctx context.Context, tx *store.Tx, name MCPName) error {
	kept, err := mcpSignIns(ctx, tx)
	if err != nil {
		return err
	}
	before := len(kept)
	maps.DeleteFunc(kept, func(key string, _ jsontext.Value) bool { return strings.HasPrefix(key, signInPrefix(name)) })
	if len(kept) == before {
		return nil
	}
	value, err := json.Marshal(kept)
	if err != nil {
		return err
	}
	_, err = store.PutBlob(ctx, tx, mcpSignInBlob, string(value))
	return err
}

func (e *Extensions) keepMCP(ctx context.Context, change func(*store.Tx, []MCPServer) ([]MCPServer, error)) error {
	return e.store.Write(ctx, func(tx *store.Tx) error {
		servers, err := store.Setting[[]MCPServer](ctx, tx, mcpKept)
		if err != nil {
			return err
		}
		if servers, err = change(tx, servers); err != nil {
			return err
		}
		return store.PutSetting(ctx, tx, mcpKept, servers)
	})
}

func (e *Extensions) forgetReport(name MCPName) {
	e.mu.Lock()
	defer e.mu.Unlock()
	delete(e.reports, name)
	e.wake()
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
