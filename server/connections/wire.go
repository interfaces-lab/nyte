package connections

import (
	"encoding/binary"
	"encoding/json/jsontext"
	"errors"
	"fmt"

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
	TagPatch         byte = 9
	TagDeflated      byte = 10
	TagAck           byte = 12
	TagAcks          byte = 13

	maxMethodName = 128
	maxSlots      = 256
)

var (
	errShortFrame   = errors.New("binary frame is truncated")
	errUnknownTag   = errors.New("unknown binary frame tag")
	errUnknownSlot  = errors.New("unknown method slot in binary request")
	errLongMethod   = fmt.Errorf("a method name is at most %d bytes", maxMethodName)
	errManySlots    = fmt.Errorf("a connection defines at most %d method slots", maxSlots)
	binaryEmptyJSON = jsontext.Value("{}")
)

type BinaryFrame struct {
	Tag     byte
	ID      uint64
	Payload jsontext.Value
	Error   *api.Error
}

func EncodeBinaryRequest(id uint64, method string, params jsontext.Value) []byte {
	if isEmptyParams(params) {
		params = nil
	}
	buf := make([]byte, 0, 1+2*binary.MaxVarintLen64+len(method)+len(params))
	buf = binary.AppendUvarint(append(buf, TagRequest), id)
	buf = append(binary.AppendUvarint(buf, uint64(len(method))), method...)
	return append(buf, params...)
}

func EncodeBinaryCancel(id uint64) []byte {
	var out [1 + binary.MaxVarintLen64]byte
	out[0] = TagCancel
	return out[:1+binary.PutUvarint(out[1:], id)]
}

func EncodeBinaryAck(id uint64) []byte {
	var out [1 + binary.MaxVarintLen64]byte
	out[0] = TagAck
	return out[:1+binary.PutUvarint(out[1:], id)]
}

func DecodeBinaryFrame(raw []byte) (BinaryFrame, error) {
	tag, id, rest, err := readHeader(raw)
	if err != nil {
		return BinaryFrame{}, err
	}
	switch tag {
	case TagEvent, TagPatch, TagResponse:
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
		if cap(dst)-len(dst) < 1+binary.MaxVarintLen64+1+len(refused.Message) {
			grown := make([]byte, len(dst), len(dst)+1+binary.MaxVarintLen64+1+len(refused.Message))
			copy(grown, dst)
			dst = grown
		}
		dst = binary.AppendUvarint(append(dst, TagError), id)
		dst = append(dst, refused.Code.Wire())
		return append(dst, refused.Message...)
	}
	if tag == TagResponse && isEmptyParams(payload) {
		return binary.AppendUvarint(append(dst, TagResponseEmpty), id)
	}
	if cap(dst)-len(dst) < 1+binary.MaxVarintLen64+len(payload) {
		grown := make([]byte, len(dst), len(dst)+1+binary.MaxVarintLen64+len(payload))
		copy(grown, dst)
		dst = grown
	}
	dst = binary.AppendUvarint(append(dst, tag), id)
	return append(dst, payload...)
}

func decodeBinaryClientFrame(raw []byte, slots map[uint64]string) (callID, api.WireFrame, error) {
	tag, id, rest, err := readHeader(raw)
	if err != nil {
		return callID{binary: true}, api.WireFrame{}, err
	}
	key := callID{number: id, binary: true}
	var method string
	switch tag {
	case TagCancel:
		return key, api.WireFrame{Type: api.FrameCancel}, nil
	case TagAck:
		return key, api.WireFrame{Type: frameAck}, nil
	case TagAcks:
		return key, api.WireFrame{Type: frameAcks}, nil
	case TagRequest:
		method, rest, err = readMethod(rest)
	case TagRequestDef, TagRequestRef:
		slot, sn := binary.Uvarint(rest)
		if sn <= 0 {
			return key, api.WireFrame{}, errShortFrame
		}
		rest = rest[sn:]
		if tag == TagRequestRef {
			var ok bool
			if method, ok = slots[slot]; !ok {
				return key, api.WireFrame{}, errUnknownSlot
			}
		} else if method, rest, err = readMethod(rest); err == nil {
			if _, defined := slots[slot]; !defined && len(slots) >= maxSlots {
				return key, api.WireFrame{}, errManySlots
			}
			slots[slot] = method
		}
	default:
		return key, api.WireFrame{}, errUnknownTag
	}
	if err != nil {
		return key, api.WireFrame{}, err
	}
	return key, api.WireFrame{Type: api.FrameRequest, Method: method, Params: jsontext.Value(rest)}, nil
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
