package connections

import (
	"bytes"
	"context"
	"encoding/json/jsontext"
	"encoding/json/v2"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net"
	"net/http"
	"net/url"
	"os"
	"runtime/debug"
	"slices"
	"strconv"
	"sync"
	"sync/atomic"
	"time"

	"github.com/coder/websocket"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/keepalive"
	"github.com/interfaces-lab/nyte/server/webui"
)

const (
	FrameRequest  = "request"
	FrameCancel   = "cancel"
	FrameEvent    = "event"
	FrameResponse = "response"

	maxInFlight = 1024
)

var (
	liveness     = keepalive.Limits{Quiet: 30 * time.Second, Answer: 15 * time.Second, Stall: 10 * time.Second}
	drainWithin  = 10 * time.Second
	answerWithin = 5 * time.Second
	idleTimeout  = 2 * time.Minute

	errReused        = errors.New("a request id was reused while its request was still running")
	errMalformedText = errors.New(`a frame is {"type":"request","id":"…","method":"…","params":{…}} or {"type":"cancel","id":"…"}, or an event or response frame answering a call the server made`)

	outgoingPool = sync.Pool{New: func() any {
		return &outgoing{arrived: make(chan struct{}, 1), frames: make([]inbound, 0, 2)}
	}}
)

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

type (
	ownersKey struct{}
	callerKey struct{}
	owners    struct{ *net.UnixConn }
)

func ownSocket(r *http.Request) error {
	if r.Context().Value(ownersKey{}) == nil {
		return errors.New("the owner is let in only on their own socket, where the system vouches for them")
	}
	return nil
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

type inbound struct {
	Type   string         `json:"type"`
	ID     string         `json:"id"`
	Method string         `json:"method,omitzero"`
	Params jsontext.Value `json:"params,omitzero"`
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
	closed   chan struct{}

	mu       sync.Mutex
	calls    map[string]*outgoing
	nextCall uint64
}

type outgoing struct {
	frames  []inbound
	arrived chan struct{}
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
		h := NewHandler(ctx, registry, log, socket.Admit, socket.Routes)
		handlers[i] = h
		servers[i] = &http.Server{
			Handler: http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				if r.Header.Get("Origin") != "" {
					http.Error(w, "browsers can't connect to the server's local socket", http.StatusForbidden)
					return
				}
				h.ServeHTTP(w, r)
			}),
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
		if shutdownErr := server.Shutdown(shutdown); errors.Is(shutdownErr, context.DeadlineExceeded) {
			log.Warn("cut off the requests still running", "after", drainWithin)
			err = errors.Join(err, server.Close())
		} else if shutdownErr != nil && !errors.Is(shutdownErr, http.ErrServerClosed) {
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
	mux       *http.ServeMux
	admit     Admit
	connected atomic.Uint64
	open      sync.WaitGroup
}

func NewHandler(ctx context.Context, registry *api.Registry, log *slog.Logger, admit Admit, routes map[string]http.Handler) *Handler {
	h := &Handler{mux: http.NewServeMux(), admit: admit}

	ownerRoute := func(pattern string, route http.Handler) {
		h.mux.HandleFunc(pattern, func(w http.ResponseWriter, r *http.Request) {
			if _, owner := r.Context().Value(callerKey{}).(api.Owner); !owner {
				writeAPIError(w, http.StatusForbidden, &api.Error{Code: api.CodeDenied, Message: "Only the server's owner, or a device paired with it, may use " + r.URL.Path + "."})
				return
			}
			route.ServeHTTP(w, r)
		})
	}
	for pattern, route := range routes {
		ownerRoute(pattern, route)
	}
	if routes["GET /"] == nil && routes["/"] == nil {
		ownerRoute("GET /", webui.Handler())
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
		var services []string
		for _, name := range r.URL.Query()["serve"] {
			if !slices.Contains(services, name) {
				services = append(services, name)
			}
		}
		offer, err := registry.Offer(caller, services)
		if refused, ok := errors.AsType[*api.Error](err); ok {
			writeAPIError(w, http.StatusBadRequest, refused)
			return
		}

		connLog := log
		if owner, ok := caller.(api.Owner); ok && owner.Device != nil {
			connLog = log.With("device", owner.Device.Name, "login", owner.Device.Login)
			connLog.Info("a device on the tailnet connected")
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
			log:      connLog,
			caller:   caller,
			closed:   make(chan struct{}),
			calls:    map[string]*outgoing{},
		}
		s.serve(ctx, r.Context(), offer)
	})

	return h
}

func (h *Handler) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	caller, err := h.admit(r, h.connected.Add(1))
	if err != nil {
		writeAPIError(w, http.StatusForbidden, &api.Error{Code: api.CodeDenied, Message: "The server can't tell who is calling, so it refused: " + err.Error()})
		return
	}
	h.mux.ServeHTTP(w, r.WithContext(context.WithValue(r.Context(), callerKey{}, caller)))
}

func (h *Handler) Wait() { h.open.Wait() }

func writeAPIError(w http.ResponseWriter, status int, err *api.Error) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.MarshalWrite(w, err)
}

func readMessage(conn *websocket.Conn, dst []byte) (websocket.MessageType, []byte, error) {
	kind, r, err := conn.Reader(context.Background())
	if err != nil {
		return 0, dst[:0], err
	}
	buf := dst[:0]
	for {
		if len(buf) == cap(buf) {
			grown := make([]byte, len(buf), max(cap(buf)*2, 512))
			copy(grown, buf)
			buf = grown
		}
		n, readErr := r.Read(buf[len(buf):cap(buf)])
		buf = buf[:len(buf)+n]
		if readErr == io.EOF {
			return kind, buf, nil
		}
		if readErr != nil {
			return 0, buf[:0], readErr
		}
	}
}

func (s *session) serve(server, reqCtx context.Context, offer api.Offer) {
	s.conn.SetReadLimit(16 << 20)
	ctx, hangUp := context.WithCancelCause(offer.Bind(context.WithoutCancel(server), s))
	connCtx := api.WithConnection(ctx, ctx)
	leave := offer.Serve(s)

	cancels := map[callID]context.CancelFunc{}
	var (
		answering  int
		ending     error
		cut        *time.Timer
		settleOnce sync.Once
	)
	settled := make(chan struct{})
	settle := func() { settleOnce.Do(func() { close(settled) }) }

	drain := func(why error) {
		s.mu.Lock()
		if ending == nil {
			ending = why
			if answering == 0 {
				settle()
			} else {
				cut = time.AfterFunc(drainWithin, func() {
					settle()
					_ = s.conn.CloseNow()
				})
			}
		}
		s.mu.Unlock()
		hangUp(why)
		<-settled
	}
	onStop := func(why error) {
		if server.Err() != nil {
			why = api.ErrStopping
		}
		drain(why)
		_ = s.conn.Close(websocket.StatusGoingAway, why.Error())
	}
	stopServer := context.AfterFunc(server, func() { onStop(api.ErrStopping) })
	stopListener := context.AfterFunc(reqCtx, func() {
		if why, ok := errors.AsType[api.ListenerClosedError](context.Cause(reqCtx)); ok {
			onStop(why)
		} else {
			onStop(api.ErrListenerClosed)
		}
	})

	defer func() {
		stopServer()
		stopListener()
		leave()
		s.mu.Lock()
		s.calls = nil
		s.mu.Unlock()
		close(s.closed)
		drain(context.Canceled)
		if cut != nil {
			cut.Stop()
		}
		_ = s.conn.CloseNow()
	}()

	slots := map[uint64]string{}
	var lastOrdered chan struct{}
	readBuf := make([]byte, 0, 512)

	for {
		var (
			msgType websocket.MessageType
			readErr error
		)
		msgType, readBuf, readErr = readMessage(s.conn, readBuf)
		if readErr != nil {
			return
		}

		var (
			key  callID
			call inbound
			err  error
		)
		if msgType == websocket.MessageBinary {
			key, call, err = decodeBinaryClientFrame(readBuf, slots)
		} else {
			err = json.Unmarshal(readBuf, &call)
			if err == nil && (call.Type == FrameEvent || call.Type == FrameResponse) {
				s.mu.Lock()
				if pending := s.calls[call.ID]; pending != nil {
					pending.frames = append(pending.frames, call)
					select {
					case pending.arrived <- struct{}{}:
					default:
					}
				}
				s.mu.Unlock()
				if cap(readBuf) > maxPooledBuf {
					readBuf = make([]byte, 0, 512)
				}
				continue
			}
			key = callID{text: call.ID}
			if err != nil || (call.Type != FrameRequest && call.Type != FrameCancel) {
				err = errMalformedText
			}
		}

		if err != nil {
			s.mu.Lock()
			_, running := cancels[key]
			s.mu.Unlock()
			if running {
				_ = s.conn.Close(websocket.StatusPolicyViolation, "a malformed frame named a request still running")
				return
			}
			s.sendResponse(key, nil, &api.Error{Code: api.CodeBadRequest, Message: err.Error()})
			if cap(readBuf) > maxPooledBuf {
				readBuf = make([]byte, 0, 512)
			}
			continue
		}
		if call.Type == FrameCancel {
			s.mu.Lock()
			cancel := cancels[key]
			s.mu.Unlock()
			if cancel != nil {
				cancel()
			}
			continue
		}

		var (
			running context.Context
			cancel  context.CancelFunc
		)
		s.mu.Lock()
		switch {
		case ending != nil:
			err = &api.Error{Code: api.CodeCanceled, Message: fmt.Sprintf("%s wasn't started because %v", call.Method, ending)}
		case cancels[key] != nil:
			err = errReused
		case len(call.Method) > maxMethodName:
			err = &api.Error{Code: api.CodeBadRequest, Message: errLongMethod.Error()}
		case answering >= maxInFlight:
			err = &api.Error{Code: api.CodeConflict, Message: fmt.Sprintf("%s wasn't started: the connection already has %d calls waiting for their answer", call.Method, maxInFlight)}
		default:
			running, cancel = context.WithCancel(connCtx)
			cancels[key] = cancel
			answering++
		}
		s.mu.Unlock()

		if refused, ok := errors.AsType[*api.Error](err); ok {
			s.sendResponse(key, nil, refused)
			if cap(readBuf) > maxPooledBuf {
				readBuf = make([]byte, 0, 512)
			}
			continue
		}
		if err != nil {
			_ = s.conn.Close(websocket.StatusPolicyViolation, err.Error())
			return
		}

		var paramsBuf *[]byte
		params := call.Params
		if isEmptyParams(params) {
			params = binaryEmptyJSON
		} else if key.binary {
			bp := wirePool.Get().(*[]byte)
			*bp = append((*bp)[:0], params...)
			params = jsontext.Value(*bp)
			paramsBuf = bp
		}

		var before, answered chan struct{}
		if s.registry.Ordered(call.Method) {
			before, answered = lastOrdered, make(chan struct{})
			lastOrdered = answered
		}
		method := call.Method
		go func() {
			if answered != nil {
				defer close(answered)
			}
			if before != nil {
				<-before
			}
			result, refused := s.invoke(running, method, params, func(event jsontext.Value) error {
				return s.writeReply(key, TagEvent, event, nil)
			})
			if paramsBuf != nil && cap(*paramsBuf) <= maxPooledBuf {
				wirePool.Put(paramsBuf)
			}
			s.mu.Lock()
			delete(cancels, key)
			s.mu.Unlock()
			cancel()

			s.sendResponse(key, result, refused)

			s.mu.Lock()
			answering--
			if answering == 0 && ending != nil {
				settle()
			}
			s.mu.Unlock()
		}()

		if cap(readBuf) > maxPooledBuf {
			readBuf = make([]byte, 0, 512)
		}
	}
}

func (s *session) invoke(ctx context.Context, method string, params jsontext.Value, emit func(jsontext.Value) error) (result jsontext.Value, refused *api.Error) {
	var began time.Time
	if s.log.Enabled(ctx, slog.LevelError) {
		began = time.Now()
	}
	defer func() {
		if recovered := recover(); recovered != nil {
			s.log.Error("a method panicked", "method", method, "duration", time.Since(began), "panic", recovered, "stack", string(debug.Stack()))
			result, refused = nil, &api.Error{Code: api.CodeInternal, Message: method + " failed inside the server"}
			return
		}
		if refused != nil && refused.Code == api.CodeInternal {
			if s.log.Enabled(ctx, slog.LevelError) {
				s.log.Error("a method failed", "method", method, "duration", time.Since(began), "error", refused.Message)
			}
			return
		}
		if !s.log.Enabled(ctx, slog.LevelDebug) {
			return
		}
		if refused != nil {
			s.log.Debug("a call was refused", "method", method, "duration", time.Since(began), "code", refused.Code)
		} else {
			s.log.Debug("a call", "method", method, "duration", time.Since(began))
		}
	}()
	return s.registry.Call(ctx, s.caller, method, params, emit)
}

func (s *session) sendResponse(id callID, result jsontext.Value, refused *api.Error) {
	if err := s.writeReply(id, TagResponse, result, refused); err != nil {
		if s.log.Enabled(context.Background(), slog.LevelDebug) {
			s.log.Debug("send a frame", "id", id, "error", err)
		}
		_ = s.conn.CloseNow()
	}
}

func (s *session) writeReply(id callID, tag byte, payload jsontext.Value, refused *api.Error) error {
	if id.binary {
		bp := wirePool.Get().(*[]byte)
		buf := appendBinaryReply((*bp)[:0], tag, id.number, payload, refused)
		err := keepalive.Write(context.Background(), s.conn, websocket.MessageBinary, buf)
		if cap(buf) <= maxPooledBuf {
			*bp = buf
			wirePool.Put(bp)
		}
		return err
	}
	frame := Frame{Type: FrameResponse, ID: id.text, Result: payload, Error: refused}
	if tag == TagEvent {
		frame = Frame{Type: FrameEvent, ID: id.text, Event: payload}
	}
	return s.writeText(frame)
}

func (s *session) writeText(message any) error {
	buf := textPool.Get().(*bytes.Buffer)
	buf.Reset()
	err := json.MarshalWrite(buf, message)
	if err != nil {
		if buf.Cap() <= maxPooledBuf {
			textPool.Put(buf)
		}
		s.log.Error("encode a frame", "error", err)
		return err
	}
	err = keepalive.Write(context.Background(), s.conn, websocket.MessageText, buf.Bytes())
	if buf.Cap() <= maxPooledBuf {
		textPool.Put(buf)
	}
	return err
}

func (s *session) Answer(ctx context.Context, method string, params jsontext.Value, emit func(jsontext.Value) error) (jsontext.Value, error) {
	s.mu.Lock()
	if s.calls == nil {
		s.mu.Unlock()
		return nil, fmt.Errorf("%s: %w", method, api.ErrAnswererGone)
	}
	if err := ctx.Err(); err != nil {
		s.mu.Unlock()
		return nil, err
	}
	s.nextCall++
	id := strconv.FormatUint(s.nextCall, 10)
	call := outgoingPool.Get().(*outgoing)
	s.calls[id] = call
	s.mu.Unlock()

	var timer *time.Timer
	defer func() {
		if timer != nil {
			timer.Stop()
		}
		s.mu.Lock()
		delete(s.calls, id)
		s.mu.Unlock()
		clear(call.frames)
		call.frames = call.frames[:0]
		select {
		case <-call.arrived:
		default:
		}
		if cap(call.frames) <= 16 {
			outgoingPool.Put(call)
		}
	}()

	if err := s.writeText(Request{Type: FrameRequest, ID: id, Method: method, Params: params}); err != nil {
		return nil, fmt.Errorf("%s: %w", method, api.ErrAnswererGone)
	}

	var (
		why       error
		wasClosed bool
		grace     <-chan time.Time
	)
	waitDone := ctx.Done()

	for {
		var frame inbound
		s.mu.Lock()
		if len(call.frames) > 0 {
			frame = call.frames[0]
			if len(call.frames) == 1 {
				call.frames[0] = inbound{}
				call.frames = call.frames[:0]
			} else {
				copy(call.frames, call.frames[1:])
				call.frames[len(call.frames)-1] = inbound{}
				call.frames = call.frames[:len(call.frames)-1]
			}
		}
		s.mu.Unlock()

		var err error
		switch frame.Type {
		case "":
			if wasClosed {
				return nil, fmt.Errorf("%s: %w", method, api.ErrAnswererGone)
			}
			select {
			case <-call.arrived:
				continue
			case <-s.closed:
				wasClosed = true
				continue
			case <-waitDone:
				err = ctx.Err()
			case <-grace:
				return nil, fmt.Errorf("%s: %w", method, api.ErrUnanswered)
			}
		case FrameEvent:
			if why != nil || emit == nil {
				continue
			}
			if err = emit(frame.Event); err == nil {
				continue
			}
		}

		switch {
		case err != nil:
			why, waitDone = err, nil
			_ = s.writeText(Request{Type: FrameCancel, ID: id})
			timer = time.NewTimer(answerWithin)
			grace = timer.C
		case frame.Error != nil && why != nil:
			return nil, why
		case frame.Error != nil:
			return nil, frame.Error
		case len(frame.Result) == 0:
			return binaryEmptyJSON, nil
		default:
			return frame.Result, nil
		}
	}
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
			err = errors.Join(raw.Control(func(fd uintptr) { uid, credErr = socketUID(int(fd)) }), credErr)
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

func Dial(ctx context.Context, path string, services ...string) (*websocket.Conn, error) {
	address := "ws://nyte/api/control"
	if len(services) > 0 {
		address += "?" + url.Values{"serve": services}.Encode()
	}
	conn, _, err := websocket.Dial(ctx, address, &websocket.DialOptions{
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
