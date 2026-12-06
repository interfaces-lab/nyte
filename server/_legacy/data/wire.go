package proto

import (
	"crypto/rand"
	"encoding/base64"
	"encoding/binary"
	"errors"
	"fmt"
	"math"
	"strconv"
	"time"
)

const (
	DataPath = "/api/data"

	DataTerminalV1 = "nyte.data.terminal.v1"
	DataBytesV1    = "nyte.data.bytes.v1"
	DataAgentV1    = "nyte.data.agent.v1"
	DataFramesV1   = "nyte.data.frames.v1"

	TicketTTL = 60 * time.Second
	DataGrace = 60 * time.Second
)

const (
	CloseDataBacklog  = 4010
	CloseDataReplaced = 4011
	CloseDataFailed   = 4012
)

func DataSubprotocols() []string {
	return []string{DataTerminalV1, DataBytesV1, DataAgentV1, DataFramesV1}
}

type FrameType byte

const (
	FrameHello   FrameType = 0x01
	FrameResume  FrameType = 0x02
	FrameAck     FrameType = 0x03
	FrameWelcome FrameType = 0x81
	FrameReject  FrameType = 0x82
)

const DataWindow = 2 << 20

const (
	helloLength   = 17
	resumeLength  = 25
	ackLength     = 9
	welcomeLength = 32
	rejectLength  = 2
)

type RejectReason byte

const (
	RejectNone        RejectReason = 0x00
	RejectTicket      RejectReason = 0x01
	RejectToken       RejectReason = 0x02
	RejectUndercount  RejectReason = 0x03
	RejectMalformed   RejectReason = 0x05
	RejectSubprotocol RejectReason = 0x07
)

type Key [16]byte

func NewKey() Key {
	var k Key
	_, _ = rand.Read(k[:])

	return k
}

func ParseKey(s string) (Key, error) {
	var k Key

	const encodedLen = 22
	if len(s) != encodedLen {
		return k, fmt.Errorf("key has %d encoded bytes, want %d", len(s), encodedLen)
	}

	var src [encodedLen]byte
	copy(src[:], s)

	var dst [18]byte

	n, err := base64.RawURLEncoding.Decode(dst[:], src[:])
	if err != nil {
		return k, fmt.Errorf("decode key: %w", err)
	}

	if n != len(k) {
		return k, fmt.Errorf("key has %d bytes, want %d", n, len(k))
	}

	copy(k[:], dst[:])

	return k, nil
}

func (k Key) String() string {
	return base64.RawURLEncoding.EncodeToString(k[:])
}

type Handshake struct {
	Frame    FrameType
	Key      Key
	Position uint64
}

var ErrMalformed = errors.New("malformed data frame")

func DecodeHandshake(b []byte) (Handshake, error) {
	var h Handshake

	switch {
	case len(b) == helloLength && FrameType(b[0]) == FrameHello:
	case len(b) == resumeLength && FrameType(b[0]) == FrameResume:
		h.Position = binary.LittleEndian.Uint64(b[17:25])
	default:
		return h, ErrMalformed
	}

	h.Frame = FrameType(b[0])
	copy(h.Key[:], b[1:17])

	return h, nil
}

func (h Handshake) Encode() []byte {
	if h.Frame == FrameResume {
		b := make([]byte, resumeLength)
		b[0] = byte(FrameResume)
		copy(b[1:17], h.Key[:])
		binary.LittleEndian.PutUint64(b[17:], h.Position)

		return b
	}

	b := make([]byte, helloLength)
	b[0] = byte(FrameHello)
	copy(b[1:], h.Key[:])

	return b
}

func DecodeAck(b []byte) (uint64, error) {
	if len(b) != ackLength || FrameType(b[0]) != FrameAck {
		return 0, ErrMalformed
	}

	return binary.LittleEndian.Uint64(b[1:]), nil
}

type DataWelcome struct {
	Token Key
	Grace time.Duration
	Nonce uint64
}

func (w DataWelcome) Encode() []byte {
	b := make([]byte, welcomeLength)
	b[0] = byte(FrameWelcome)
	copy(b[1:17], w.Token[:])
	binary.LittleEndian.PutUint32(b[20:24], uint32(min(max(w.Grace.Milliseconds(), 0), math.MaxUint32)))
	binary.LittleEndian.PutUint64(b[24:32], w.Nonce)

	return b
}

func DecodeDataWelcome(b []byte) (DataWelcome, error) {
	var w DataWelcome

	if len(b) != welcomeLength || FrameType(b[0]) != FrameWelcome {
		return w, ErrMalformed
	}

	copy(w.Token[:], b[1:17])
	w.Grace = time.Duration(binary.LittleEndian.Uint32(b[20:24])) * time.Millisecond
	w.Nonce = binary.LittleEndian.Uint64(b[24:32])

	return w, nil
}

func EncodeReject(r RejectReason) []byte {
	return []byte{byte(FrameReject), byte(r)}
}

func DecodeReject(b []byte) (RejectReason, error) {
	if len(b) != rejectLength || FrameType(b[0]) != FrameReject {
		return RejectNone, ErrMalformed
	}

	r := RejectReason(b[1])

	switch r {
	case RejectTicket, RejectToken, RejectUndercount, RejectMalformed, RejectSubprotocol:
		return r, nil
	default:
		return RejectNone, ErrMalformed
	}
}

func MetadataAPC(nonce uint64, payload []byte) []byte {
	return AppendMetadataAPC(make([]byte, 0, len(payload)+32), nonce, payload)
}

func AppendMetadataAPC(dst []byte, nonce uint64, payload []byte) []byte {
	dst = append(dst, "\x1b_nyte1;"...)
	dst = strconv.AppendUint(dst, nonce, 10)
	dst = append(dst, ';')
	dst = append(dst, payload...)

	return append(dst, "\x1b\\"...)
}

type TerminalMeta struct {
	Kind       string `json:"kind"`
	Length     int    `json:"length,omitempty"`
	Rows       uint16 `json:"rows,omitempty"`
	Cols       uint16 `json:"cols,omitempty"`
	CellWidth  uint16 `json:"cell_width,omitempty"`
	CellHeight uint16 `json:"cell_height,omitempty"`
	Owner      string `json:"owner,omitempty"`
	ExitCode   *int   `json:"exit_code,omitempty"`
}
