package control

import (
	"context"
	"crypto/rand"
	"encoding/json"
	jsonv2 "encoding/json/v2"
	"log/slog"
	"maps"
	"net/http"
	"sync"
	"sync/atomic"
	"time"

	"github.com/coder/websocket"

	"github.com/interfaces-lab/nyte/server/internal/data"
	"github.com/interfaces-lab/nyte/server/internal/registry"
	"github.com/interfaces-lab/nyte/server/internal/runtime"
	"github.com/interfaces-lab/nyte/server/internal/session"
	"github.com/interfaces-lab/nyte/server/internal/tailscale"
	"github.com/interfaces-lab/nyte/server/proto"
)

type Server struct {
	sessions    *session.Manager
	registry    *registry.Registry
	tickets     *data.Tickets
	runtime     *runtime.Runtime
	tailscale   *tailscale.Controller
	version     string
	started     time.Time
	log         *slog.Logger
	methods     map[string]method
	clientsSnap atomic.Pointer[map[string]*client]

	mu      sync.RWMutex
	clients map[string]*client
	tokens  map[proto.Key]*client
}

type Options struct {
	Sessions  *session.Manager
	Registry  *registry.Registry
	Tickets   *data.Tickets
	Runtime   *runtime.Runtime
	Tailscale *tailscale.Controller
	Version   string
	Log       *slog.Logger
}

func NewServer(options Options) *Server {
	s := &Server{
		sessions: options.Sessions, registry: options.Registry, tickets: options.Tickets,
		runtime: options.Runtime, tailscale: options.Tailscale, version: options.Version,
		started: time.Now(), log: options.Log,
		clients: map[string]*client{}, tokens: map[proto.Key]*client{},
	}
	s.publishClientsLocked()
	s.methods = s.methodTable()
	if s.runtime != nil {
		s.runtime.SetSink(s.deliverRuntime)
	}
	if s.tailscale != nil {
		s.tailscale.SetSink(s.deliverTailscale)
	}
	return s
}

func (s *Server) publishClientsLocked() {
	snap := maps.Clone(s.clients)
	s.clientsSnap.Store(&snap)
}

func (s *Server) deliverTailscale(status proto.TailscaleStatus) {
	body, err := jsonv2.Marshal(status, v1CompatMarshalOpts)
	if err != nil {
		s.log.Error("encode tailscale status", "err", err)
		return
	}
	for _, c := range *s.clientsSnap.Load() {
		if cn := c.conn.Load(); cn != nil {
			cn.tailscaleEvent(body)
		}
	}
}

func (s *Server) deliverRuntime(id string, frame json.RawMessage) {
	c := (*s.clientsSnap.Load())[id]
	if c == nil {
		return
	}
	if cn := c.conn.Load(); cn != nil {
		cn.runtimeEvent(frame)
	}
}

type client struct {
	id   string
	conn atomic.Pointer[conn]

	mu     sync.Mutex
	token  proto.Key
	expiry *time.Timer
}

func (c *client) Deliver(event proto.SessionEvent) {
	if cn := c.conn.Load(); cn != nil {
		cn.event(event)
	}
}

func (s *Server) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	ws, err := websocket.Accept(w, r, &websocket.AcceptOptions{Subprotocols: []string{proto.ControlSubprotocol}})
	if err != nil {
		return
	}
	if ws.Subprotocol() != proto.ControlSubprotocol {
		_ = ws.Close(proto.CloseBadHello, "select "+proto.ControlSubprotocol)
		return
	}
	ws.SetReadLimit(proto.MaxControlMessage)

	hello, code, reason := readHello(r.Context(), ws)
	if code != 0 {
		_ = ws.Close(code, reason)
		return
	}
	cn := newConn(ws)
	s.claim(cn, hello)
	graceful := cn.run(r.Context(), s)
	s.disconnected(cn, graceful)
}

func readHello(ctx context.Context, ws *websocket.Conn) (proto.Hello, websocket.StatusCode, string) {
	ctx, cancel := context.WithTimeout(ctx, proto.HelloTimeout)
	defer cancel()
	var hello proto.Hello
	kind, b, err := ws.Read(ctx)
	if err != nil {
		return hello, proto.CloseBadHello, "no hello"
	}
	if kind != websocket.MessageText || json.Unmarshal(b, &hello) != nil || hello.Type != proto.TypeHello {
		return hello, proto.CloseBadHello, "first message must be hello"
	}
	if min(hello.MaxRevision, proto.Revision) < max(hello.MinRevision, proto.MinRevision) {
		return hello, proto.CloseUnsupportedRevision, "no common API revision"
	}
	return hello, 0, ""
}

func (s *Server) claim(cn *conn, hello proto.Hello) {
	s.mu.Lock()
	defer s.mu.Unlock()
	c, resumed := s.lookupToken(hello.ReconnectToken)
	if !resumed {
		c = &client{id: "c_" + rand.Text()}
		s.clients[c.id] = c
		s.publishClientsLocked()
	}
	cn.client = c

	c.mu.Lock()
	delete(s.tokens, c.token)
	c.token = proto.NewKey()
	s.tokens[c.token] = c
	if c.expiry != nil {
		c.expiry.Stop()
		c.expiry = nil
	}
	welcome, err := json.Marshal(proto.Welcome{
		Type: proto.TypeWelcome, Revision: min(hello.MaxRevision, proto.Revision), ClientID: c.id,
		ReconnectToken: c.token.String(), Resumed: resumed,
		MaxMessageBytes: proto.MaxControlMessage, GraceMS: proto.ControlGrace.Milliseconds(),
	})
	if err != nil {
		panic(err)
	}
	cn.enqueue(welcome)
	old := c.conn.Swap(cn)
	c.mu.Unlock()
	if old != nil {
		old.close(proto.CloseReplaced, "resumed on another connection")
	}
}

func (s *Server) lookupToken(token string) (*client, bool) {
	if token == "" {
		return nil, false
	}
	key, err := proto.ParseKey(token)
	if err != nil {
		return nil, false
	}
	c := s.tokens[key]
	return c, c != nil
}

func (s *Server) disconnected(cn *conn, graceful bool) {
	c := cn.client
	c.mu.Lock()
	defer c.mu.Unlock()
	if !c.conn.CompareAndSwap(cn, nil) {
		return
	}
	if graceful {
		go s.drop(c)
		return
	}
	var timer *time.Timer
	timer = time.AfterFunc(proto.ControlGrace, func() {
		c.mu.Lock()
		expired := c.conn.Load() == nil && c.expiry == timer
		c.mu.Unlock()
		if expired {
			s.drop(c)
		}
	})
	c.expiry = timer
}

func (s *Server) drop(c *client) {
	s.mu.Lock()
	delete(s.clients, c.id)
	s.publishClientsLocked()
	c.mu.Lock()
	delete(s.tokens, c.token)
	c.mu.Unlock()
	s.mu.Unlock()
	s.sessions.Leave(c)
	if s.runtime != nil {
		s.runtime.ClientClosed(c.id)
	}
}

func (s *Server) clientCount() int {
	s.mu.Lock()
	defer s.mu.Unlock()
	return len(s.clients)
}
