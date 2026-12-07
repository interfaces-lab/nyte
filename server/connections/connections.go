// Package connections serves the API on the server's Unix sockets.
//
// A client opens a WebSocket on /api/control and sends request and cancel
// frames (either compact binary frames or JSON text frames). Each request
// gets event frames, if its method streams, and then exactly one response
// frame. Only the user who runs the server may connect.
package connections

import (
	"context"
	"encoding/json/jsontext"
	"encoding/json/v2"
	"errors"
	"fmt"
	"log/slog"
	"net"
	"net/http"
	"os"
	"runtime/debug"
	"sync"
	"sync/atomic"
	"time"

	"github.com/coder/websocket"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/keepalive"
)

const (
	FrameRequest  = "request"
	FrameCancel   = "cancel"
	FrameEvent    = "event"
	FrameResponse = "response"
)

// liveness is how long a client may stay silent. A phone that sleeps answers
// no ping, and its calls are canceled once it hasn't answered in time.
// A write to a client that moves no bytes for as long drops it too.
var liveness = keepalive.Limits{Quiet: 30 * time.Second, Answer: 15 * time.Second, Stall: 10 * time.Second}

// drainWithin is how long a stopping server waits for the calls in progress
// to answer before it closes their connections anyway. nyte server stop
// waits 15 seconds for the server to let go of its store.
var drainWithin = 10 * time.Second

// idleTimeout is how long a plain HTTP connection is kept open for its next
// request.
var idleTimeout = 2 * time.Minute

// Socket is one Unix socket and who its callers are. Admit is asked once per
// connection. Routes are what the socket serves over plain HTTP beside the
// API, by net/http pattern.
type Socket struct {
	Path   string
	Admit  Admit
	Routes map[string]http.Handler
}

// Admit lets a request in and says who is calling, from the request and a
// number no other request to the handler has. An error refuses it: nothing
// is served to a caller the server can't name.
type Admit func(r *http.Request, connection uint64) (api.Caller, error)

// Owner admits the server's owner, on a socket only they can open.
func Owner(r *http.Request, _ uint64) (api.Caller, error) {
	if err := ownSocket(r); err != nil {
		return nil, err
	}

	return api.Owner{}, nil
}

// Engine admits the agent engine, which runs as the owner, on a socket only
// the owner can open.
func Engine(r *http.Request, connection uint64) (api.Caller, error) {
	if err := ownSocket(r); err != nil {
		return nil, err
	}

	return api.Engine{Connection: connection}, nil
}

// ownersKey marks a connection that came in on a socket of Serve's, whose
// peer the kernel says is the owner.
type ownersKey struct{}

func ownSocket(r *http.Request) error {
	if r.Context().Value(ownersKey{}) == nil {
		return errors.New("the owner is let in only on their own socket, where the system vouches for them")
	}

	return nil
}

// owners is a connection whose peer the kernel says is the owner.
type owners struct {
	*net.UnixConn
}

type Request struct {
	Type   string         `json:"type"`
	ID     string         `json:"id"`
	Method string         `json:"method,omitzero"`
	Params jsontext.Value `json:"params,omitzero"`
}

type Frame struct {
	Type   string         `json:"type"`
	ID     string         `json:"id"`
	Event  jsontext.Value `json:"event,omitzero"`
	Result jsontext.Value `json:"result,omitzero"`
	Error  *api.Error     `json:"error,omitzero"`
}

type ownerOnly struct {
	*net.UnixListener

	uid int
	log *slog.Logger
}

// callID tells a call apart from the others on its connection. Text and
// binary frames number their calls each on their own.
type callID struct {
	text   string
	number uint64
	binary bool
}

type session struct {
	conn     *websocket.Conn
	registry *api.Registry
	log      *slog.Logger
	caller   api.Caller

	mu      sync.Mutex
	cancels map[callID]context.CancelFunc

	// answering counts the requests that haven't sent their response yet. It
	// outlasts a request's entry in cancels, which is dropped just before the
	// response goes out.
	answering int

	// ending is why the session is ending, once it is: no call starts after.
	// drained closes once it is ending and nothing is answering, and cutoff
	// once it has been ending for drainWithin, when the calls still running
	// are given up on.
	ending  error
	drained chan struct{}
	cutoff  chan struct{}
	cut     *time.Timer

	// lastOrdered closes once the ordered call that arrived last has been
	// answered; the next ordered call waits for it.
	lastOrdered chan struct{}
}

func Serve(ctx context.Context, registry *api.Registry, log *slog.Logger, sockets ...Socket) error {
	ctx, stop := context.WithCancel(ctx)
	defer stop()

	listeners := make([]net.Listener, 0, len(sockets))

	for _, socket := range sockets {
		listener, err := listen(socket.Path, log)
		if err != nil {
			for _, open := range listeners {
				err = errors.Join(err, open.Close())
			}

			return err
		}

		listeners = append(listeners, listener)
	}

	failed := make(chan error, len(sockets))
	servers := make([]*http.Server, len(sockets))
	handlers := make([]*Handler, len(sockets))

	for i, socket := range sockets {
		handlers[i] = NewHandler(ctx, registry, log, socket.Admit, socket.Routes)
		// Refuse browsers: a page from any site can open a WebSocket to a local
		// socket's port, and none has a reason to.
		local := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if r.Header.Get("Origin") != "" {
				http.Error(w, "browsers can't connect to the server's local socket", http.StatusForbidden)

				return
			}

			handlers[i].ServeHTTP(w, r)
		})
		servers[i] = &http.Server{
			Handler:           local,
			ReadHeaderTimeout: 5 * time.Second,
			IdleTimeout:       idleTimeout,
			ConnContext: func(ctx context.Context, conn net.Conn) context.Context {
				if _, vouched := conn.(owners); vouched {
					return context.WithValue(ctx, ownersKey{}, true)
				}

				return ctx
			},
		}

		go func() { failed <- servers[i].Serve(listeners[i]) }()
	}

	var err error

	select {
	case <-ctx.Done():
	case err = <-failed:
	}

	stop()

	// The WebSockets drain on their own, within drainWithin of the stop, and
	// the plain HTTP requests get as long.
	shutdown, cancel := context.WithTimeout(context.WithoutCancel(ctx), drainWithin)
	defer cancel()

	for _, server := range servers {
		shutdownErr := server.Shutdown(shutdown)
		if errors.Is(shutdownErr, context.DeadlineExceeded) {
			log.Warn("cut off the requests still running", "after", drainWithin)

			shutdownErr = server.Close()
		}

		if shutdownErr != nil && !errors.Is(shutdownErr, http.ErrServerClosed) {
			err = errors.Join(err, shutdownErr)
		}
	}

	for _, handler := range handlers {
		handler.Wait()
	}

	if errors.Is(err, http.ErrServerClosed) {
		return nil
	}

	return err
}

// Handler serves the API over HTTP: the manifest, the control WebSocket and
// whatever routes it is given, each to callers its admission names. Serve
// puts one on each of its sockets; a network listener puts its own gate in
// front of one.
type Handler struct {
	mux   *http.ServeMux
	admit Admit

	connected atomic.Uint64

	// open counts the WebSockets being served. The HTTP server stops
	// waiting for a connection once it is one.
	open sync.WaitGroup
}

// NewHandler makes a handler whose connections end when ctx does, or when
// the context of the HTTP server that took them does. admit is asked once
// per connection, before it is taken.
func NewHandler(ctx context.Context, registry *api.Registry, log *slog.Logger, admit Admit, routes map[string]http.Handler) *Handler {
	h := &Handler{mux: http.NewServeMux(), admit: admit}

	for pattern, handler := range routes {
		h.mux.Handle(pattern, ownersOnly(handler))
	}

	// GET /api/help is the whole manifest. With ?method= it is that one method
	// and the types its schemas name, which is all a caller of it needs.
	h.mux.HandleFunc("GET /api/help", func(w http.ResponseWriter, r *http.Request) {
		var help any = registry.Manifest()

		if name := r.URL.Query().Get("method"); name != "" {
			described, ok := registry.Manifest().Describe(name)
			if !ok {
				http.Error(w, fmt.Sprintf("unknown method %q", name), http.StatusNotFound)

				return
			}

			help = described
		}

		w.Header().Set("Content-Type", "application/json")

		if err := json.MarshalWrite(w, help, json.Deterministic(true)); err != nil {
			log.Warn("write the manifest", "error", err)
		}
	})

	h.mux.HandleFunc("GET /api/control", func(w http.ResponseWriter, r *http.Request) {
		h.open.Add(1)
		defer h.open.Done()

		caller := r.Context().Value(callerKey{}).(api.Caller)

		log := log
		if owner, ok := caller.(api.Owner); ok && owner.Device != nil {
			log = log.With("device", owner.Device.Name, "login", owner.Device.Login)
			log.Info("a device on the tailnet connected")
		}

		conn, err := keepalive.Accept(w, r, &websocket.AcceptOptions{
			CompressionMode:      websocket.CompressionContextTakeover,
			CompressionThreshold: 512,
		}, liveness)
		if err != nil {
			return
		}

		s := &session{
			conn:     conn,
			registry: registry,
			log:      log,
			caller:   caller,
			cancels:  map[callID]context.CancelFunc{},
			drained:  make(chan struct{}),
			cutoff:   make(chan struct{}),
		}

		// The connection also ends with its listener's own context, which
		// is how a listener that goes away takes its connections with it.
		serving, stop := context.WithCancelCause(ctx)
		defer stop(nil)
		defer context.AfterFunc(r.Context(), func() { stop(listenerClosed(r.Context())) })()

		s.serve(ctx, serving)
	})

	return h
}

type callerKey struct{}

// ownersOnly serves a route to the owner. A route reads and writes the
// owner's files and terminals, so a device that only asked to pair gets none.
func ownersOnly(route http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if _, owner := r.Context().Value(callerKey{}).(api.Owner); !owner {
			w.Header().Set("Content-Type", "application/json")
			w.WriteHeader(http.StatusForbidden)

			_ = json.MarshalWrite(w, &api.Error{Code: api.CodeDenied, Message: "Only the server's owner, or a device paired with it, may use " + r.URL.Path + "."})

			return
		}

		route.ServeHTTP(w, r)
	})
}

func (h *Handler) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	caller, err := h.admit(r, h.connected.Add(1))
	if err != nil {
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusForbidden)

		_ = json.MarshalWrite(w, &api.Error{Code: api.CodeDenied, Message: "The server can't tell who is calling, so it refused: " + err.Error()})

		return
	}

	h.mux.ServeHTTP(w, r.WithContext(context.WithValue(r.Context(), callerKey{}, caller)))
}

// listenerClosed is why a listener whose context is listening stopped.
func listenerClosed(listening context.Context) api.ListenerClosed {
	if why, ok := errors.AsType[api.ListenerClosed](context.Cause(listening)); ok {
		return why
	}

	return api.ErrListenerClosed
}

// Wait returns once every WebSocket the handler was serving has ended. Once
// the handler's context has ended, that is within drainWithin, however long
// a call takes to see it.
func (h *Handler) Wait() {
	h.open.Wait()
}

// serve reads frames until the connection ends. The deferred calls run in
// reverse: the requests in progress are canceled, then waited for, and only
// then is the connection dropped, so no request outlives its connection,
// unless it is still running drainWithin after it was canceled.
//
// The session ends with serving, which ends with server or with the listener
// the connection came in on, and its calls are told which.
func (s *session) serve(server, serving context.Context) {
	defer func() { _ = s.conn.CloseNow() }()

	// The largest frame a caller sends is a file for files.write: 8 MiB,
	// which is 11 MiB as base64.
	s.conn.SetReadLimit(16 << 20)

	// Requests run under a context of their own, so that it can say why it
	// ended: a method may treat the server stopping differently from its
	// caller going away.
	ctx, hangUp := context.WithCancelCause(context.WithoutCancel(serving))
	defer hangUp(nil)

	// When the server stops, or the listener does, no more calls start, and
	// the ones in progress are canceled and get to answer before the
	// connection closes.
	stopWatching := context.AfterFunc(serving, func() {
		why := context.Cause(serving)
		if server.Err() != nil {
			why = api.ErrStopping
		}

		s.end(why)
		hangUp(why)
		s.settle()

		_ = s.conn.Close(websocket.StatusGoingAway, why.Error())
	})
	defer stopWatching()

	defer func() {
		s.end(context.Canceled)
		hangUp(nil)
		s.settle()
		s.cut.Stop()
	}()

	slots := map[uint64]string{}

	for {
		msgType, raw, readErr := s.conn.Read(context.Background())
		if readErr != nil {
			return
		}

		if msgType == websocket.MessageBinary {
			tag, binID, method, params, decErr := decodeBinaryClientFrame(raw, slots)
			key := callID{number: binID, binary: true}

			if decErr != nil {
				if !s.malformed(key) {
					return
				}

				s.sendBinary(TagResponse, binID, nil, &api.Error{Code: api.CodeBadRequest, Message: decErr.Error()})

				continue
			}

			if tag == TagCancel {
				s.cancel(key)

				continue
			}

			running, err := s.start(ctx, key, method)
			if refused, ok := errors.AsType[*api.Error](err); ok {
				s.sendBinary(TagResponse, binID, nil, refused)

				continue
			}

			if err != nil {
				_ = s.conn.Close(websocket.StatusPolicyViolation, err.Error())

				return
			}

			s.answer(method, func() { s.answerBinary(running, key, binID, method, params) })

			continue
		}

		var call Request

		if err := json.Unmarshal(raw, &call); err != nil || (call.Type != FrameRequest && call.Type != FrameCancel) {
			if !s.malformed(callID{text: call.ID}) {
				return
			}

			s.sendText(Frame{Type: FrameResponse, ID: call.ID, Error: &api.Error{
				Code:    api.CodeBadRequest,
				Message: `a frame is {"type":"request","id":"…","method":"…","params":{…}} or {"type":"cancel","id":"…"}`,
			}})

			continue
		}

		if call.Type == FrameCancel {
			s.cancel(callID{text: call.ID})

			continue
		}

		running, err := s.start(ctx, callID{text: call.ID}, call.Method)
		if refused, ok := errors.AsType[*api.Error](err); ok {
			s.sendText(Frame{Type: FrameResponse, ID: call.ID, Error: refused})

			continue
		}

		if err != nil {
			_ = s.conn.Close(websocket.StatusPolicyViolation, err.Error())

			return
		}

		s.answer(call.Method, func() { s.answerText(running, call) })
	}
}

var errReused = errors.New("a request id was reused while its request was still running")

// maxInFlight is how many calls a connection may have waiting for their
// answer at once. Each runs on a goroutine of its own.
const maxInFlight = 1024

// answer runs a call. An ordered one waits until the ordered call that
// arrived before it on this connection has been answered, so writes land in
// the order sent; any other runs at once.
func (s *session) answer(method string, run func()) {
	if !s.registry.Ordered(method) {
		go run()

		return
	}

	s.mu.Lock()
	before := s.lastOrdered
	answered := make(chan struct{})
	s.lastOrdered = answered
	s.mu.Unlock()

	go func() {
		defer close(answered)

		if before != nil {
			<-before
		}

		run()
	}()
}

// malformed says whether a frame that couldn't be read may be answered
// under the id it names. A call still running under that id can't be: its
// client would take the refusal for the call's answer and then get a
// second. The connection is closed instead.
func (s *session) malformed(id callID) bool {
	s.mu.Lock()
	_, running := s.cancels[id]
	s.mu.Unlock()

	if running {
		_ = s.conn.Close(websocket.StatusPolicyViolation, "a malformed frame named a request still running")
	}

	return !running
}

// start makes a call of method under id. It answers why it can't: an
// *api.Error to send the caller, or errReused, after which the connection
// can't go on.
func (s *session) start(parent context.Context, id callID, method string) (context.Context, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	if s.ending != nil {
		return nil, &api.Error{Code: api.CodeCanceled, Message: fmt.Sprintf("%s wasn't started because %v", method, s.ending)}
	}

	// A second request under an id that is still running can't be answered:
	// the client couldn't tell which of the two a response belongs to.
	if _, active := s.cancels[id]; active {
		return nil, errReused
	}

	if len(method) > maxMethodName {
		return nil, &api.Error{Code: api.CodeBadRequest, Message: errLongMethod.Error()}
	}

	if s.answering >= maxInFlight {
		return nil, &api.Error{Code: api.CodeConflict, Message: fmt.Sprintf("%s wasn't started: the connection already has %d calls waiting for their answer", method, maxInFlight)}
	}

	running, cancel := context.WithCancel(api.WithConnection(parent, parent))
	s.cancels[id] = cancel
	s.answering++

	return running, nil
}

// end stops calls from starting, for why, and starts the clock on the ones
// in progress. Only the first call counts.
func (s *session) end(why error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	if s.ending != nil {
		return
	}

	s.ending = why

	if s.answering == 0 {
		close(s.drained)
	}

	s.cut = time.AfterFunc(drainWithin, func() {
		close(s.cutoff)

		_ = s.conn.CloseNow()
	})
}

// settle returns once the session has ended and every call has answered,
// or it has been ending for drainWithin and the connection is closed.
func (s *session) settle() {
	select {
	case <-s.drained:
	case <-s.cutoff:
	}
}

func (s *session) cancel(id callID) {
	s.mu.Lock()
	cancel := s.cancels[id]
	s.mu.Unlock()

	if cancel != nil {
		cancel()
	}
}

func (s *session) finish(id callID) {
	s.mu.Lock()
	cancel := s.cancels[id]
	delete(s.cancels, id)
	s.mu.Unlock()

	cancel()
}

func (s *session) doneAnswering() {
	s.mu.Lock()
	s.answering--

	if s.answering == 0 && s.ending != nil {
		close(s.drained)
	}

	s.mu.Unlock()
}

// invoke runs a call. A failure inside the server is logged here, once:
// its caller is told only what the error says, and nothing else records it.
func (s *session) invoke(ctx context.Context, method string, params jsontext.Value, emit func(jsontext.Value) error) (result jsontext.Value, refused *api.Error) {
	began := time.Now()

	defer func() {
		if recovered := recover(); recovered != nil {
			s.log.Error("a method panicked", "method", method, "duration", time.Since(began), "panic", recovered, "stack", string(debug.Stack()))
			result, refused = nil, &api.Error{Code: api.CodeInternal, Message: method + " failed inside the server"}

			return
		}

		switch {
		case refused != nil && refused.Code == api.CodeInternal:
			s.log.Error("a method failed", "method", method, "duration", time.Since(began), "error", refused.Message)
		case refused != nil:
			s.log.Debug("a call was refused", "method", method, "duration", time.Since(began), "code", refused.Code)
		default:
			s.log.Debug("a call", "method", method, "duration", time.Since(began))
		}
	}()

	return s.registry.Call(ctx, s.caller, method, params, emit)
}

func (s *session) answerBinary(ctx context.Context, key callID, id uint64, method string, params jsontext.Value) {
	result, refused := s.invoke(ctx, method, params, func(event jsontext.Value) error {
		return s.writeBinary(TagEvent, id, event, nil)
	})

	// The id is free again before the response goes out, so a client may reuse
	// it as soon as it has read the response.
	s.finish(key)
	s.sendBinary(TagResponse, id, result, refused)
	s.doneAnswering()
}

func (s *session) answerText(ctx context.Context, call Request) {
	result, refused := s.invoke(ctx, call.Method, call.Params, func(event jsontext.Value) error {
		return s.writeText(Frame{Type: FrameEvent, ID: call.ID, Event: event})
	})

	s.finish(callID{text: call.ID})
	s.sendText(Frame{Type: FrameResponse, ID: call.ID, Result: result, Error: refused})
	s.doneAnswering()
}

func (s *session) sendBinary(tag byte, id uint64, payload jsontext.Value, refused *api.Error) {
	if err := s.writeBinary(tag, id, payload, refused); err != nil {
		s.log.Debug("send a binary frame", "id", id, "error", err)

		_ = s.conn.CloseNow()
	}
}

func (s *session) writeBinary(tag byte, id uint64, payload jsontext.Value, refused *api.Error) error {
	bp := wirePool.Get().(*[]byte)
	buf := appendBinaryReply((*bp)[:0], tag, id, payload, refused)

	// A write ends when it stops moving bytes, as liveness.Stall says, not
	// after a time that a large message on a slow link would outlast.
	err := keepalive.Write(context.Background(), s.conn, websocket.MessageBinary, buf)

	if cap(buf) <= 64<<10 {
		*bp = buf
		wirePool.Put(bp)
	}

	return err
}

func (s *session) sendText(message Frame) {
	if err := s.writeText(message); err != nil {
		s.log.Debug("send a frame", "id", message.ID, "error", err)

		_ = s.conn.CloseNow()
	}
}

func (s *session) writeText(message Frame) error {
	encoded, err := json.Marshal(message)
	if err != nil {
		s.log.Error("encode a frame", "id", message.ID, "error", err)

		return err
	}

	return keepalive.Write(context.Background(), s.conn, websocket.MessageText, encoded)
}

func listen(path string, log *slog.Logger) (net.Listener, error) {
	// The store's lock keeps a second server off this home, but not a
	// different program that listens here, such as an older Nyte. Removing a
	// socket that still answers would cut that program off from its clients.
	probe, cancel := context.WithTimeout(context.Background(), 200*time.Millisecond)
	defer cancel()

	if live, err := (&net.Dialer{}).DialContext(probe, "unix", path); err == nil {
		return nil, errors.Join(fmt.Errorf("another process is already listening on %s", path), live.Close())
	}

	if err := os.Remove(path); err != nil && !errors.Is(err, os.ErrNotExist) {
		return nil, err
	}

	listener, err := net.ListenUnix("unix", &net.UnixAddr{Name: path, Net: "unix"})
	if err != nil {
		return nil, fmt.Errorf("listen on %s: %w", path, err)
	}

	if err := os.Chmod(path, 0o600); err != nil {
		return nil, errors.Join(err, listener.Close())
	}

	return ownerOnly{UnixListener: listener, uid: os.Getuid(), log: log}, nil
}

func (l ownerOnly) Accept() (net.Conn, error) {
	for {
		conn, err := l.AcceptUnix()
		if err != nil {
			return nil, err
		}

		var uid uint32

		raw, err := conn.SyscallConn()
		if err == nil {
			var credErr error

			if ctrlErr := raw.Control(func(fd uintptr) { uid, credErr = socketUID(int(fd)) }); ctrlErr != nil {
				err = ctrlErr
			} else {
				err = credErr
			}
		}

		if err == nil && int(uid) == l.uid {
			return owners{conn}, nil
		}

		l.log.Warn("refused a connection from another user", "socket", l.Addr().String(), "peer_uid", uid, "error", err)
		_ = conn.Close()
	}
}

// Client returns an HTTP client whose requests all go to the socket at path,
// whatever host their URL names.
func Client(path string) *http.Client {
	return &http.Client{Transport: &http.Transport{
		DialContext: func(ctx context.Context, _, _ string) (net.Conn, error) {
			return (&net.Dialer{}).DialContext(ctx, "unix", path)
		},
		// Each client is used for one request, so a connection kept for the
		// next would only leak.
		DisableKeepAlives: true,
	}}
}

// Dial opens the control WebSocket on the socket at path.
func Dial(ctx context.Context, path string) (*websocket.Conn, error) {
	conn, _, err := websocket.Dial(ctx, "ws://nyte/api/control", &websocket.DialOptions{
		HTTPClient:           Client(path),
		CompressionMode:      websocket.CompressionContextTakeover,
		CompressionThreshold: 512,
	})
	if err != nil {
		return nil, err
	}

	// The library stops reading at 32 KB unless told otherwise, and a chat's
	// history is larger than that. The server is this machine's own.
	conn.SetReadLimit(-1)

	return conn, nil
}
