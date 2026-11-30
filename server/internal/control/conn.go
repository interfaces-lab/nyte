package control

import (
	"context"
	"encoding/json"
	"encoding/json/jsontext"
	jsonv2 "encoding/json/v2"
	"errors"
	"strconv"
	"sync"
	"time"
	"unicode/utf8"

	"github.com/coder/websocket"

	"github.com/interfaces-lab/nyte/server/proto"
)

const (
	writeLimit   = 10 * time.Second
	orderedQueue = 64
)

var v1CompatMarshalOpts = jsonv2.JoinOptions(
	json.OmitEmptyWithLegacySemantics(true),
	jsonv2.FormatNilSliceAsNull(true),
	jsonv2.FormatNilMapAsNull(true),
)

type orderedCall struct {
	req    proto.Request
	cursor uint64
}

type conn struct {
	ws     *websocket.Conn
	client *client

	mu      sync.Mutex
	seq     uint64
	queue   [][]byte
	queued  int
	closing bool
	wake    chan struct{}
}

func newConn(ws *websocket.Conn) *conn {
	return &conn{ws: ws, wake: make(chan struct{}, 1)}
}

func (cn *conn) run(ctx context.Context, s *Server) bool {
	defer cn.ws.Close(websocket.StatusGoingAway, "")
	ctx, cancel := context.WithCancel(ctx)
	defer cancel()
	go func() {
		if cn.writeLoop(ctx) != nil {
			cn.close(websocket.StatusGoingAway, "write failed")
		}
	}()
	ordered := make(chan orderedCall, orderedQueue)
	defer close(ordered)
	go func() {
		for item := range ordered {
			payload, err := s.call(ctx, cn.client, item.req)
			cn.respond(item.req.ID, item.cursor, payload, err)
		}
	}()

	for {
		kind, b, err := cn.ws.Read(ctx)
		if err != nil {
			cn.mu.Lock()
			closing := cn.closing
			cn.closing = true
			cn.queue = nil
			cn.mu.Unlock()
			return !closing && websocket.CloseStatus(err) == websocket.StatusNormalClosure
		}
		var req proto.Request
		if kind != websocket.MessageText || jsonv2.Unmarshal(b, &req) != nil || req.Type != proto.TypeRequest || req.ID == "" {
			cn.respond(req.ID, cn.cursor(), nil, proto.NewError(proto.ErrBadRequest, "expected a request with an id"))
			continue
		}
		cursor := cn.cursor()
		if !proto.Ordered(req.Method) {
			wait := s.start(ctx, cn.client, req)
			go func(id string, cur uint64) {
				payload, callErr := wait()
				cn.respond(id, cur, payload, callErr)
			}(req.ID, cursor)
			continue
		}
		select {
		case ordered <- orderedCall{req: req, cursor: cursor}:
		case <-ctx.Done():
			return false
		}
	}
}

func (cn *conn) writeLoop(ctx context.Context) error {
	var batch [][]byte
	for {
		cn.mu.Lock()
		batch, cn.queue = cn.queue, batch[:0]
		cn.queued = 0
		cn.mu.Unlock()
		for _, message := range batch {
			if err := cn.write(ctx, message); err != nil {
				return err
			}
		}
		clear(batch)
		select {
		case <-cn.wake:
		case <-ctx.Done():
			return nil
		}
	}
}

func (cn *conn) write(ctx context.Context, message []byte) error {
	if len(message) <= proto.MaxControlMessage {
		return cn.writeFrame(ctx, message)
	}
	piece := make([]byte, 0, proto.MaxControlMessage)
	for len(message) > 0 {
		n := min(len(message), fragmentText)
		if n < len(message) {
			for i := n; i > n-utf8.UTFMax; i-- {
				if utf8.RuneStart(message[i]) {
					n = i
					break
				}
			}
		}
		piece = append(piece[:0], fragmentHead...)
		piece, _ = jsontext.AppendQuote(piece, message[:n])
		if n == len(message) {
			piece = append(piece, fragmentLast...)
		} else {
			piece = append(piece, fragmentMore...)
		}
		if err := cn.writeFrame(ctx, piece); err != nil {
			return err
		}
		message = message[n:]
	}
	return nil
}

func (cn *conn) writeFrame(ctx context.Context, frame []byte) error {
	writeCtx, cancel := context.WithTimeout(ctx, writeLimit)
	defer cancel()
	return cn.ws.Write(writeCtx, websocket.MessageText, frame)
}

const (
	fragmentHead = `{"type":"fragment","text":`
	fragmentLast = `,"last":true}`
	fragmentMore = `,"last":false}`
	fragmentText = (proto.MaxControlMessage - len(fragmentHead) - len(fragmentMore) - len(`""`)) / 2
)

func (cn *conn) cursor() uint64 {
	cn.mu.Lock()
	defer cn.mu.Unlock()
	return cn.seq
}

func (cn *conn) event(event proto.SessionEvent) {
	cn.mu.Lock()
	defer cn.mu.Unlock()
	if cn.closing {
		return
	}
	cn.seq++
	cn.enqueueLocked(encodeSessionEvent(cn.seq, event))
}

const (
	eventHead     = `{"type":"event","seq":`
	eventSession  = `,"payload":{"session":`
	eventKind     = `,"event":{"kind":`
	eventRevision = `,"revision":`
	eventBlock    = `,"block":`
	eventCreator  = `,"creator":`
	eventName     = `,"name":`
	eventData     = `,"data":`
	eventTail     = `}}}`

	maxUintDigits = 20
	eventOverhead = len(eventHead) + len(eventSession) + len(eventKind) + len(eventRevision) +
		len(eventBlock) + len(eventCreator) + len(eventName) + len(eventData) + len(eventTail) +
		2*maxUintDigits + 5*2
)

func encodeSessionEvent(seq uint64, ev proto.SessionEvent) []byte {
	body := ev.Event
	b := make([]byte, 0, eventOverhead+len(ev.Session)+len(body.Kind)+len(body.Block)+len(body.Creator)+len(body.Name)+len(body.Data))
	b = append(b, eventHead...)
	b = strconv.AppendUint(b, seq, 10)
	b = append(b, eventSession...)
	b, _ = jsontext.AppendQuote(b, ev.Session)
	b = append(b, eventKind...)
	b, _ = jsontext.AppendQuote(b, body.Kind)
	if body.Revision != 0 {
		b = append(b, eventRevision...)
		b = strconv.AppendUint(b, body.Revision, 10)
	}
	if body.Block != "" {
		b = append(b, eventBlock...)
		b, _ = jsontext.AppendQuote(b, body.Block)
	}
	if body.Creator != "" {
		b = append(b, eventCreator...)
		b, _ = jsontext.AppendQuote(b, body.Creator)
	}
	if body.Name != "" {
		b = append(b, eventName...)
		b, _ = jsontext.AppendQuote(b, body.Name)
	}
	if len(body.Data) > 0 {
		b = append(b, eventData...)
		b = append(b, body.Data...)
	}
	return append(b, eventTail...)
}

func (cn *conn) runtimeEvent(frame json.RawMessage) {
	if !frame.IsValid(jsontext.AllowDuplicateNames(true)) {
		return
	}
	cn.mu.Lock()
	defer cn.mu.Unlock()
	if cn.closing {
		return
	}
	cn.seq++
	cn.enqueueLocked(frameEvent(cn.seq, `"runtime":`, frame))
}

func (cn *conn) tailscaleEvent(status []byte) {
	cn.mu.Lock()
	defer cn.mu.Unlock()
	if cn.closing {
		return
	}
	cn.seq++
	cn.enqueueLocked(frameEvent(cn.seq, `"tailscale":`, status))
}

func frameEvent(seq uint64, field string, body []byte) []byte {
	b := make([]byte, 0, 32+len(field)+len(body))
	b = append(b, `{"type":"event","seq":`...)
	b = strconv.AppendUint(b, seq, 10)
	b = append(b, ',')
	b = append(b, field...)
	b = append(b, body...)
	return append(b, '}')
}

func (cn *conn) respond(id string, cursor uint64, payload any, err error) {
	cn.enqueue(encodeResponse(id, cursor, payload, err))
}

const responseOverhead = len(`{"type":"response","id":"","seq":,"payload":}`) + maxUintDigits

func encodeResponse(id string, cursor uint64, payload any, err error) []byte {
	if err != nil {
		e := asProtoError(err)
		b := make([]byte, 0, responseOverhead+len(id)+len(`,"error":{"code":"","message":"","detail":}`)+len(e.Code)+len(e.Message)+len(e.Detail))
		b = appendResponseHead(b, id, cursor)
		b = append(b, `,"error":`...)
		b = appendProtoError(b, e)
		return append(b, '}')
	}
	switch v := payload.(type) {
	case nil:
		return append(appendResponseHead(make([]byte, 0, responseOverhead+len(id)), id, cursor), '}')
	case proto.Empty, *proto.Empty:
		return append(appendResponseHead(make([]byte, 0, responseOverhead+len(id)+2), id, cursor), `,"payload":{}}`...)
	case json.RawMessage:
		return encodeRawResponse(id, cursor, v)
	case *json.RawMessage:
		if v == nil {
			return encodeRawResponse(id, cursor, nil)
		}
		return encodeRawResponse(id, cursor, *v)
	}
	return encodeMarshaledResponse(id, cursor, payload)
}

func encodeRawResponse(id string, cursor uint64, raw json.RawMessage) []byte {
	if len(raw) > 0 && !raw.IsValid(jsontext.AllowDuplicateNames(true)) {
		return encodeResponse(id, cursor, nil, proto.NewError(proto.ErrInternal, "invalid json payload"))
	}
	b := make([]byte, 0, responseOverhead+len(id)+max(len(raw), len("null")))
	b = appendResponseHead(b, id, cursor)
	b = append(b, `,"payload":`...)
	if len(raw) == 0 {
		b = append(b, "null"...)
	} else {
		b = append(b, raw...)
	}
	return append(b, '}')
}

func encodeMarshaledResponse(id string, cursor uint64, payload any) []byte {
	body, err := jsonv2.Marshal(payload, v1CompatMarshalOpts)
	if err != nil {
		return encodeResponse(id, cursor, nil, proto.NewError(proto.ErrInternal, err.Error()))
	}
	b := make([]byte, 0, responseOverhead+len(id)+len(body))
	b = appendResponseHead(b, id, cursor)
	b = append(b, `,"payload":`...)
	b = append(b, body...)
	return append(b, '}')
}

func appendResponseHead(b []byte, id string, cursor uint64) []byte {
	b = append(b, `{"type":"response","id":`...)
	b, _ = jsontext.AppendQuote(b, id)
	b = append(b, `,"seq":`...)
	return strconv.AppendUint(b, cursor, 10)
}

func appendProtoError(b []byte, e *proto.Error) []byte {
	b = append(b, `{"code":`...)
	b, _ = jsontext.AppendQuote(b, string(e.Code))
	b = append(b, `,"message":`...)
	b, _ = jsontext.AppendQuote(b, e.Message)
	if len(e.Detail) > 0 && e.Detail.IsValid(jsontext.AllowDuplicateNames(true)) {
		b = append(b, `,"detail":`...)
		b = append(b, e.Detail...)
	}
	return append(b, '}')
}

func (cn *conn) enqueue(message []byte) {
	cn.mu.Lock()
	defer cn.mu.Unlock()
	if !cn.closing {
		cn.enqueueLocked(message)
	}
}

func (cn *conn) enqueueLocked(message []byte) {
	cn.queue = append(cn.queue, message)
	cn.queued += min(len(message), proto.MaxControlMessage)
	if cn.queued > proto.MaxControlBacklog {
		cn.closeLocked(proto.CloseBacklogExceeded, "control backlog exceeded")
		return
	}
	select {
	case cn.wake <- struct{}{}:
	default:
	}
}

func (cn *conn) close(code websocket.StatusCode, reason string) {
	cn.mu.Lock()
	defer cn.mu.Unlock()
	cn.closeLocked(code, reason)
}

func (cn *conn) closeLocked(code websocket.StatusCode, reason string) {
	if cn.closing {
		return
	}
	cn.closing = true
	cn.queue = nil
	go func() { _ = cn.ws.Close(code, reason) }()
}

func asProtoError(err error) *proto.Error {
	if protoErr, ok := errors.AsType[*proto.Error](err); ok {
		return protoErr
	}
	return proto.NewError(proto.ErrInternal, err.Error())
}
