package connections

import (
	"encoding/json/jsontext"
	"encoding/json/v2"
	"testing"

	"github.com/interfaces-lab/nyte/server/api"
)

func FuzzBinaryClientFrame(f *testing.F) {
	f.Add(EncodeBinaryRequest(1, "test.echo", jsontext.Value(`{"text":"hi"}`)))
	f.Add(append([]byte{TagRequestDef, 2, 1, 9}, "test.echo"...))
	f.Add([]byte{TagRequestRef, 3, 1, '{', '}'})
	f.Add(EncodeBinaryCancel(1))
	f.Add(EncodeBinaryAck(1))
	f.Add([]byte{TagRequest, 1, 129})
	f.Add([]byte{TagRequestRef, 1, 99})
	f.Add([]byte{255, 1})
	f.Add([]byte{})

	f.Fuzz(func(t *testing.T, raw []byte) {
		slots := map[uint64]string{1: "test.echo"}
		key, call, err := decodeBinaryClientFrame(raw, slots)
		if err != nil {
			return
		}
		if !key.binary {
			t.Fatal("decoded binary frame without binary key")
		}
		if call.Type != api.FrameRequest && call.Type != api.FrameCancel && call.Type != frameAck && call.Type != frameAcks {
			t.Fatalf("unexpected frame type %q", call.Type)
		}
	})
}

func FuzzDecodeBinaryFrame(f *testing.F) {
	f.Add(appendBinaryReply(nil, TagResponse, 1, jsontext.Value(`{"ok":true}`), nil))
	f.Add(appendBinaryReply(nil, TagResponse, 2, nil, nil))
	f.Add(appendBinaryReply(nil, TagEvent, 3, jsontext.Value(`{"n":1}`), nil))
	f.Add([]byte{TagError, 1, 1, 'b', 'a', 'd'})
	f.Add([]byte{TagError, 1})
	f.Add([]byte{})

	f.Fuzz(func(_ *testing.T, raw []byte) {
		_, _ = DecodeBinaryFrame(raw)
	})
}

func FuzzTextFrameUnmarshal(f *testing.F) {
	seeds := []string{
		`{"type":"request","id":"1","method":"test.echo","params":{"text":"hi"}}`,
		`{"type":"cancel","id":"1"}`,
		`{"type":"event","id":"1","event":{"n":1}}`,
		`{"type":"response","id":"1","result":{"ok":true}}`,
		`{"type":"response","id":"1","error":{"code":"bad_request","message":"nope"}}`,
		`{"type":"request","type":"cancel","id":"1"}`,
		`{"type":"request","id":"1","method":"m","params":{"a":1,"a":2}}`,
		`{"type":"request","id":"\"\\\u0000\n","method":"m","params":{"n":1e9999}}`,
		`{"type":"request","id":"` + "\xff\xfe" + `","method":"m"}`,
		`{"type":"request","id":"1","method":"m","params":` + `[[[[[[[[[[[[[[[[[[[[` + `]]]]]]]]]]]]]]]]]]]]` + `}`,
		`{"type":"request","id":"1"`,
	}
	for _, s := range seeds {
		f.Add([]byte(s))
	}

	f.Fuzz(func(t *testing.T, raw []byte) {
		var a, b api.WireFrame
		errA := json.Unmarshal(raw, &a)
		errB := json.Unmarshal(raw, &b)
		if (errA == nil) != (errB == nil) {
			t.Fatalf("nondeterministic unmarshal: %v vs %v", errA, errB)
		}
	})
}
