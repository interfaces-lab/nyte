package connections

import (
	"encoding/json/jsontext"
	"encoding/json/v2"
	"testing"

	"github.com/interfaces-lab/nyte/server/api"
)

func FuzzBinaryClientFrame(f *testing.F) {
	f.Add(EncodeBinaryRequest(1, 0, "test.echo", jsontext.Value(`{"text":"hi"}`), false))
	f.Add(EncodeBinaryRequest(2, 1, "test.echo", nil, true))
	f.Add(EncodeBinaryRequest(3, 1, "test.echo", jsontext.Value(`{}`), false))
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
		if call.Type != FrameRequest && call.Type != FrameCancel && call.Type != FrameAck {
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
		var a, b inbound
		errA := json.Unmarshal(raw, &a)
		errB := json.Unmarshal(raw, &b)
		if (errA == nil) != (errB == nil) {
			t.Fatalf("nondeterministic unmarshal: %v vs %v", errA, errB)
		}
	})
}

func FuzzPatch(f *testing.F) {
	long := `the model writes on and on; the model writes on and on; the model writes on and on`
	f.Add([]byte(`{"a":1,"b":"x"}`), []byte(`{"b":"x","c":[1,2]}`))
	f.Add([]byte(`[{"id":"a","n":1},{"id":"b"}]`), []byte(`[{"id":"b","n":2},{"id":"c"}]`))
	f.Add([]byte(`{"text":"`+long+`"}`), []byte(`{"text":"`+long+` 😀 more"}`))
	f.Add([]byte(`"0123é`+long+`"`), []byte(`"3é`+long+`\n\u00e9"`))
	f.Add([]byte(`["a","b","c"]`), []byte(`["b","c","d"]`))
	f.Add([]byte(`{"\u0061":1, "b" : [ 1 , 2 ]}`), []byte(`{"b":[2],"a":1}`))

	f.Fuzz(func(t *testing.T, base, next []byte) {
		if !jsontext.Value(base).IsValid() || !jsontext.Value(next).IsValid() {
			return
		}
		patch := api.DiffJSON(base, next)
		got, err := ApplyPatch(base, patch)
		if err != nil {
			t.Fatalf("patch %s on %s: %v", patch, base, err)
		}
		if normal(t, got) != normal(t, next) {
			t.Fatalf("patch %s on %s made %s, want %s", patch, base, got, next)
		}
	})
}
