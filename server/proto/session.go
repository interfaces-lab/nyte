package proto

import "encoding/json"

type (
	SessionID string
	BlockID   string
)

type View struct {
	Session  SessionID   `json:"session"`
	Name     string      `json:"name"`
	Revision uint64      `json:"revision"`
	Windows  []Window    `json:"windows"`
	Blocks   []BlockInfo `json:"blocks"`
	Focus    BlockID     `json:"focus,omitempty"`
}

type Window struct {
	ID     string  `json:"id"`
	Layers []Layer `json:"layers"`
}

type Layer struct {
	ID   string `json:"id"`
	Root *Node  `json:"root,omitempty"`
}

type Node struct {
	Block BlockID `json:"block,omitempty"`
	Split *Split  `json:"split,omitempty"`
}

type Split struct {
	Direction Direction `json:"direction"`
	Ratio     float64   `json:"ratio"`
	First     *Node     `json:"first"`
	Second    *Node     `json:"second"`
}

type Direction string

const (
	Horizontal Direction = "horizontal"
	Vertical   Direction = "vertical"
)

type BlockStatus string

const (
	BlockStarting BlockStatus = "starting"
	BlockRunning  BlockStatus = "running"
	BlockExited   BlockStatus = "exited"
	BlockFailed   BlockStatus = "failed"
)

type BlockInfo struct {
	ID      BlockID     `json:"id"`
	Creator string      `json:"creator"`
	Flavor  string      `json:"flavor,omitempty"`
	Owner   string      `json:"owner,omitempty"`
	Status  BlockStatus `json:"status"`
	Error   string      `json:"error,omitempty"`
}

const (
	EventViewChanged = "session_view_changed"
	EventBlock       = "block_event"
)

type SessionEvent struct {
	Session SessionID        `json:"session"`
	Event   SessionEventBody `json:"event"`
}

type SessionEventBody struct {
	Kind     string          `json:"kind"`
	Revision uint64          `json:"revision,omitempty"`
	Block    BlockID         `json:"block,omitempty"`
	Creator  string          `json:"creator,omitempty"`
	Name     string          `json:"name,omitempty"`
	Data     json.RawMessage `json:"data,omitempty"`
}
