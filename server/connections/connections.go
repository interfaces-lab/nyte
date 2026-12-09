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

var liveness = keepalive.Limits{Quiet: 30 * time.Second, Answer: 15 * time.Second, Stall: 10 * time.Second}

var drainWithin = 10 * time.Second

var idleTimeout = 2 * time.Minute

type Socket struct {
	Path   string
	Admit  Admit
	Routes map[string]http.Handler
}

type Admit func(r *http.Request, connection uint64) (api.Caller, error)

func Owner(r *http.Request, _ uint64) (api.Caller, error) {
	if err := ownSocket(r); err != nil {
		return nil, err
	}

	return api.Owner{}, nil
}

func Engine(r *http.Request, connection uint64) (api.Caller, error) {
	if err := ownSocket(r); err != nil {
		return nil, err
	}

	return api.Engine{Connection: connection}, nil
}

type ownersKey struct{}

func ownSocket(r *http.Request) error {
	if r.Context().Value(ownersKey{}) == nil {
		return errors.New("the owner is let in only on their own socket, where the system vouches for them")
	}

	return nil
}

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

	answering int

	ending  error
	drained chan struct{}
	cutoff  chan struct{}
	cut     *time.Timer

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

type Handler struct {
	mux   *http.ServeMux
	admit Admit

	connected atomic.Uint64

	open sync.WaitGroup
}

func NewHandler(ctx context.Context, registry *api.Registry, log *slog.Logger, admit Admit, routes map[string]http.Handler) *Handler {
	h := &Handler{mux: http.NewServeMux(), admit: admit}

	for pattern, handler := range routes {
		h.mux.Handle(pattern, ownersOnly(handler))
	}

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

		serving, stop := context.WithCancelCause(ctx)
		defer stop(nil)
		defer context.AfterFunc(r.Context(), func() { stop(listenerClosed(r.Context())) })()

		s.serve(ctx, serving)
	})

	return h
}

type callerKey struct{}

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

func listenerClosed(listening context.Context) api.ListenerClosedError {
	if why, ok := errors.AsType[api.ListenerClosedError](context.Cause(listening)); ok {
		return why
	}

	return api.ErrListenerClosed
}

func (h *Handler) Wait() {
	h.open.Wait()
}

func (s *session) serve(server, serving context.Context) {
	defer func() { _ = s.conn.CloseNow() }()

	s.conn.SetReadLimit(16 << 20)

	ctx, hangUp := context.WithCancelCause(context.WithoutCancel(serving))
	defer hangUp(nil)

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

const maxInFlight = 1024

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

func (s *session) malformed(id callID) bool {
	s.mu.Lock()
	_, running := s.cancels[id]
	s.mu.Unlock()

	if running {
		_ = s.conn.Close(websocket.StatusPolicyViolation, "a malformed frame named a request still running")
	}

	return !running
}

func (s *session) start(parent context.Context, id callID, method string) (context.Context, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	if s.ending != nil {
		return nil, &api.Error{Code: api.CodeCanceled, Message: fmt.Sprintf("%s wasn't started because %v", method, s.ending)}
	}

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

func Client(path string) *http.Client {
	return &http.Client{Transport: &http.Transport{
		DialContext: func(ctx context.Context, _, _ string) (net.Conn, error) {
			return (&net.Dialer{}).DialContext(ctx, "unix", path)
		},
		DisableKeepAlives: true,
	}}
}

func Dial(ctx context.Context, path string) (*websocket.Conn, error) {
	conn, _, err := websocket.Dial(ctx, "ws://nyte/api/control", &websocket.DialOptions{
		HTTPClient:           Client(path),
		CompressionMode:      websocket.CompressionContextTakeover,
		CompressionThreshold: 512,
	})
	if err != nil {
		return nil, err
	}

	conn.SetReadLimit(-1)

	return conn, nil
}
