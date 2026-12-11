package connections

import (
	"bytes"
	"encoding/binary"
	"encoding/json/jsontext"
	"errors"
	"fmt"
	"math/bits"
	"sync"

	"github.com/interfaces-lab/nyte/server/api"
)

const (
	TagRequest       byte = 1
	TagCancel        byte = 2
	TagEvent         byte = 3
	TagResponse      byte = 4
	TagError         byte = 5
	TagResponseEmpty byte = 6
	TagRequestDef    byte = 7
	TagRequestRef    byte = 8

	maxMethodName = 128
	maxSlots      = 256
	maxPooledBuf  = 64 << 10
)

var (
	errShortFrame   = errors.New("binary frame is truncated")
	errUnknownTag   = errors.New("unknown binary frame tag")
	errUnknownSlot  = errors.New("unknown method slot in binary request")
	errLongMethod   = fmt.Errorf("a method name is at most %d bytes", maxMethodName)
	errManySlots    = fmt.Errorf("a connection defines at most %d method slots", maxSlots)
	binaryEmptyJSON = jsontext.Value("{}")

	wirePool = sync.Pool{New: func() any { b := make([]byte, 0, 256); return &b }}
	textPool = sync.Pool{New: func() any { return bytes.NewBuffer(make([]byte, 0, 256)) }}
)

type BinaryFrame struct {
	Tag     byte
	ID      uint64
	Payload jsontext.Value
	Error   *api.Error
}

func uvarintLen(x uint64) int {
	if x < 0x80 {
		return 1
	}
	return (bits.Len64(x) + 6) / 7
}

func EncodeBinaryRequest(id, slot uint64, method string, params jsontext.Value, define bool) []byte {
	if isEmptyParams(params) {
		params = nil
	}
	tag := TagRequestRef
	switch {
	case slot == 0:
		tag = TagRequest
	case define:
		tag = TagRequestDef
	}
	need := 1 + uvarintLen(id) + len(params)
	if slot != 0 {
		need += uvarintLen(slot)
	}
	if slot == 0 || define {
		need += uvarintLen(uint64(len(method))) + len(method)
	}
	buf := make([]byte, 0, need)
	buf = binary.AppendUvarint(append(buf, tag), id)
	if slot != 0 {
		buf = binary.AppendUvarint(buf, slot)
	}
	if slot == 0 || define {
		buf = append(binary.AppendUvarint(buf, uint64(len(method))), method...)
	}
	return append(buf, params...)
}

func EncodeBinaryCancel(id uint64) []byte {
	var out [1 + binary.MaxVarintLen64]byte
	out[0] = TagCancel
	return out[:1+binary.PutUvarint(out[1:], id)]
}

func DecodeBinaryFrame(raw []byte) (BinaryFrame, error) {
	tag, id, rest, err := readHeader(raw)
	if err != nil {
		return BinaryFrame{}, err
	}
	switch tag {
	case TagEvent, TagResponse:
		return BinaryFrame{Tag: tag, ID: id, Payload: jsontext.Value(rest)}, nil
	case TagResponseEmpty:
		return BinaryFrame{Tag: TagResponse, ID: id, Payload: binaryEmptyJSON}, nil
	case TagError:
		if len(rest) < 1 {
			return BinaryFrame{}, errShortFrame
		}
		return BinaryFrame{Tag: TagError, ID: id, Error: &api.Error{Code: api.CodeFromWire(rest[0]), Message: string(rest[1:])}}, nil
	default:
		return BinaryFrame{}, errUnknownTag
	}
}

func appendBinaryReply(dst []byte, tag byte, id uint64, payload jsontext.Value, refused *api.Error) []byte {
	if refused != nil {
		dst = binary.AppendUvarint(append(dst, TagError), id)
		dst = append(dst, refused.Code.Wire())
		return append(dst, refused.Message...)
	}
	if tag == TagResponse && isEmptyParams(payload) {
		return binary.AppendUvarint(append(dst, TagResponseEmpty), id)
	}
	dst = binary.AppendUvarint(append(dst, tag), id)
	return append(dst, payload...)
}

func decodeBinaryClientFrame(raw []byte, slots map[uint64]string) (callID, inbound, error) {
	tag, id, rest, err := readHeader(raw)
	if err != nil {
		return callID{binary: true}, inbound{}, err
	}
	key := callID{number: id, binary: true}
	var method string
	switch tag {
	case TagCancel:
		return key, inbound{Type: FrameCancel}, nil
	case TagRequest:
		method, rest, err = readMethod(rest)
	case TagRequestDef, TagRequestRef:
		slot, sn := binary.Uvarint(rest)
		if sn <= 0 {
			return key, inbound{}, errShortFrame
		}
		rest = rest[sn:]
		if tag == TagRequestRef {
			var ok bool
			if method, ok = slots[slot]; !ok {
				return key, inbound{}, errUnknownSlot
			}
		} else if method, rest, err = readMethod(rest); err == nil {
			if _, defined := slots[slot]; !defined && len(slots) >= maxSlots {
				return key, inbound{}, errManySlots
			}
			slots[slot] = method
		}
	default:
		return key, inbound{}, errUnknownTag
	}
	if err != nil {
		return key, inbound{}, err
	}
	return key, inbound{Type: FrameRequest, Method: method, Params: jsontext.Value(rest)}, nil
}

func readHeader(raw []byte) (byte, uint64, []byte, error) {
	if len(raw) < 2 {
		return 0, 0, nil, errShortFrame
	}
	id, n := binary.Uvarint(raw[1:])
	if n <= 0 {
		return 0, 0, nil, errShortFrame
	}
	return raw[0], id, raw[1+n:], nil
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

func isEmptyParams(raw jsontext.Value) bool { return len(raw) == 0 || string(raw) == "{}" }
