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
	"strconv"
	"sync"
	"sync/atomic"
	"time"

	"github.com/coder/websocket"

	"github.com/interfaces-lab/nyte/server/api"
)

const (
	FrameRequest  = "request"
	FrameCancel   = "cancel"
	FrameEvent    = "event"
	FrameResponse = "response"
)

// Socket is one Unix socket and who its callers are. Caller is asked once per
// connection, with a number no other connection has. Routes are what the
// socket serves over plain HTTP beside the API, by net/http pattern.
type Socket struct {
	Path   string
	Caller func(connection uint64) api.Caller
	Routes map[string]http.Handler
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

type session struct {
	conn     *websocket.Conn
	registry *api.Registry
	log      *slog.Logger
	caller   api.Caller

	mu      sync.Mutex
	cancels map[string]context.CancelFunc

	// answering counts the requests that haven't sent their response yet. It
	// outlasts a request's entry in cancels, which is dropped just before the
	// response goes out.
	answering int
	idle      *sync.Cond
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
		handlers[i] = NewHandler(ctx, registry, log, socket.Caller, socket.Routes)
		// Refuse browsers: a page from any site can open a WebSocket to a local
		// socket's port, and none has a reason to.
		local := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if r.Header.Get("Origin") != "" {
				http.Error(w, "browsers can't connect to the server's local socket", http.StatusForbidden)

				return
			}

			handlers[i].ServeHTTP(w, r)
		})
		servers[i] = &http.Server{Handler: local, ReadHeaderTimeout: 5 * time.Second}

		go func() { failed <- servers[i].Serve(listeners[i]) }()
	}

	var err error

	select {
	case <-ctx.Done():
	case err = <-failed:
	}

	stop()

	shutdown, cancel := context.WithTimeout(context.WithoutCancel(ctx), 10*time.Second)
	defer cancel()

	for _, server := range servers {
		if shutdownErr := server.Shutdown(shutdown); !errors.Is(shutdownErr, http.ErrServerClosed) {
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

// Handler serves the API over HTTP to callers a listener has already let
// in: the manifest, the control WebSocket and whatever routes it is given.
// Who may connect is the listener's business. Serve puts one on each of its
// sockets; a network listener puts its own admission in front of one.
type Handler struct {
	mux *http.ServeMux

	// open counts the WebSockets being served. The HTTP server stops
	// waiting for a connection once it is one.
	open sync.WaitGroup
}

// NewHandler makes a handler whose connections end when ctx does, or when
// the context of the HTTP server that took them does. caller is asked once
// per connection, with a number no other connection of the handler has.
func NewHandler(ctx context.Context, registry *api.Registry, log *slog.Logger, caller func(connection uint64) api.Caller, routes map[string]http.Handler) *Handler {
	h := &Handler{mux: http.NewServeMux()}

	for pattern, handler := range routes {
		h.mux.Handle(pattern, handler)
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

	var connected atomic.Uint64

	h.mux.HandleFunc("GET /api/control", func(w http.ResponseWriter, r *http.Request) {
		h.open.Add(1)
		defer h.open.Done()

		conn, err := websocket.Accept(w, r, &websocket.AcceptOptions{
			CompressionMode:      websocket.CompressionContextTakeover,
			CompressionThreshold: 512,
		})
		if err != nil {
			return
		}

		s := &session{conn: conn, registry: registry, log: log, caller: caller(connected.Add(1)), cancels: map[string]context.CancelFunc{}}
		s.idle = sync.NewCond(&s.mu)

		// The connection also ends with its listener's own context, which
		// is how a listener that goes away takes its connections with it.
		serving, stop := context.WithCancel(ctx)
		defer stop()
		defer context.AfterFunc(r.Context(), stop)()

		s.serve(serving)
	})

	return h
}

func (h *Handler) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	h.mux.ServeHTTP(w, r)
}

// Wait returns once every WebSocket the handler was serving has ended.
func (h *Handler) Wait() {
	h.open.Wait()
}

// serve reads frames until the connection ends. The deferred calls run in
// reverse: the requests in progress are canceled, then waited for, and only
// then is the connection dropped, so no request outlives its connection.
func (s *session) serve(server context.Context) {
	defer func() { _ = s.conn.CloseNow() }()

	// The largest frame a caller sends is a file for files.write: 8 MiB,
	// which is 11 MiB as base64.
	s.conn.SetReadLimit(16 << 20)

	var calls sync.WaitGroup
	defer calls.Wait()

	// Requests run under a context of their own, so that it can say why it
	// ended: a method may treat the server stopping differently from its
	// caller going away.
	ctx, hangUp := context.WithCancelCause(context.WithoutCancel(server))
	defer hangUp(nil)

	// When the server stops, the requests in progress are canceled and get to
	// answer before the connection closes.
	stopWatching := context.AfterFunc(server, func() {
		hangUp(api.ErrStopping)

		s.mu.Lock()
		for s.answering > 0 {
			s.idle.Wait()
		}
		s.mu.Unlock()

		_ = s.conn.Close(websocket.StatusGoingAway, "the server is stopping")
	})
	defer stopWatching()

	slots := map[uint64]string{}

	for {
		msgType, raw, err := s.conn.Read(context.Background())
		if err != nil {
			return
		}

		if msgType == websocket.MessageBinary {
			tag, binID, method, params, decErr := decodeBinaryClientFrame(raw, slots)
			if decErr != nil {
				s.sendBinary(TagResponse, binID, nil, &api.Error{Code: api.CodeBadRequest, Message: decErr.Error()})

				continue
			}

			key := "b:" + strconv.FormatUint(binID, 10)

			if tag == TagCancel {
				s.cancel(key)

				continue
			}

			running, ok := s.start(ctx, key)
			if !ok {
				_ = s.conn.Close(websocket.StatusPolicyViolation, "a request id was reused while its request was still running")

				return
			}

			calls.Go(func() { s.answerBinary(running, key, binID, method, params) })

			continue
		}

		var call Request

		if err := json.Unmarshal(raw, &call); err != nil || (call.Type != FrameRequest && call.Type != FrameCancel) {
			s.sendText(Frame{Type: FrameResponse, ID: call.ID, Error: &api.Error{
				Code:    api.CodeBadRequest,
				Message: `a frame is {"type":"request","id":"…","method":"…","params":{…}} or {"type":"cancel","id":"…"}`,
			}})

			continue
		}

		if call.Type == FrameCancel {
			s.cancel(call.ID)

			continue
		}

		running, ok := s.start(ctx, call.ID)
		if !ok {
			_ = s.conn.Close(websocket.StatusPolicyViolation, "a request id was reused while its request was still running")

			return
		}

		calls.Go(func() { s.answerText(running, call) })
	}
}

func (s *session) start(parent context.Context, id string) (context.Context, bool) {
	running, cancel := context.WithCancel(parent)

	s.mu.Lock()
	defer s.mu.Unlock()

	// A second request under an id that is still running can't be answered:
	// the client couldn't tell which of the two a response belongs to.
	if _, active := s.cancels[id]; active {
		cancel()

		return nil, false
	}

	s.cancels[id] = cancel
	s.answering++

	return running, true
}

func (s *session) cancel(id string) {
	s.mu.Lock()
	cancel := s.cancels[id]
	s.mu.Unlock()

	if cancel != nil {
		cancel()
	}
}

func (s *session) finish(id string) {
	s.mu.Lock()
	cancel := s.cancels[id]
	delete(s.cancels, id)
	s.mu.Unlock()

	cancel()
}

func (s *session) doneAnswering() {
	s.mu.Lock()
	s.answering--
	s.idle.Broadcast()
	s.mu.Unlock()
}

func (s *session) invoke(ctx context.Context, method string, params jsontext.Value, emit func(jsontext.Value) error) (result jsontext.Value, refused *api.Error) {
	defer func() {
		if recovered := recover(); recovered != nil {
			s.log.Error("a method panicked", "method", method, "panic", recovered, "stack", string(debug.Stack()))
			result, refused = nil, &api.Error{Code: api.CodeInternal, Message: method + " failed inside the server"}
		}
	}()

	return s.registry.Call(ctx, s.caller, method, params, emit)
}

func (s *session) answerBinary(ctx context.Context, key string, id uint64, method string, params jsontext.Value) {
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

	s.finish(call.ID)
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

	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	err := s.conn.Write(ctx, websocket.MessageBinary, buf)
	cancel()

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

	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()

	return s.conn.Write(ctx, websocket.MessageText, encoded)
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
			return conn, nil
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
