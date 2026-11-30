package plugin

import (
	"bufio"
	"encoding/binary"
	"encoding/json"
	"encoding/json/jsontext"
	jsonv2 "encoding/json/v2"
	"errors"
	"fmt"
	"io"

	"github.com/interfaces-lab/nyte/server/proto"
)

const MaxFrame = 256 << 20

const (
	MethodDescribe = "describe"
	MethodCreate   = "create"
	MethodEvent    = "event"
	MethodMethod   = "method"
	MethodClose    = "close"
)

const (
	NotifyEmit   = "emit"
	NotifyStatus = "status"
	NotifyData   = "data"
)

type Message struct {
	ID     uint64          `json:"id,omitempty"`
	Method string          `json:"method,omitempty"`
	Params json.RawMessage `json:"params,omitempty"`
	Result json.RawMessage `json:"result,omitempty"`
	Error  *proto.Error    `json:"error,omitempty"`
}

type CreateParams struct {
	Block   proto.BlockID   `json:"block"`
	Session proto.SessionID `json:"session"`
	Flavor  string          `json:"flavor,omitempty"`
	Options json.RawMessage `json:"options,omitempty"`
	State   []byte          `json:"state,omitempty"`
}

type EventParams struct {
	Block proto.BlockID    `json:"block"`
	Input proto.BlockInput `json:"input"`
}

type MethodParams struct {
	Block  proto.BlockID   `json:"block"`
	Method string          `json:"method"`
	Params json.RawMessage `json:"params,omitempty"`
}

type BlockParams struct {
	Block proto.BlockID `json:"block"`
}

type EmitParams struct {
	Block proto.BlockID   `json:"block"`
	Name  string          `json:"name"`
	Data  json.RawMessage `json:"data,omitempty"`
}

type StatusParams struct {
	Block  proto.BlockID     `json:"block"`
	Status proto.BlockStatus `json:"status"`
	Error  string            `json:"error,omitempty"`
}

type DataParams struct {
	Block       proto.BlockID   `json:"block"`
	Subprotocol string          `json:"subprotocol"`
	Bytes       []byte          `json:"bytes,omitempty"`
	Meta        json.RawMessage `json:"meta,omitempty"`
}

var v1CompatMarshalOpts = jsonv2.JoinOptions(
	json.OmitEmptyWithLegacySemantics(true),
	jsonv2.FormatNilSliceAsNull(true),
	jsonv2.FormatNilMapAsNull(true),
)

func appendProtoError(dst []byte, e *proto.Error) ([]byte, error) {
	dst = append(dst, `{"code":`...)
	var err error
	dst, err = jsontext.AppendQuote(dst, string(e.Code))
	if err != nil {
		return dst, err
	}
	dst = append(dst, `,"message":`...)
	dst, err = jsontext.AppendQuote(dst, e.Message)
	if err != nil {
		return dst, err
	}
	if len(e.Detail) > 0 {
		if !e.Detail.IsValid(jsontext.AllowDuplicateNames(true)) {
			return dst, errors.New("invalid error detail json")
		}
		dst = append(dst, `,"detail":`...)
		dst = append(dst, e.Detail...)
	}
	return append(dst, '}'), nil
}

var ipcDecodeOpts = jsontext.AllowDuplicateNames(true)

func readFrame(r *bufio.Reader) (Message, error) {
	header, err := r.Peek(4)
	if err != nil {
		return Message{}, err
	}
	n := binary.LittleEndian.Uint32(header)
	if n > MaxFrame {
		return Message{}, fmt.Errorf("frame of %d bytes exceeds %d", n, MaxFrame)
	}
	_, _ = r.Discard(4)
	body, err := r.Peek(int(n))
	if errors.Is(err, bufio.ErrBufferFull) {
		body = make([]byte, n)
		if _, err = io.ReadFull(r, body); err != nil {
			return Message{}, fmt.Errorf("read frame: %w", err)
		}
		return decodeFrame(body)
	}
	if err != nil {
		return Message{}, fmt.Errorf("read frame: %w", err)
	}
	m, err := decodeFrame(body)
	_, _ = r.Discard(len(body))
	return m, err
}

func decodeFrame(body []byte) (Message, error) {
	var m Message
	if err := jsonv2.Unmarshal(body, &m, ipcDecodeOpts); err != nil {
		return Message{}, fmt.Errorf("decode frame: %w", err)
	}
	return m, nil
}
