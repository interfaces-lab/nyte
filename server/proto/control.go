package proto

import (
	"encoding/json"
	"time"
)

const (
	MinRevision = 1
	Revision    = 1
)

const (
	ControlPath        = "/api/control"
	ControlSubprotocol = "nyte.control.v1"

	HelloTimeout      = 5 * time.Second
	MaxControlMessage = 1 << 20
	MaxControlBacklog = 8 << 20
	ControlGrace      = 60 * time.Second
)

const (
	CloseBadHello            = 4000
	CloseUnsupportedRevision = 4001
	CloseBacklogExceeded     = 4002
	CloseReplaced            = 4003
)

const (
	TypeHello    = "hello"
	TypeWelcome  = "welcome"
	TypeRequest  = "request"
	TypeResponse = "response"
	TypeEvent    = "event"
	TypeFragment = "fragment"
)

type Fragment struct {
	Type string `json:"type"`
	Text string `json:"text"`
	Last bool   `json:"last"`
}

type Hello struct {
	Type           string `json:"type"`
	MinRevision    int    `json:"min_revision"`
	MaxRevision    int    `json:"max_revision"`
	ReconnectToken string `json:"reconnect_token,omitempty"`
}

type Welcome struct {
	Type            string `json:"type"`
	Revision        int    `json:"revision"`
	ClientID        string `json:"client_id"`
	ReconnectToken  string `json:"reconnect_token"`
	Resumed         bool   `json:"resumed"`
	MaxMessageBytes int    `json:"max_message_bytes"`
	GraceMS         int64  `json:"grace_ms"`
}

type Request struct {
	Type    string          `json:"type"`
	ID      string          `json:"id"`
	Method  string          `json:"method"`
	Payload json.RawMessage `json:"payload,omitempty"`
}

type Response struct {
	Type    string          `json:"type"`
	ID      string          `json:"id"`
	Seq     uint64          `json:"seq"`
	Payload json.RawMessage `json:"payload,omitempty"`
	Error   *Error          `json:"error,omitempty"`
}

type Event struct {
	Type      string           `json:"type"`
	Seq       uint64           `json:"seq"`
	Payload   *SessionEvent    `json:"payload,omitempty"`
	Runtime   json.RawMessage  `json:"runtime,omitempty"`
	Tailscale *TailscaleStatus `json:"tailscale,omitempty"`
}

type ErrorCode string

const (
	ErrBadRequest    ErrorCode = "bad_request"
	ErrDenied        ErrorCode = "denied"
	ErrUnknownMethod ErrorCode = "unknown_method"
	ErrNotFound      ErrorCode = "not_found"
	ErrNotAttached   ErrorCode = "not_attached"
	ErrUnsupported   ErrorCode = "unsupported"
	ErrInternal      ErrorCode = "internal"
)

type Error struct {
	Code    ErrorCode       `json:"code"`
	Message string          `json:"message"`
	Detail  json.RawMessage `json:"detail,omitempty"`
}

func (e *Error) Error() string { return string(e.Code) + ": " + e.Message }

func NewError(code ErrorCode, message string) *Error {
	return &Error{Code: code, Message: message}
}
