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

	Window = 2 << 20

	MaxChunk = 64 << 10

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

	maxReason = 123
)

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
		return "the data stream needs the subprotocol " + Bytes
	default:
		return fmt.Sprintf("the data handshake was refused (reason %d)", byte(r))
	}
}

type Ticket [16]byte

func newTicket() Ticket {
	var t Ticket

	_, _ = rand.Read(t[:])

	return t
}

func (t Ticket) String() string {
	return base64.RawURLEncoding.EncodeToString(t[:])
}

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
