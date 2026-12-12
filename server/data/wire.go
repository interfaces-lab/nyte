package data

import (
	"encoding/base64"
	"fmt"
	"time"

	"github.com/coder/websocket"
)

const (
	Path      = "/api/data"
	Bytes     = "nyte.data.bytes.v1"
	Terminal  = "nyte.data.terminal.v1"
	TicketTTL = 60 * time.Second
	Window    = 2 << 20
	MaxChunk  = 64 << 10

	CloseReset websocket.StatusCode = 4012

	frameHello   byte = 0x01
	frameAck     byte = 0x03
	frameData    byte = 0x04
	frameEnd     byte = 0x05
	frameWelcome byte = 0x81
	frameReject  byte = 0x82

	helloLength = 17
	helloLimit  = helloLength + 512
	ackLength   = 9
	maxReason   = 123
)

// RejectError is the wire rejection code returned during the /api/data handshake.
type RejectError byte

const (
	ErrRejectedTicket      RejectError = 0x01
	ErrRejectedMalformed   RejectError = 0x05
	ErrRejectedSubprotocol RejectError = 0x07
)

func (r RejectError) Error() string {
	switch r {
	case ErrRejectedTicket:
		return "the data ticket is unknown, already used or expired"
	case ErrRejectedMalformed:
		return "the data handshake was malformed"
	case ErrRejectedSubprotocol:
		return "the data stream needs the subprotocol its ticket was issued for"
	default:
		return fmt.Sprintf("the data handshake was refused (reason %d)", byte(r))
	}
}

// Ticket is a single-use bearer token redeemed over /api/data.
type Ticket [16]byte

func (t Ticket) String() string {
	return base64.RawURLEncoding.EncodeToString(t[:])
}
