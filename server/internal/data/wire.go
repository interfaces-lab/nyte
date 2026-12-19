// Package data serves /api/data, the lane that carries raw bytes beside the
// JSON of the control socket. A method on the control socket issues a
// single-use ticket, and the client redeems it by opening a WebSocket on
// /api/data. Ports forwards TCP connections over a [Stream], and terminals
// send their output as [Messages]. On the server, a [Server] issues tickets
// and serves [Path]. A client opens a stream with [Dial] or [DialMessages].
//
// A client starts with HELLO: the byte 0x01 and the 16 bytes of the ticket,
// followed by more for a message subprotocol. The server answers WELCOME,
// 0x81, or REJECT, 0x82 and a RejectError. On a Bytes stream each side then
// sends DATA (0x04 and up to MaxChunk bytes), ACK (0x03 and the little-endian
// count of bytes it has read so far) and END (0x05) once it has written all
// it will. A side may have at most Window bytes the other hasn't
// acknowledged. A side that breaks these rules is reset: the WebSocket closes
// with CloseReset and the reason.
package data

import (
	"encoding/base64"
	"fmt"
	"time"

	"github.com/coder/websocket"
)

const (
	// Path is where the server serves the data lane.
	Path = "/api/data"
	// Bytes is the subprotocol of a Stream.
	Bytes = "nyte.data.bytes.v1"
	// Terminal is the subprotocol of a terminal's lane, whose frames the
	// terminals package defines.
	Terminal = "nyte.data.terminal.v1"
	// TicketTTL is how long a ticket can be redeemed after it is issued.
	TicketTTL = 60 * time.Second
	// Window is how many bytes one side may send that the other hasn't
	// acknowledged.
	Window = 2 << 20
	// MaxChunk is the most bytes one DATA frame carries.
	MaxChunk = 64 << 10

	// CloseReset is the WebSocket close code of a reset stream. The close
	// reason says why it was reset.
	CloseReset websocket.StatusCode = 4012

	frameHello   byte = 0x01
	frameAck     byte = 0x03
	frameData    byte = 0x04
	frameEnd     byte = 0x05
	frameWelcome byte = 0x81
	frameReject  byte = 0x82

	// helloLength is a HELLO's type byte and ticket. helloLimit also allows
	// what a message subprotocol adds after the ticket. maxReason is the most
	// bytes a WebSocket close frame holds for its reason.
	helloLength = 17
	helloLimit  = helloLength + 512
	ackLength   = 9
	maxReason   = 123
)

// RejectError is the reason the server sends with REJECT. [Dial] and
// [DialMessages] return it when the server refuses a stream.
type RejectError byte

const (
	// ErrRejectedTicket rejects a ticket that is unknown, already redeemed or
	// expired, or whose connection has closed.
	ErrRejectedTicket RejectError = 0x01
	// ErrRejectedMalformed rejects a HELLO that isn't one.
	ErrRejectedMalformed RejectError = 0x05
	// ErrRejectedSubprotocol rejects a stream whose subprotocol isn't the one
	// its ticket was issued for.
	ErrRejectedSubprotocol RejectError = 0x07
)

// Error says why the server rejected the stream.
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

// Ticket is a single-use token that opens one stream. [Server.Issue] and
// [Server.IssueMessages] make them.
type Ticket [16]byte

// String returns the ticket as a client sends it: unpadded URL-safe base64.
func (t Ticket) String() string {
	return base64.RawURLEncoding.EncodeToString(t[:])
}
