// Package data serves /api/data, where bytes travel off the control socket.
//
// A control method issues a ticket for one stream. The client opens a
// WebSocket on /api/data with the subprotocol nyte.data.bytes.v1, sends
// HELLO with the ticket, and gets WELCOME, or REJECT and a close. A ticket
// is redeemed once and expires after TicketTTL. After WELCOME the connection
// is one stream of bytes in each direction, and every message is one frame:
//
//	HELLO    client  [01][16-byte ticket]
//	WELCOME  server  [81]
//	REJECT   server  [82][reason: 01 ticket, 05 malformed, 07 subprotocol]
//	DATA     either  [04][1 to 65536 bytes]
//	ACK      either  [03][LE64 bytes of DATA read so far]
//	END      either  [05], no more DATA from this side, as a TCP half-close
//
// A side may have at most Window bytes of DATA that the other hasn't
// acknowledged. A receiver acknowledges as it reads, so a slow reader slows
// its sender down instead of filling the server's memory.
//
// Once both sides have sent END and read everything, either closes the
// WebSocket with 1000. Any other close resets the stream, and 4012 carries
// the reason.
package data

import (
	"crypto/rand"
	"encoding/base64"
	"encoding/binary"
	"fmt"
	"time"

	"github.com/coder/websocket"
)

const (
	Path  = "/api/data"
	Bytes = "nyte.data.bytes.v1"

	TicketTTL = 60 * time.Second

	// Window is how much DATA a side may send ahead of the other's ACK.
	Window = 2 << 20

	// MaxChunk is the most one DATA frame carries.
	MaxChunk = 64 << 10

	// CloseReset ends a stream that didn't finish; the close reason says why.
	CloseReset websocket.StatusCode = 4012
)

const (
	frameHello   byte = 0x01
	frameAck     byte = 0x03
	frameData    byte = 0x04
	frameEnd     byte = 0x05
	frameWelcome byte = 0x81
	frameReject  byte = 0x82

	helloLength = 17
	ackLength   = 9

	// maxReason is the most a WebSocket close reason holds.
	maxReason = 123
)

// Reject is why the server refused a HELLO.
type Reject byte

const (
	RejectTicket      Reject = 0x01
	RejectMalformed   Reject = 0x05
	RejectSubprotocol Reject = 0x07
)

func (r Reject) Error() string {
	switch r {
	case RejectTicket:
		return "the data ticket is unknown, already used or expired"
	case RejectMalformed:
		return "the data handshake was malformed"
	case RejectSubprotocol:
		return "the data stream needs the subprotocol " + Bytes
	default:
		return fmt.Sprintf("the data handshake was refused (reason %d)", byte(r))
	}
}

// Ticket names one stream the server has agreed to open. It travels in JSON
// as 22 characters of unpadded URL-safe base64.
type Ticket [16]byte

func newTicket() Ticket {
	var t Ticket

	_, _ = rand.Read(t[:])

	return t
}

func (t Ticket) String() string {
	return base64.RawURLEncoding.EncodeToString(t[:])
}

// ParseTicket reads a ticket as a control method gave it.
func ParseTicket(s string) (Ticket, error) {
	var t Ticket

	decoded, err := base64.RawURLEncoding.DecodeString(s)
	if err != nil || len(decoded) != len(t) {
		return t, fmt.Errorf("%q isn't a data ticket: it is 22 characters of URL-safe base64", s)
	}

	copy(t[:], decoded)

	return t, nil
}

func encodeHello(t Ticket) []byte {
	return append([]byte{frameHello}, t[:]...)
}

func encodeAck(position int) []byte {
	return binary.LittleEndian.AppendUint64([]byte{frameAck}, uint64(position)) //nolint:gosec // G115: a count of bytes read is never negative.
}
