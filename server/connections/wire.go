package connections

import (
	"encoding/binary"
	"encoding/json/jsontext"
	"errors"
	"fmt"
	"sync"

	"github.com/interfaces-lab/nyte/server/api"
)

// Binary control frame tags sent inside websocket.MessageBinary messages.
// Small requests, cancels and empty responses travel in 2–4 bytes with no
// JSON envelope wrapping or re-marshaling.
const (
	TagRequest       byte = 1 // [1][id:uvarint][methodLen:uvarint][method][params?]
	TagCancel        byte = 2 // [2][id:uvarint]
	TagEvent         byte = 3 // [3][id:uvarint][event]
	TagResponse      byte = 4 // [4][id:uvarint][result]
	TagError         byte = 5 // [5][id:uvarint][code:u8][message]
	TagResponseEmpty byte = 6 // [6][id:uvarint]
	TagRequestDef    byte = 7 // [7][id:uvarint][slot:uvarint][methodLen:uvarint][method][params?]
	TagRequestRef    byte = 8 // [8][id:uvarint][slot:uvarint][params?]
)

const (
	// maxMethodName is the longest method name a request may carry. The
	// longest name the server has is a fifth of it.
	maxMethodName = 128

	// maxSlots is how many method slots a connection may define. The server
	// has fewer methods than that.
	maxSlots = 256
)

var (
	errShortFrame   = errors.New("binary frame is truncated")
	errUnknownTag   = errors.New("unknown binary frame tag")
	errUnknownSlot  = errors.New("unknown method slot in binary request")
	errLongMethod   = fmt.Errorf("a method name is at most %d bytes", maxMethodName)
	errManySlots    = fmt.Errorf("a connection defines at most %d method slots", maxSlots)
	binaryEmptyJSON = jsontext.Value("{}")

	wirePool = sync.Pool{New: func() any {
		buf := make([]byte, 0, 256)

		return &buf
	}}
)

// BinaryFrame is a decoded server-to-client binary control frame.
type BinaryFrame struct {
	Tag     byte
	ID      uint64
	Payload jsontext.Value
	Error   *api.Error
}

// EncodeBinaryRequest encodes a request frame. When define is true and slot > 0,
// the server remembers slot -> method for later TagRequestRef frames.
func EncodeBinaryRequest(id, slot uint64, method string, params jsontext.Value, define bool) []byte {
	if isEmptyParams(params) {
		params = nil
	}

	var buf []byte

	switch {
	case slot == 0:
		buf = make([]byte, 0, 1+binary.MaxVarintLen64*2+len(method)+len(params))
		buf = append(buf, TagRequest)
		buf = binary.AppendUvarint(buf, id)
		buf = binary.AppendUvarint(buf, uint64(len(method)))
		buf = append(buf, method...)
	case define:
		buf = make([]byte, 0, 1+binary.MaxVarintLen64*3+len(method)+len(params))
		buf = append(buf, TagRequestDef)
		buf = binary.AppendUvarint(buf, id)
		buf = binary.AppendUvarint(buf, slot)
		buf = binary.AppendUvarint(buf, uint64(len(method)))
		buf = append(buf, method...)
	default:
		buf = make([]byte, 0, 1+binary.MaxVarintLen64*2+len(params))
		buf = append(buf, TagRequestRef)
		buf = binary.AppendUvarint(buf, id)
		buf = binary.AppendUvarint(buf, slot)
	}

	return append(buf, params...)
}

// EncodeBinaryCancel encodes a cancel frame in 2–3 bytes.
func EncodeBinaryCancel(id uint64) []byte {
	var out [1 + binary.MaxVarintLen64]byte

	out[0] = TagCancel
	n := binary.PutUvarint(out[1:], id)

	return out[:1+n]
}

// DecodeBinaryFrame decodes a server-to-client binary frame.
func DecodeBinaryFrame(raw []byte) (BinaryFrame, error) {
	if len(raw) < 2 {
		return BinaryFrame{}, errShortFrame
	}

	tag := raw[0]

	id, n := binary.Uvarint(raw[1:])
	if n <= 0 {
		return BinaryFrame{}, errShortFrame
	}

	rest := raw[1+n:]

	switch tag {
	case TagEvent, TagResponse:
		return BinaryFrame{Tag: tag, ID: id, Payload: jsontext.Value(rest)}, nil
	case TagResponseEmpty:
		return BinaryFrame{Tag: TagResponse, ID: id, Payload: binaryEmptyJSON}, nil
	case TagError:
		if len(rest) < 1 {
			return BinaryFrame{}, errShortFrame
		}

		return BinaryFrame{
			Tag:   TagError,
			ID:    id,
			Error: &api.Error{Code: api.CodeFromWire(rest[0]), Message: string(rest[1:])},
		}, nil
	default:
		return BinaryFrame{}, errUnknownTag
	}
}

func appendBinaryReply(dst []byte, tag byte, id uint64, payload jsontext.Value, refused *api.Error) []byte {
	if refused != nil {
		dst = append(dst, TagError)
		dst = binary.AppendUvarint(dst, id)
		dst = append(dst, refused.Code.Wire())

		return append(dst, refused.Message...)
	}

	if tag == TagResponse && isEmptyParams(payload) {
		dst = append(dst, TagResponseEmpty)

		return binary.AppendUvarint(dst, id)
	}

	dst = append(dst, tag)
	dst = binary.AppendUvarint(dst, id)

	return append(dst, payload...)
}

func decodeBinaryClientFrame(raw []byte, slots map[uint64]string) (tag byte, id uint64, method string, params jsontext.Value, err error) {
	if len(raw) < 2 {
		return 0, 0, "", nil, errShortFrame
	}

	tag = raw[0]

	id, n := binary.Uvarint(raw[1:])
	if n <= 0 {
		return 0, 0, "", nil, errShortFrame
	}

	rest := raw[1+n:]

	switch tag {
	case TagCancel:
		return TagCancel, id, "", nil, nil
	case TagRequest:
		method, rest, err = readMethod(rest)
		if err != nil {
			return 0, id, "", nil, err
		}

		return TagRequest, id, method, jsontext.Value(rest), nil
	case TagRequestDef:
		slot, sn := binary.Uvarint(rest)
		if sn <= 0 {
			return 0, id, "", nil, errShortFrame
		}

		method, rest, err = readMethod(rest[sn:])
		if err != nil {
			return 0, id, "", nil, err
		}

		if _, defined := slots[slot]; !defined && len(slots) >= maxSlots {
			return 0, id, "", nil, errManySlots
		}

		slots[slot] = method

		return TagRequest, id, method, jsontext.Value(rest), nil
	case TagRequestRef:
		slot, sn := binary.Uvarint(rest)
		if sn <= 0 {
			return 0, id, "", nil, errShortFrame
		}

		var ok bool

		method, ok = slots[slot]
		if !ok {
			return 0, id, "", nil, errUnknownSlot
		}

		return TagRequest, id, method, jsontext.Value(rest[sn:]), nil
	default:
		return 0, id, "", nil, errUnknownTag
	}
}

func readMethod(raw []byte) (string, []byte, error) {
	mlen, n := binary.Uvarint(raw)
	if n <= 0 {
		return "", nil, errShortFrame
	}

	raw = raw[n:]
	if mlen > uint64(len(raw)) {
		return "", nil, errShortFrame
	}

	if mlen > maxMethodName {
		return "", nil, errLongMethod
	}

	return string(raw[:mlen]), raw[mlen:], nil
}

func isEmptyParams(raw jsontext.Value) bool {
	return len(raw) == 0 || (len(raw) == 2 && raw[0] == '{' && raw[1] == '}')
}
