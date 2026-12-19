package connections

import (
	"encoding/binary"
	"encoding/json/jsontext"
	"errors"
	"fmt"

	"github.com/interfaces-lab/nyte/server/api"
)

// The tags of the binary frames on GET /api/control. Every binary frame starts
// with its tag. A client sends these:
//
//	TagRequest   1 | uvarint id | uvarint length | method | params
//	TagCancel    2 | uvarint id
//	TagAck      12 | uvarint id
//	TagAcks     13 | 0
//
// The server also reads TagRequestDef and TagRequestRef, which name the method
// by a slot the connection defined. iPhone app builds made before December 17,
// 2026 send every request that way.
//
// The server answers a binary request with binary frames: tag | uvarint id |
// payload.
//
// TagAck acknowledges the call's latest binary event, and the first one turns
// on flow control. A client first asks whether the server reads TagAck by
// sending TagAcks, and the server answers TagAcks | 0. A server from before
// December 16, 2026 closes the connection on a TagAck that names a running
// call, and a later one without TagAcks turns flow control on at any TagAck.
// Both answer TagAcks with TagError 0 and go on, so a client acknowledges
// events only once it has had TagAcks back.
//
// Any event of a binary stream after its first may come as TagPatch:
// 9 | uvarint id | patch, so a client takes patches on every stream it
// calls, repeatable or not. The patch is JSON that turns the call's previous
// event, as the client rebuilt it, into this one, and [api.ApplyPatch]
// rebuilds the event from it. A call's first event is always a whole
// TagEvent, and responses are never patched. Repeatable says only that a
// stream may be called again safely, so a client that can't apply a patch
// may call a repeatable stream again for a whole first event. A patch P on a
// base B is one of:
//
//	[0, V]           V.
//	[1, M, R?, O?]   B is an object. M maps a key to the patch of its value. A
//	                 key B lacks is added with [0, V]. R lists the keys removed
//	                 ([] when only O follows). O lists every key of the result
//	                 in order. Without O, the order is B's keys left, in B's
//	                 order, then the keys M adds, in M's order.
//	[2, F, K, M?, T?] B is an array: B[F:F+K], with M mapping an index into
//	                 that slice, in decimal, to its element's patch, then T's
//	                 elements. M is {} when only T follows.
//	[3, F, K, S]     B is a string: B[F:F+K] + S, offsets in UTF-16 code
//	                 units as JavaScript counts them.
//
// A client that asks for it with deflate=1 in the query of GET /api/control
// gets its binary frames through one DEFLATE stream the server keeps for the
// connection's life. It is raw DEFLATE (RFC 1951, no zlib or gzip header, a
// 32 KB window) that the server never resets and never ends with a final
// block, so each frame compresses against the frames before it. A binary
// frame of at least deflateFrom (64) bytes, patches included, is written
// whole into the stream, tag and id and payload, and flushed with a sync
// flush. The bytes that write and flush made end in the empty stored block
// 00 00 ff ff, and go as one message: TagDeflated (10) | those bytes. Frames
// enter the stream in the order they go on the socket. The client inflates
// the bytes after the tag of every TagDeflated message, in the order they
// arrive, with one inflater it keeps for the connection, and gets exactly the
// one frame. Shorter binary frames, and every text frame, go as they are and
// never enter the stream. iOS's WebSocket refuses permessage-deflate, so the
// app inflates these in its own socket.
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

// BinaryFrame is a binary frame decoded: a tag and the call's id, with the
// event or response it carries, or the error it ended with.
type BinaryFrame struct {
	Tag     byte
	ID      uint64
	Payload jsontext.Value
	Error   *api.Error
}

// EncodeBinaryRequest encodes a TagRequest frame that calls method with params
// as the call id. Empty params are left out.
func EncodeBinaryRequest(id uint64, method string, params jsontext.Value) []byte {
	if isEmptyParams(params) {
		params = nil
	}
	buf := make([]byte, 0, 1+2*binary.MaxVarintLen64+len(method)+len(params))
	buf = binary.AppendUvarint(append(buf, TagRequest), id)
	buf = append(binary.AppendUvarint(buf, uint64(len(method))), method...)
	return append(buf, params...)
}

// EncodeBinaryCancel encodes a TagCancel frame that cancels the call id.
func EncodeBinaryCancel(id uint64) []byte {
	var out [1 + binary.MaxVarintLen64]byte
	out[0] = TagCancel
	return out[:1+binary.PutUvarint(out[1:], id)]
}

// EncodeBinaryAck encodes a TagAck frame that acknowledges the latest event
// of the call id.
func EncodeBinaryAck(id uint64) []byte {
	var out [1 + binary.MaxVarintLen64]byte
	out[0] = TagAck
	return out[:1+binary.PutUvarint(out[1:], id)]
}

// DecodeBinaryFrame decodes a binary frame the server sent. It reads a
// TagResponseEmpty as a TagResponse of {}. It returns an error for a frame
// that is cut short or has a tag a server doesn't send.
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
		// Only iPhone app builds made before December 17, 2026 send these:
		// delete this case, the slots and maxSlots once none is installed.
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
