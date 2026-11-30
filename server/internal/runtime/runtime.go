package runtime

import (
	"context"
	"encoding/binary"
	"encoding/json"
	jsonv2 "encoding/json/v2"
	"errors"
	"fmt"
	"log/slog"
	"strconv"
	"sync"
	"sync/atomic"

	"github.com/interfaces-lab/nyte/server/blocks"
	"github.com/interfaces-lab/nyte/server/blocks/plugin"
	"github.com/interfaces-lab/nyte/server/proto"
)

const (
	KindCall   = "call"
	KindFrames = "frames"
	KindBytes  = "bytes"
	KindUpload = "upload"
)

const (
	ipcDescribe    = "describe"
	ipcHello       = "client.hello"
	ipcClose       = "client.close"
	ipcCall        = "call"
	ipcUpload      = "upload"
	ipcOpen        = "stream.open"
	ipcAck         = "stream.ack"
	ipcCancel      = "stream.cancel"
	ipcClientEvent = "client.event"
	ipcStreamData  = "stream.data"
	ipcStreamEnd   = "stream.end"
)

const streamQueue = 4096

type Operation struct {
	Name    string          `json:"name"`
	Kind    string          `json:"kind"`
	Summary string          `json:"summary,omitempty"`
	Local   bool            `json:"local,omitempty"`
	Input   json.RawMessage `json:"input,omitempty"`
	Output  json.RawMessage `json:"output,omitempty"`
}

type describeResult struct {
	Operations []Operation `json:"operations"`
}

type clientParams struct {
	Client string          `json:"client"`
	Hello  json.RawMessage `json:"hello,omitempty"`
}

type callParams struct {
	Client string          `json:"client"`
	Op     string          `json:"op"`
	Input  json.RawMessage `json:"input"`
	Body   []byte          `json:"body,omitempty"`
	Stream string          `json:"stream,omitempty"`
}

type eventParams struct {
	Client string          `json:"client"`
	Frame  json.RawMessage `json:"frame"`
}

type dataParams struct {
	Stream string          `json:"stream"`
	Frame  json.RawMessage `json:"frame,omitempty"`
	Bytes  []byte          `json:"bytes,omitempty"`
	Error  json.RawMessage `json:"error,omitempty"`
}

type openResult struct {
	Meta json.RawMessage `json:"meta,omitempty"`
}

type streamParams struct {
	Stream string `json:"stream"`
}

var emptyJSONObject = json.RawMessage(`{}`)

type Sink func(client string, frame json.RawMessage)

type Runtime struct {
	child      *plugin.Child
	log        *slog.Logger
	info       ServerInfo
	operations []Operation
	byName     map[string]Operation
	sink       atomic.Pointer[Sink]
	nextID     atomic.Uint64

	mu        sync.RWMutex
	streams   map[string]*stream
	processes map[string]*process
}

func Launch(ctx context.Context, log *slog.Logger, info ServerInfo, path string, args ...string) (*Runtime, error) {
	r := &Runtime{
		log: log.With("runtime", path), info: info,
		streams: map[string]*stream{}, processes: map[string]*process{},
	}
	child, err := plugin.Start(ctx, path, args, kernelPeer{r}, r.exited)
	if err != nil {
		return nil, err
	}
	r.child = child
	var described describeResult
	if err := child.Conn.Call(ctx, ipcDescribe, nil, &described); err != nil {
		_ = child.Close()
		return nil, fmt.Errorf("describe runtime %s: %w", path, err)
	}
	r.operations = described.Operations
	r.byName = make(map[string]Operation, len(described.Operations))
	for _, op := range described.Operations {
		switch op.Kind {
		case KindCall, KindFrames, KindBytes, KindUpload:
		default:
			_ = child.Close()
			return nil, fmt.Errorf("runtime operation %s has unknown kind %q", op.Name, op.Kind)
		}
		r.byName[op.Name] = op
	}
	return r, nil
}

func (r *Runtime) Operations() []Operation { return r.operations }

func (r *Runtime) Lookup(name string) (Operation, bool) {
	op, ok := r.byName[name]
	return op, ok
}

func (r *Runtime) SetSink(sink Sink) {
	if sink == nil {
		r.sink.Store(nil)
		return
	}
	r.sink.Store(&sink)
}

func (r *Runtime) Hello(ctx context.Context, client string, hello json.RawMessage) (json.RawMessage, error) {
	var welcome json.RawMessage
	err := r.child.Conn.Call(ctx, ipcHello, clientParams{Client: client, Hello: hello}, &welcome)
	return welcome, err
}

func (r *Runtime) ClientClosed(client string) {
	if err := r.child.Conn.Notify(ipcClose, clientParams{Client: client}); err != nil {
		r.log.Warn("tell runtime a client left", "client", client, "err", err)
	}
}

func (r *Runtime) Call(ctx context.Context, client, op string, input json.RawMessage) (json.RawMessage, error) {
	if nativeFiles[op] == "stat" {
		if output, served, err := r.callNative(ctx, client, op, input); served {
			return output, err
		}
	}
	return r.send(client, op, input)(ctx)
}

// Start begins a client's call and returns the wait for its output. A call the kernel answers is
// sent before Start returns, so calls started one after another reach the kernel in that order.
func (r *Runtime) Start(client, op string, input json.RawMessage) func(context.Context) (json.RawMessage, error) {
	if nativeFiles[op] == "stat" {
		return func(ctx context.Context) (json.RawMessage, error) { return r.Call(ctx, client, op, input) }
	}
	return r.send(client, op, input)
}

func (r *Runtime) send(client, op string, input json.RawMessage) func(context.Context) (json.RawMessage, error) {
	wait, sent := r.child.Conn.Start(ipcCall, callParams{Client: client, Op: op, Input: orEmpty(input)})
	return func(ctx context.Context) (json.RawMessage, error) {
		if sent != nil {
			return nil, sent
		}
		var output json.RawMessage
		err := wait(ctx, &output)
		return output, err
	}
}

func (r *Runtime) Upload(ctx context.Context, client, op string, input json.RawMessage, body []byte) (json.RawMessage, error) {
	var output json.RawMessage
	params := callParams{Client: client, Op: op, Input: orEmpty(input), Body: body}
	err := r.child.Conn.Call(ctx, ipcUpload, params, &output)
	return output, err
}

func (r *Runtime) Open(ctx context.Context, client string, op Operation, input json.RawMessage) (json.RawMessage, blocks.Stream, error) {
	if kind := nativeFiles[op.Name]; kind == "bytes" || kind == "scan" {
		if meta, s, served, err := r.openNative(ctx, client, op, input); served {
			return meta, s, err
		}
	}
	id := "s" + strconv.FormatUint(r.nextID.Add(1), 10)
	s := &stream{
		runtime: r, id: id, frames: op.Kind == KindFrames,
		chunks: make(chan blocks.Chunk, streamQueue), ended: make(chan struct{}),
	}
	r.mu.Lock()
	r.streams[s.id] = s
	r.mu.Unlock()

	var opened openResult
	params := callParams{Client: client, Op: op.Name, Input: orEmpty(input), Stream: s.id}
	if err := r.child.Conn.Call(ctx, ipcOpen, params, &opened); err != nil {
		r.forget(s.id)
		return nil, nil, err
	}
	return opened.Meta, s, nil
}

func (r *Runtime) Close() error { return r.child.Close() }

func (r *Runtime) exited(err error) {
	r.log.Error("runtime ended", "err", err)
	r.mu.Lock()
	streams := r.streams
	r.streams = map[string]*stream{}
	r.mu.Unlock()
	for _, s := range streams {
		s.end(&blocks.StreamFailure{Message: "the runtime ended"})
	}
	r.closeProcesses()
}

func (r *Runtime) notify(m plugin.Message) {
	switch m.Method {
	case ipcClientEvent:
		var params eventParams
		if err := jsonv2.Unmarshal(m.Params, &params); err != nil {
			r.log.Warn("bad runtime event", "err", err)
			return
		}
		if sink := r.sink.Load(); sink != nil {
			(*sink)(params.Client, params.Frame)
		}
	case ipcStreamData, ipcStreamEnd:
		var params dataParams
		if err := jsonv2.Unmarshal(m.Params, &params); err != nil {
			r.log.Warn("bad runtime stream message", "err", err)
			return
		}
		r.mu.RLock()
		s := r.streams[params.Stream]
		r.mu.RUnlock()
		if s == nil {
			return
		}
		if m.Method == ipcStreamData {
			s.push(params)
			return
		}
		r.forget(s.id)
		s.finish(params.Error)
	default:
		r.log.Warn("unknown runtime notification", "method", m.Method)
	}
}

func (r *Runtime) forget(id string) {
	r.mu.Lock()
	defer r.mu.Unlock()
	delete(r.streams, id)
}

type stream struct {
	runtime *Runtime
	id      string
	frames  bool
	chunks  chan blocks.Chunk

	mu     sync.Mutex
	ended  chan struct{}
	err    error
	closed bool
}

func (s *stream) push(params dataParams) {
	chunk := blocks.Chunk{Bytes: params.Bytes}
	if s.frames {
		chunk.Bytes = frameRecord("frame", params.Frame)
	}
	select {
	case s.chunks <- chunk:
	default:
		s.runtime.forget(s.id)
		_ = s.runtime.child.Conn.Notify(ipcCancel, streamParams{Stream: s.id})
		s.end(&blocks.StreamFailure{Message: "the stream's reader fell behind"})
	}
}

func (s *stream) finish(failure json.RawMessage) {
	if len(failure) == 0 {
		s.end(blocks.ErrClosed)
		return
	}
	if s.frames {
		select {
		case s.chunks <- blocks.Chunk{Bytes: frameRecord("error", failure)}:
		default:
		}
		s.end(blocks.ErrClosed)
		return
	}
	var described struct {
		Message string `json:"message"`
	}
	_ = jsonv2.Unmarshal(failure, &described)
	s.end(&blocks.StreamFailure{Message: described.Message})
}

func (s *stream) end(err error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.err != nil {
		return
	}
	s.err = err
	close(s.ended)
}

func (s *stream) Next(ctx context.Context) (blocks.Chunk, error) {
	select {
	case c := <-s.chunks:
		return s.took(c), nil
	default:
	}
	select {
	case c := <-s.chunks:
		return s.took(c), nil
	case <-s.ended:
		select {
		case c := <-s.chunks:
			return s.took(c), nil
		default:
		}
		s.mu.Lock()
		defer s.mu.Unlock()
		return blocks.Chunk{}, s.err
	case <-ctx.Done():
		return blocks.Chunk{}, ctx.Err()
	}
}

func (s *stream) took(c blocks.Chunk) blocks.Chunk {
	if !s.frames {
		_ = s.runtime.child.Conn.Notify(ipcAck, streamParams{Stream: s.id})
	}
	return c
}

func (s *stream) Close() error {
	s.mu.Lock()
	if s.closed {
		s.mu.Unlock()
		return nil
	}
	s.closed = true
	running := s.err == nil
	s.mu.Unlock()
	s.runtime.forget(s.id)
	if running {
		s.end(blocks.ErrClosed)
		return s.runtime.child.Conn.Notify(ipcCancel, streamParams{Stream: s.id})
	}
	return nil
}

var oversizeRecord = json.RawMessage(`"The stream sent a frame too large to deliver."`)

func frameRecord(key string, raw json.RawMessage) []byte {
	bodyLen := 2 + len(key) + 2 + len(raw) + 1
	if bodyLen > plugin.MaxFrame {
		return frameRecord("error", oversizeRecord)
	}
	out := make([]byte, 4+bodyLen)
	binary.LittleEndian.PutUint32(out[:4], uint32(bodyLen))
	i := 4
	out[i] = '{'
	out[i+1] = '"'
	i += 2
	i += copy(out[i:], key)
	out[i] = '"'
	out[i+1] = ':'
	i += 2
	i += copy(out[i:], raw)
	out[i] = '}'
	return out
}

func orEmpty(input json.RawMessage) json.RawMessage {
	if len(input) == 0 {
		return emptyJSONObject
	}
	return input
}

func asRuntimeError(err error) *proto.Error {
	if protoErr, ok := errors.AsType[*proto.Error](err); ok {
		return protoErr
	}
	return proto.NewError(proto.ErrInternal, err.Error())
}
