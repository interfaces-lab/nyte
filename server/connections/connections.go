// Package connections serves the API on the server's Unix sockets, over a
// WebSocket in text or binary frames, with patches and one DEFLATE stream for
// the clients that ask for them.
package connections

import (
	"bytes"
	"context"
	"encoding/json/jsontext"
	"encoding/json/v2"
	"errors"
	"fmt"
	"log/slog"
	"net"
	"net/http"
	"net/url"
	"os"
	"runtime/debug"
	"strconv"
	"sync"
	"sync/atomic"
	"time"

	"github.com/coder/websocket"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/internal/keepalive"
	"github.com/interfaces-lab/nyte/server/internal/webui"
)

// The Frame types are the type of a text frame: a client's request or cancel,
// the ack that resumes a snapshot stream, and the server's event or response.
// The server sends request frames to a client too, for the calls it makes on
// the services the client serves.
const (
	FrameRequest  = "request"
	FrameCancel   = "cancel"
	FrameAck      = "ack"
	FrameAcks     = "acks"
	FrameEvent    = "event"
	FrameResponse = "response"
)

const maxInFlight = 1024

var (
	liveness     = keepalive.Limits{Quiet: 30 * time.Second, Answer: 15 * time.Second, Stall: 10 * time.Second}
	drainWithin  = 10 * time.Second
	answerWithin = 5 * time.Second
	idleTimeout  = 2 * time.Minute

	errReused        = errors.New("a request id was reused while its request was still running")
	errMalformedText = errors.New(`a frame is {"type":"request","id":"…","method":"…","params":{…}} or {"type":"cancel","id":"…"}, or an event or response frame answering a call the server made`)
)

// Socket is a Unix socket Serve listens on: who Admit lets in, and the HTTP
// routes it serves beside the API.
type Socket struct {
	Path   string
	Admit  Admit
	Routes map[string]http.Handler
}

// Admit names who is calling on a request that opens a connection, which the
// server numbers, or refuses it.
type Admit func(r *http.Request, connection uint64) (api.Caller, error)

// Owner admits the owner, when the system vouches that the peer runs as the
// owner's user.
func Owner(r *http.Request, _ uint64) (api.Caller, error) {
	if err := ownSocket(r); err != nil {
		return nil, err
	}
	return api.Owner{}, nil
}

// Engine admits an engine as the connection it is, when the system vouches
// that the peer runs as the owner's user.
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

// Request is a text frame a client sends: a request, or a cancel of one.
type Request struct {
	Type   string         `json:"type"`
	ID     string         `json:"id"`
	Method string         `json:"method,omitzero"`
	Params jsontext.Value `json:"params,omitzero"`
}

// Frame is a text frame the server sends: an event or the response that ends
// a call.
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

	// deflate, when the client takes TagDeflated, is the connection's DEFLATE
	// stream.
	deflate *stream

	// flowControl turns on once the client sends its first TagAck so binary
	// snapshot streams pause between events until acknowledged.
	flowControl atomic.Bool
	ackMu       sync.Mutex
	acks        map[uint64]chan struct{}

	mu       sync.Mutex
	calls    map[string]*outgoing
	nextCall uint64
}

type outgoing struct {
	frames  []inbound
	arrived chan struct{}
}

// Serve serves registry on each socket until ctx is done or one of them
// fails, then lets the requests still running drain for up to 10 seconds.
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

// Handler serves the API's WebSocket and a socket's routes to the callers its
// Admit lets in.
type Handler struct {
	mux       *http.ServeMux
	admit     Admit
	connected atomic.Uint64
	open      sync.WaitGroup
}

// NewHandler returns a Handler serving registry, and routes to the owner,
// with the web UI at GET / unless routes has one. Its connections end when
// ctx is done.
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
		query := r.URL.Query()
		offer, err := registry.Offer(caller, query["serve"])
		if refused, ok := errors.AsType[*api.Error](err); ok {
			writeAPIError(w, http.StatusBadRequest, refused)
			return
		}

		connLog := log
		owner, ok := caller.(api.Owner)
		device := ok && owner.Device != nil
		if device {
			connLog = log.With("device", owner.Device.Name, "login", owner.Device.Login)
		}

		compression := websocket.CompressionDisabled
		if query.Get("compress") == "1" {
			compression = websocket.CompressionNoContextTakeover
		}
		accepted, err := keepalive.Accept(w, r, &websocket.AcceptOptions{
			// WARNING: iOS's URLSessionWebSocketTask offers permessage-deflate but fails every compressed frame with a protocol error; only opt-in clients set compress=1.
			CompressionMode:      compression,
			CompressionThreshold: 512,
		}, liveness)
		if err != nil {
			if device {
				connLog.Warn("a device on the tailnet couldn't connect", "error", err)
			}
			return
		}
		defer accepted.Close()
		conn := accepted.Conn()
		var ended error
		if device {
			opened := time.Now()
			connLog.Info("a device on the tailnet connected")
			defer func() {
				connLog.Info("a device on the tailnet disconnected", "after", time.Since(opened).Round(time.Millisecond), "why", ended)
			}()
		}

		s := &session{
			conn:     conn,
			registry: registry,
			log:      connLog,
			caller:   caller,
			closed:   make(chan struct{}),
			acks:     map[uint64]chan struct{}{},
			calls:    map[string]*outgoing{},
		}
		if query.Get("deflate") == "1" {
			s.deflate = newStream()
		}
		ended = s.serve(ctx, r.Context(), offer)
	})

	return h
}

// ServeHTTP admits the caller and serves the request as them.
func (h *Handler) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	caller, err := h.admit(r, h.connected.Add(1))
	if err != nil {
		writeAPIError(w, http.StatusForbidden, &api.Error{Code: api.CodeDenied, Message: "The server can't tell who is calling, so it refused: " + err.Error()})
		return
	}
	h.mux.ServeHTTP(w, r.WithContext(context.WithValue(r.Context(), callerKey{}, caller)))
}

// Wait waits until every connection h serves has ended.
func (h *Handler) Wait() { h.open.Wait() }

func writeAPIError(w http.ResponseWriter, status int, err *api.Error) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.MarshalWrite(w, err)
}

// serve answers the session until it ends, and says why it ended.
func (s *session) serve(server, reqCtx context.Context, offer api.Offer) error {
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

	for {
		msgType, message, err := s.conn.Read(context.Background())
		if err != nil {
			return err
		}

		var (
			key  callID
			call inbound
		)
		if msgType == websocket.MessageBinary {
			key, call, err = decodeBinaryClientFrame(message, slots)
		} else {
			err = json.Unmarshal(message, &call)
			if err != nil {
				// WARNING: JSON.stringify writes a lone UTF-16 surrogate as an escape strict decoding refuses, and an answer refused here leaves its call waiting forever, so such a frame is read with U+FFFD in its place.
				mended := jsontext.Value(message)
				if mended.Format(jsontext.AllowInvalidUTF8(true)) == nil {
					err = json.Unmarshal(mended, &call)
				}
			}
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
				const why = "a malformed frame named a request still running"
				_ = s.conn.Close(websocket.StatusPolicyViolation, why)
				return errors.New(why)
			}
			go s.sendResponse(key, nil, &api.Error{Code: api.CodeBadRequest, Message: err.Error()})
			continue
		}
		if call.Type == FrameAcks {
			if err := s.writeBinary([]byte{TagAcks, 0}); err != nil {
				return err
			}
			continue
		}
		if call.Type == FrameAck {
			s.flowControl.Store(true)
			s.ackMu.Lock()
			ack := s.acks[key.number]
			s.ackMu.Unlock()
			if ack != nil {
				select {
				case ack <- struct{}{}:
				default:
				}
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
			go s.sendResponse(key, nil, refused)
			continue
		}
		if err != nil {
			_ = s.conn.Close(websocket.StatusPolicyViolation, err.Error())
			return err
		}

		var before, answered chan struct{}
		if s.registry.Ordered(call.Method) {
			before, answered = lastOrdered, make(chan struct{})
			lastOrdered = answered
		}
		method := call.Method
		patchable := key.binary && (s.registry.Snapshots(method) || s.registry.Repeatable(method))
		var ackCh chan struct{}
		if patchable {
			ackCh = make(chan struct{}, 1)
			s.ackMu.Lock()
			s.acks[key.number] = ackCh
			s.ackMu.Unlock()
		}
		go func() {
			if answered != nil {
				defer close(answered)
			}
			if before != nil {
				<-before
			}
			callCtx := running
			var emit func(jsontext.Value) error
			if !patchable {
				emit = func(event jsontext.Value) error {
					return s.writeReply(key, TagEvent, event, nil)
				}
			} else {
				var last jsontext.Value
				callCtx = api.WithPatchEmitter(running, func(patch jsontext.Value) error {
					return s.writePatch(running, key, &last, ackCh, patch)
				})
				emit = func(event jsontext.Value) error {
					return s.writeEvent(running, key, &last, ackCh, event)
				}
			}
			result, refused := s.invoke(callCtx, method, call.Params, emit)
			if ackCh != nil {
				s.ackMu.Lock()
				delete(s.acks, key.number)
				s.ackMu.Unlock()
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
	}
}

func (s *session) invoke(ctx context.Context, method string, params jsontext.Value, emit func(jsontext.Value) error) (result jsontext.Value, refused *api.Error) {
	began := time.Now()
	defer func() {
		switch recovered := recover(); {
		case recovered != nil:
			s.log.Error("a method panicked", "method", method, "duration", time.Since(began), "panic", recovered, "stack", string(debug.Stack()))
			result, refused = nil, &api.Error{Code: api.CodeInternal, Message: method + " failed inside the server"}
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

func (s *session) sendResponse(id callID, result jsontext.Value, refused *api.Error) {
	if err := s.writeReply(id, TagResponse, result, refused); err != nil {
		s.log.Debug("send a frame", "id", id, "error", err)
		_ = s.conn.CloseNow()
	}
}

// writeEvent sends a binary snapshot stream's event, as a patch on last when
// the patch is clearly smaller.
func (s *session) writeEvent(ctx context.Context, id callID, last *jsontext.Value, ackCh <-chan struct{}, event jsontext.Value) error {
	before := *last
	*last = event
	if len(before) > 0 && len(event) >= patchFrom {
		if patch := api.DiffJSON(before, event); len(patch) < len(event)/4*3 {
			return s.writeAcked(ctx, ackCh, appendBinaryReply(nil, TagPatch, id.number, patch, nil))
		}
	}
	return s.writeAcked(ctx, ackCh, appendBinaryReply(nil, TagEvent, id.number, event, nil))
}

// writePatch sends a pre-computed TagPatch directly and clears last so a later
// full snapshot doesn't diff against stale pre-patch bytes.
func (s *session) writePatch(ctx context.Context, id callID, last *jsontext.Value, ackCh <-chan struct{}, patch jsontext.Value) error {
	*last = nil
	return s.writeAcked(ctx, ackCh, appendBinaryReply(nil, TagPatch, id.number, patch, nil))
}

// writeAcked writes a binary snapshot frame and, when TagAck flow control is
// active on the session, waits for the client to acknowledge it or cancel.
func (s *session) writeAcked(ctx context.Context, ackCh <-chan struct{}, frame []byte) error {
	select {
	case <-ackCh:
	default:
	}
	if err := s.writeBinary(frame); err != nil {
		return err
	}
	if !s.flowControl.Load() {
		return nil
	}
	select {
	case <-ackCh:
		return nil
	case <-ctx.Done():
		return ctx.Err()
	}
}

func (s *session) writeReply(id callID, tag byte, payload jsontext.Value, refused *api.Error) error {
	if id.binary {
		return s.writeBinary(appendBinaryReply(nil, tag, id.number, payload, refused))
	}
	frame := Frame{Type: FrameResponse, ID: id.text, Result: payload, Error: refused}
	if tag == TagEvent {
		frame = Frame{Type: FrameEvent, ID: id.text, Event: payload}
	}
	return s.writeText(frame)
}

// writeBinary sends frame, through the connection's DEFLATE stream when the
// client takes TagDeflated and frame is long enough to gain from it.
func (s *session) writeBinary(frame []byte) error {
	if s.deflate == nil || len(frame) < deflateFrom {
		return keepalive.Write(context.Background(), s.conn, websocket.MessageBinary, frame)
	}
	s.deflate.mu.Lock()
	defer s.deflate.mu.Unlock()
	err := keepalive.Write(context.Background(), s.conn, websocket.MessageBinary, s.deflate.deflate(frame))
	if s.deflate.out.Cap() > maxStreamBuf {
		s.deflate.out = bytes.Buffer{}
	}
	if err != nil {
		// The client's inflater missed what the stream holds now.
		_ = s.conn.CloseNow()
		return err
	}
	return nil
}

func (s *session) writeText(message any) error {
	encoded, err := json.Marshal(message)
	if err != nil {
		s.log.Error("encode a frame", "error", err)
		return err
	}
	return keepalive.Write(context.Background(), s.conn, websocket.MessageText, encoded)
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
	call := &outgoing{arrived: make(chan struct{}, 1)}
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
			frame, call.frames = call.frames[0], call.frames[1:]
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

// listen takes the socket at path, replacing whatever a server before left
// there: the store's lock already keeps a second server from starting.
func listen(path string, log *slog.Logger) (net.Listener, error) {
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

// Client returns an HTTP client that reaches the server's socket at path.
func Client(path string) *http.Client {
	return &http.Client{Transport: &http.Transport{
		DialContext: func(ctx context.Context, _, _ string) (net.Conn, error) {
			return (&net.Dialer{}).DialContext(ctx, "unix", path)
		},
		DisableKeepAlives: true,
	}}
}

// Dial opens the API's WebSocket on the socket at path, serving services to
// the server.
func Dial(ctx context.Context, path string, services ...string) (*websocket.Conn, error) {
	address := "ws://nyte/api/control"
	if len(services) > 0 {
		address += "?" + url.Values{"serve": services}.Encode()
	}
	conn, _, err := websocket.Dial(ctx, address, &websocket.DialOptions{
		HTTPClient: Client(path),
	})
	if err != nil {
		return nil, err
	}
	conn.SetReadLimit(-1)
	return conn, nil
}
