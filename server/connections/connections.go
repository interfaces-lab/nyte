// Package connections serves the API on the server's Unix sockets.
//
// A client opens a WebSocket on /api/control and sends request and cancel
// frames. Each request gets event frames, if its method streams, and then
// exactly one response frame. Only the user who runs the server may connect.
package connections

import (
	"context"
	"encoding/json/jsontext"
	"encoding/json/v2"
	"errors"
	"fmt"
	"log/slog"
	"math"
	"net"
	"net/http"
	"os"
	"runtime/debug"
	"sync"
	"sync/atomic"
	"time"

	"github.com/coder/websocket"

	"github.com/interfaces-lab/nyte/server/api"
)

const (
	frameRequest  = "request"
	frameCancel   = "cancel"
	frameEvent    = "event"
	frameResponse = "response"
)

// Socket is one Unix socket and who its callers are. Caller is asked once per
// connection, with a number no other connection has.
type Socket struct {
	Path   string
	Caller func(connection uint64) api.Caller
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

	uid uint32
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
			return errors.Join(err, closeAll(listeners))
		}

		listeners = append(listeners, listener)
	}

	var open sync.WaitGroup

	var connected atomic.Uint64

	failed := make(chan error, len(sockets))
	servers := make([]*http.Server, len(sockets))

	for i, socket := range sockets {
		servers[i] = &http.Server{Handler: routes(ctx, registry, log, socket.Caller, &connected, &open), ReadHeaderTimeout: 5 * time.Second}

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

	open.Wait()

	if errors.Is(err, http.ErrServerClosed) {
		return nil
	}

	return err
}

func routes(ctx context.Context, registry *api.Registry, log *slog.Logger, caller func(uint64) api.Caller, connected *atomic.Uint64, open *sync.WaitGroup) http.Handler {
	mux := http.NewServeMux()

	mux.HandleFunc("GET /api/help", func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "application/json")

		if err := json.MarshalWrite(w, registry.Manifest()); err != nil {
			log.Warn("write the manifest", "error", err)
		}
	})

	mux.HandleFunc("GET /api/control", func(w http.ResponseWriter, r *http.Request) {
		// Counted before the upgrade: once it is a WebSocket the HTTP server no
		// longer waits for this handler, and Serve must.
		open.Add(1)
		defer open.Done()

		conn, err := websocket.Accept(w, r, nil)
		if err != nil {
			return
		}

		s := &session{conn: conn, registry: registry, log: log, caller: caller(connected.Add(1)), cancels: map[string]context.CancelFunc{}}
		s.idle = sync.NewCond(&s.mu)

		s.serve(ctx)
	})

	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Origin") != "" {
			http.Error(w, "browsers can't connect to the server's local socket", http.StatusForbidden)

			return
		}

		mux.ServeHTTP(w, r)
	})
}

// serve reads frames until the connection ends. The deferred calls run in
// reverse: the requests in progress are canceled, then waited for, and only
// then is the connection dropped, so no request outlives its connection.
func (s *session) serve(server context.Context) {
	defer func() { _ = s.conn.CloseNow() }()

	s.conn.SetReadLimit(1 << 20)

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
		s.waitUntilIdle()

		_ = s.conn.Close(websocket.StatusGoingAway, "the server is stopping")
	})
	defer stopWatching()

	for {
		_, frame, err := s.conn.Read(context.Background())
		if err != nil {
			return
		}

		var call Request

		if err := json.Unmarshal(frame, &call); err != nil || (call.Type != frameRequest && call.Type != frameCancel) {
			s.send(Frame{Type: frameResponse, ID: call.ID, Error: &api.Error{
				Code:    api.CodeBadRequest,
				Message: `a frame is {"type":"request","id":"…","method":"…","params":{…}} or {"type":"cancel","id":"…"}`,
			}})

			continue
		}

		if call.Type == frameCancel {
			s.cancel(call.ID)

			continue
		}

		running, cancel := context.WithCancel(ctx)

		// A second request under an id that is still running can't be answered:
		// the client couldn't tell which of the two a response belongs to.
		if !s.begin(call.ID, cancel) {
			cancel()
			_ = s.conn.Close(websocket.StatusPolicyViolation, "a request id was reused while its request was still running")

			return
		}

		calls.Go(func() { s.answer(running, call) })
	}
}

func (s *session) answer(ctx context.Context, call Request) {
	response := s.call(ctx, call)

	// The id is free again before the response goes out, so a client may reuse
	// it as soon as it has read the response.
	s.end(call.ID)
	s.send(response)
	s.answered()
}

func (s *session) call(ctx context.Context, call Request) (response Frame) {
	defer func() {
		if recovered := recover(); recovered != nil {
			s.log.Error("a method panicked", "method", call.Method, "panic", recovered, "stack", string(debug.Stack()))
			response = Frame{Type: frameResponse, ID: call.ID, Error: &api.Error{Code: api.CodeInternal, Message: call.Method + " failed inside the server"}}
		}
	}()

	result, err := s.registry.Call(ctx, s.caller, call.Method, call.Params, func(event jsontext.Value) error {
		return s.write(Frame{Type: frameEvent, ID: call.ID, Event: event})
	})
	if err == nil {
		return Frame{Type: frameResponse, ID: call.ID, Result: result}
	}

	failure, ok := errors.AsType[*api.Error](err)
	if !ok {
		failure = &api.Error{Code: api.CodeInternal, Message: err.Error()}
	}

	return Frame{Type: frameResponse, ID: call.ID, Error: failure}
}

func (s *session) begin(id string, cancel context.CancelFunc) bool {
	s.mu.Lock()
	defer s.mu.Unlock()

	if _, running := s.cancels[id]; running {
		return false
	}

	s.cancels[id] = cancel
	s.answering++

	return true
}

// cancel asks a running request to stop. The request keeps its id until it
// answers, so a new request can't take the id and be ended by the old one.
func (s *session) cancel(id string) {
	s.mu.Lock()
	cancel := s.cancels[id]
	s.mu.Unlock()

	if cancel != nil {
		cancel()
	}
}

func (s *session) end(id string) {
	s.mu.Lock()
	cancel := s.cancels[id]
	delete(s.cancels, id)
	s.mu.Unlock()

	cancel()
}

func (s *session) answered() {
	s.mu.Lock()
	defer s.mu.Unlock()

	s.answering--
	s.idle.Broadcast()
}

// waitUntilIdle returns once every request has sent its response.
func (s *session) waitUntilIdle() {
	s.mu.Lock()
	defer s.mu.Unlock()

	for s.answering > 0 {
		s.idle.Wait()
	}
}

// send writes a response. A client that never gets one would wait forever, so
// a response that can't be written ends the connection instead.
func (s *session) send(message Frame) {
	if err := s.write(message); err != nil {
		s.log.Debug("send a frame", "id", message.ID, "error", err)

		_ = s.conn.CloseNow()
	}
}

func (s *session) write(message Frame) error {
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
	probe, cancel := context.WithTimeout(context.Background(), 200*time.Millisecond)
	defer cancel()

	if live, dialErr := (&net.Dialer{}).DialContext(probe, "unix", path); dialErr == nil {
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

	uid := os.Getuid()

	if uid < 0 || uid > math.MaxUint32 {
		return nil, errors.Join(errors.New("this operating system has no user IDs to check peers against"), listener.Close())
	}

	return ownerOnly{UnixListener: listener, uid: uint32(uid), log: log}, nil
}

func (l ownerOnly) Accept() (net.Conn, error) {
	for {
		conn, err := l.AcceptUnix()
		if err != nil {
			return nil, err
		}

		uid, err := peerUID(conn)
		if err == nil && uid == l.uid {
			return conn, nil
		}

		l.log.Warn("refused a connection from another user", "socket", l.Addr().String(), "peer_uid", uid, "error", err)
		_ = conn.Close()
	}
}

func closeAll(listeners []net.Listener) error {
	var err error

	for _, listener := range listeners {
		err = errors.Join(err, listener.Close())
	}

	return err
}
