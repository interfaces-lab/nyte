package control

import (
	"context"
	"encoding/json"
	jsonv2 "encoding/json/v2"
	"slices"
	"strings"

	"github.com/coder/websocket"

	"github.com/interfaces-lab/nyte/server/blocks"
	"github.com/interfaces-lab/nyte/server/internal/data"
	"github.com/interfaces-lab/nyte/server/internal/runtime"
	"github.com/interfaces-lab/nyte/server/proto"
)

type method struct {
	schema proto.MethodSchema
	call   func(ctx context.Context, c *client, payload json.RawMessage) (any, error)
}

func typed[P, R any](name, description string, handle func(context.Context, *client, P) (R, error)) method {
	return method{
		schema: proto.MethodSchema{
			Name: name, Description: description, Ordered: proto.Ordered(name),
			Params: proto.SchemaFor[P](), Result: proto.SchemaFor[R](),
		},
		call: func(ctx context.Context, c *client, payload json.RawMessage) (any, error) {
			var params P
			if len(payload) > 0 {
				if err := jsonv2.Unmarshal(payload, &params, jsonv2.RejectUnknownMembers(true)); err != nil {
					return nil, proto.NewError(proto.ErrBadRequest, name+": "+err.Error())
				}
			}
			result, err := handle(ctx, c, params)
			if err != nil {
				return nil, err
			}
			return &result, nil
		},
	}
}

func (s *Server) call(ctx context.Context, c *client, req proto.Request) (any, error) {
	if m, ok := s.methods[req.Method]; ok {
		return m.call(ctx, c, req.Payload)
	}
	if s.runtime != nil {
		if op, ok := s.runtime.Lookup(req.Method); ok {
			if op.Local {
				if err := requireLocal(ctx, op.Name); err != nil {
					return nil, err
				}
			}
			return s.callRuntime(ctx, c, op, req.Payload)
		}
	}
	return nil, proto.NewError(proto.ErrUnknownMethod, "no method "+req.Method)
}

// start begins req and returns the wait for its answer. It sends a runtime call before it returns, so
// the runtime sees a client's calls in the order the client sent them: an unsubscribe and the
// subscribe after it, or a subscribe and the read that waits on it.
func (s *Server) start(ctx context.Context, c *client, req proto.Request) func() (any, error) {
	if _, native := s.methods[req.Method]; !native && s.runtime != nil {
		op, ok := s.runtime.Lookup(req.Method)
		if ok && op.Kind == runtime.KindCall && (!op.Local || requireLocal(ctx, op.Name) == nil) {
			wait := s.runtime.Start(c.id, op.Name, req.Payload)
			return func() (any, error) { return wait(ctx) }
		}
	}
	return func() (any, error) { return s.call(ctx, c, req) }
}

func (s *Server) callRuntime(ctx context.Context, c *client, op runtime.Operation, input json.RawMessage) (any, error) {
	switch op.Kind {
	case runtime.KindCall:
		return s.runtime.Call(ctx, c.id, op.Name, input)
	case runtime.KindUpload:
		key, expires := s.tickets.Issue(data.Scope{
			Client: c.id, Subprotocol: proto.DataBytesV1,
			Handle: func(ctx context.Context, ws *websocket.Conn) {
				s.runtime.ServeUpload(ctx, ws, c.id, op.Name, input)
			},
		})
		return proto.Ticket{Subprotocol: proto.DataBytesV1, Ticket: key.String(), ExpiresAt: expires}, nil
	}
	meta, stream, err := s.runtime.Open(ctx, c.id, op, input)
	if err != nil {
		return nil, err
	}
	subprotocol := proto.DataFramesV1
	if op.Kind == runtime.KindBytes {
		subprotocol = proto.DataBytesV1
	}
	key, expires := s.tickets.Issue(data.Scope{
		Client: c.id, Subprotocol: subprotocol,
		Open:    func(context.Context) (blocks.Stream, error) { return stream, nil },
		Release: func() { _ = stream.Close() },
	})
	return proto.Ticket{Subprotocol: subprotocol, Ticket: key.String(), ExpiresAt: expires, Meta: meta}, nil
}

func (s *Server) methodTable() map[string]method {
	methods := []method{
		typed(proto.MethodServerVersion, "The server's version and API revisions.", s.serverVersion),
		typed(proto.MethodServerStatus, "Counts of clients, sessions and blocks.", s.serverStatus),
		typed(proto.MethodServerWhoAmI, "The authenticated caller's principal and transport.", s.serverWhoAmI),
		typed(proto.MethodTailscaleStatus, "The embedded Tailscale node's state and HTTPS address.", s.tailscaleStatus),
		typed(proto.MethodTailscaleEnable, "Enable and start the embedded Tailscale node (local only).", s.tailscaleEnable),
		typed(proto.MethodTailscaleDisable, "Stop the embedded Tailscale listener (local only).", s.tailscaleDisable),
		typed(proto.MethodTailscaleLogin, "Start interactive Tailscale enrollment and return an auth URL (local only).", s.tailscaleLogin),
		typed(proto.MethodTailscaleLogout, "Sign out the embedded Tailscale node (local only).", s.tailscaleLogout),
		typed(proto.MethodHelpAll, "Every control method and registered block creator, with schemas.", s.helpAll),
		typed(proto.MethodSessionCreate, "Create a session and attach to it.", s.sessionCreate),
		typed(proto.MethodSessionList, "List sessions without attaching.", s.sessionList),
		typed(proto.MethodSessionBootstrap, "Attach to sessions, start their events, and return their views and data tickets.", s.sessionBootstrap),
		typed(proto.MethodSessionView, "An attached session's current view.", s.sessionView),
		typed(proto.MethodBlockCreate, "Start a block and place it in the layout.", s.blockCreate),
		typed(proto.MethodBlockClose, "Remove a block and end its program.", s.blockClose),
		typed(proto.MethodBlockEvent, "Send an input, paste or focus event to a block.", s.blockEvent),
		typed(proto.MethodBlockMethod, "Call a method from the block creator's schema.", s.blockMethod),
		typed(proto.MethodDataConnect, "Issue a one-use ticket for a block's /api/data stream.", s.dataConnect),
		typed(proto.MethodRuntimeHello, "Introduce this client to the runtime and get its welcome.", s.runtimeHello),
	}
	table := make(map[string]method, len(methods))
	for _, m := range methods {
		table[m.schema.Name] = m
	}
	return table
}

func (s *Server) serverVersion(context.Context, *client, proto.Empty) (proto.ServerVersion, error) {
	return proto.ServerVersion{Version: s.version, MinRevision: proto.MinRevision, Revision: proto.Revision}, nil
}

func (s *Server) serverStatus(context.Context, *client, proto.Empty) (proto.ServerStatus, error) {
	stats := s.sessions.Stats()
	return proto.ServerStatus{
		StartedAt: s.started, Clients: s.clientCount(), Sessions: stats.Sessions, Blocks: stats.Blocks,
	}, nil
}

func (s *Server) serverWhoAmI(ctx context.Context, _ *client, _ proto.Empty) (proto.Principal, error) {
	return proto.PrincipalFromContext(ctx), nil
}

func (s *Server) tailscaleStatus(context.Context, *client, proto.Empty) (proto.TailscaleStatus, error) {
	if s.tailscale == nil {
		return proto.TailscaleStatus{State: "disabled", HTTPS: "off", Tags: []string{}}, nil
	}
	return s.tailscale.Status(), nil
}

func (s *Server) tailscaleEnable(ctx context.Context, _ *client, params proto.TailscaleEnableParams) (proto.TailscaleStatus, error) {
	if err := requireLocal(ctx, proto.MethodTailscaleEnable); err != nil {
		return proto.TailscaleStatus{}, err
	}
	if s.tailscale == nil {
		return proto.TailscaleStatus{}, proto.NewError(proto.ErrUnsupported, "tailscale is not configured on this server")
	}
	return s.tailscale.Enable(params, "")
}

func (s *Server) tailscaleDisable(ctx context.Context, _ *client, _ proto.Empty) (proto.TailscaleStatus, error) {
	if err := requireLocal(ctx, proto.MethodTailscaleDisable); err != nil {
		return proto.TailscaleStatus{}, err
	}
	if s.tailscale == nil {
		return proto.TailscaleStatus{State: "disabled", HTTPS: "off", Tags: []string{}}, nil
	}
	return s.tailscale.Disable(), nil
}

func (s *Server) tailscaleLogin(ctx context.Context, _ *client, _ proto.Empty) (proto.TailscaleStatus, error) {
	if err := requireLocal(ctx, proto.MethodTailscaleLogin); err != nil {
		return proto.TailscaleStatus{}, err
	}
	if s.tailscale == nil {
		return proto.TailscaleStatus{}, proto.NewError(proto.ErrUnsupported, "tailscale is not configured on this server")
	}
	return s.tailscale.Login(ctx)
}

func (s *Server) tailscaleLogout(ctx context.Context, _ *client, _ proto.Empty) (proto.TailscaleStatus, error) {
	if err := requireLocal(ctx, proto.MethodTailscaleLogout); err != nil {
		return proto.TailscaleStatus{}, err
	}
	if s.tailscale == nil {
		return proto.TailscaleStatus{State: "disabled", HTTPS: "off", Tags: []string{}}, nil
	}
	return s.tailscale.Logout(ctx)
}

func requireLocal(ctx context.Context, method string) error {
	if proto.PrincipalFromContext(ctx).Transport != "local" {
		return proto.NewError(proto.ErrDenied, method+" requires a local connection")
	}
	return nil
}

func (s *Server) helpAll(context.Context, *client, proto.Empty) (proto.HelpAll, error) {
	schemas := make([]proto.MethodSchema, 0, len(s.methods))
	for _, m := range s.methods {
		schemas = append(schemas, m.schema)
	}
	if s.runtime != nil {
		for _, op := range s.runtime.Operations() {
			schemas = append(schemas, runtimeSchema(op))
		}
	}
	slices.SortFunc(schemas, func(a, b proto.MethodSchema) int { return strings.Compare(a.Name, b.Name) })
	return proto.HelpAll{Methods: schemas, Creators: s.registry.Schemas()}, nil
}

func (s *Server) sessionCreate(ctx context.Context, c *client, params proto.SessionCreateParams) (proto.View, error) {
	view := s.sessions.CreateSession(ctx, params.Name)
	if _, err := s.sessions.Join(c, []proto.SessionID{view.Session}); err != nil {
		return proto.View{}, err
	}
	return view, nil
}

func (s *Server) sessionList(context.Context, *client, proto.Empty) (proto.SessionList, error) {
	return proto.SessionList{Sessions: s.sessions.ListSessions()}, nil
}

func (s *Server) sessionBootstrap(_ context.Context, c *client, params proto.BootstrapParams) (proto.Bootstrap, error) {
	views, err := s.sessions.Join(c, params.Sessions)
	if err != nil {
		return proto.Bootstrap{}, err
	}
	bootstrap := proto.Bootstrap{Views: views, Tickets: []proto.Ticket{}}
	if !params.Tickets {
		return bootstrap, nil
	}
	for _, view := range views {
		for _, block := range view.Blocks {
			subprotocols := s.dataProtocols(block.Creator)
			if block.Status != proto.BlockRunning || len(subprotocols) == 0 {
				continue
			}
			ref := proto.BlockRef{Session: view.Session, Block: block.ID}
			bootstrap.Tickets = append(bootstrap.Tickets, s.blockTicket(c, ref, subprotocols[0]))
		}
	}
	return bootstrap, nil
}

func (s *Server) sessionView(_ context.Context, c *client, params proto.SessionRef) (proto.View, error) {
	if err := s.requireAttached(c, params.Session); err != nil {
		return proto.View{}, err
	}
	return s.sessions.View(params.Session)
}

func (s *Server) blockCreate(ctx context.Context, c *client, params proto.BlockCreateParams) (proto.BlockCreated, error) {
	if err := s.requireAttached(c, params.Session); err != nil {
		return proto.BlockCreated{}, err
	}
	return s.sessions.CreateBlock(ctx, c.id, params)
}

func (s *Server) blockClose(ctx context.Context, c *client, params proto.BlockRef) (proto.Empty, error) {
	if err := s.requireAttached(c, params.Session); err != nil {
		return proto.Empty{}, err
	}
	return proto.Empty{}, s.sessions.CloseBlock(ctx, params)
}

func (s *Server) blockEvent(ctx context.Context, c *client, params proto.BlockEventParams) (proto.Empty, error) {
	if err := s.requireAttached(c, params.Session); err != nil {
		return proto.Empty{}, err
	}
	return proto.Empty{}, s.sessions.BlockEvent(ctx, params)
}

func (s *Server) blockMethod(ctx context.Context, c *client, params proto.BlockMethodParams) (proto.BlockMethodResult, error) {
	if err := s.requireAttached(c, params.Session); err != nil {
		return proto.BlockMethodResult{}, err
	}
	result, err := s.sessions.BlockMethod(ctx, params)
	return proto.BlockMethodResult{Result: result}, err
}

func (s *Server) dataConnect(_ context.Context, c *client, params proto.DataConnectParams) (proto.Ticket, error) {
	if err := s.requireAttached(c, params.Session); err != nil {
		return proto.Ticket{}, err
	}
	view, err := s.sessions.View(params.Session)
	if err != nil {
		return proto.Ticket{}, err
	}
	index := slices.IndexFunc(view.Blocks, func(b proto.BlockInfo) bool { return b.ID == params.Block })
	if index < 0 {
		return proto.Ticket{}, proto.NewError(proto.ErrNotFound, "no block "+string(params.Block))
	}
	if !slices.Contains(s.dataProtocols(view.Blocks[index].Creator), params.Subprotocol) {
		return proto.Ticket{}, proto.NewError(proto.ErrUnsupported, "block doesn't stream "+params.Subprotocol)
	}
	return s.blockTicket(c, proto.BlockRef{Session: params.Session, Block: params.Block}, params.Subprotocol), nil
}

func (s *Server) blockTicket(c *client, ref proto.BlockRef, subprotocol string) proto.Ticket {
	key, expires := s.tickets.Issue(data.Scope{
		Client: c.id, Subprotocol: subprotocol,
		Open: func(ctx context.Context) (blocks.Stream, error) {
			return s.sessions.OpenStream(ctx, ref, subprotocol)
		},
	})
	return proto.Ticket{
		Session: ref.Session, Block: ref.Block, Subprotocol: subprotocol, Ticket: key.String(), ExpiresAt: expires,
	}
}

func (s *Server) runtimeHello(ctx context.Context, c *client, hello json.RawMessage) (json.RawMessage, error) {
	if s.runtime == nil {
		return nil, proto.NewError(proto.ErrUnsupported, "this server runs without a runtime")
	}
	return s.runtime.Hello(ctx, c.id, hello)
}

func runtimeSchema(op runtime.Operation) proto.MethodSchema {
	schema := proto.MethodSchema{Name: op.Name, Description: op.Summary, Kind: op.Kind, Params: op.Input, Result: op.Output}
	switch op.Kind {
	case runtime.KindFrames, runtime.KindBytes, runtime.KindUpload:
		schema.Result = proto.SchemaFor[proto.Ticket]()
		schema.Frame = op.Output
	}
	return schema
}

func (s *Server) requireAttached(c *client, session proto.SessionID) error {
	if !s.sessions.Attached(c, session) {
		return proto.NewError(proto.ErrNotAttached, "attach to "+string(session)+" with session.bootstrap first")
	}
	return nil
}

func (s *Server) dataProtocols(creator string) []string {
	return s.registry.DataProtocols(creator)
}
