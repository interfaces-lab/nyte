package proto

import (
	"encoding/json"
	"time"
)

const (
	MethodServerVersion    = "server.version"
	MethodServerStatus     = "server.status"
	MethodHelpAll          = "help.all"
	MethodSessionCreate    = "session.create"
	MethodSessionList      = "session.list"
	MethodSessionBootstrap = "session.bootstrap"
	MethodSessionView      = "session.view"
	MethodBlockCreate      = "block.create"
	MethodBlockClose       = "block.close"
	MethodBlockEvent       = "block.event"
	MethodBlockMethod      = "block.method"
	MethodDataConnect      = "data.connect"
	MethodRuntimeHello     = "runtime.hello"
)

func Ordered(method string) bool {
	switch method {
	case MethodSessionCreate, MethodSessionBootstrap, MethodBlockCreate, MethodBlockClose, MethodBlockEvent:
		return true
	}
	return false
}

type Empty struct{}

type ServerVersion struct {
	Version     string `json:"version"`
	MinRevision int    `json:"min_revision"`
	Revision    int    `json:"revision"`
}

type ServerStatus struct {
	StartedAt time.Time `json:"started_at"`
	Clients   int       `json:"clients"`
	Sessions  int       `json:"sessions"`
	Blocks    int       `json:"blocks"`
}

type HelpAll struct {
	Methods  []MethodSchema  `json:"methods"`
	Creators []CreatorSchema `json:"creators"`
}

type SessionCreateParams struct {
	Name string `json:"name,omitempty"`
}

type SessionList struct {
	Sessions []SessionSummary `json:"sessions"`
}

type SessionSummary struct {
	Session  SessionID `json:"session"`
	Name     string    `json:"name"`
	Revision uint64    `json:"revision"`
}

type BootstrapParams struct {
	Sessions []SessionID `json:"sessions,omitempty"`
	Tickets  bool        `json:"tickets,omitempty"`
}

type Bootstrap struct {
	Views   []View   `json:"views"`
	Tickets []Ticket `json:"tickets"`
}

type SessionRef struct {
	Session SessionID `json:"session"`
}

type BlockRef struct {
	Session SessionID `json:"session"`
	Block   BlockID   `json:"block"`
}

type BlockCreateParams struct {
	Session   SessionID       `json:"session"`
	Creator   string          `json:"creator"`
	Flavor    string          `json:"flavor,omitempty"`
	Options   json.RawMessage `json:"options,omitempty"`
	Beside    BlockID         `json:"beside,omitempty"`
	Direction Direction       `json:"direction,omitempty"`
}

type BlockCreated struct {
	Block    BlockInfo `json:"block"`
	Revision uint64    `json:"revision"`
}

type BlockEventParams struct {
	Session SessionID  `json:"session"`
	Block   BlockID    `json:"block"`
	Event   BlockInput `json:"event"`
}

type BlockInput struct {
	Name string          `json:"name"`
	Data json.RawMessage `json:"data,omitempty"`
}

type BlockMethodParams struct {
	Session SessionID       `json:"session"`
	Block   BlockID         `json:"block"`
	Method  string          `json:"method"`
	Params  json.RawMessage `json:"params,omitempty"`
}

type BlockMethodResult struct {
	Result json.RawMessage `json:"result,omitempty"`
}

type DataConnectParams struct {
	Session     SessionID `json:"session"`
	Block       BlockID   `json:"block"`
	Subprotocol string    `json:"subprotocol"`
}

type Ticket struct {
	Session     SessionID       `json:"session,omitempty"`
	Block       BlockID         `json:"block,omitempty"`
	Subprotocol string          `json:"subprotocol"`
	Ticket      string          `json:"ticket"`
	ExpiresAt   time.Time       `json:"expires_at"`
	Meta        json.RawMessage `json:"meta,omitempty"`
}

const MaxUploadBytes = 8 << 20
