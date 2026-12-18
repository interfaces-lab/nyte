package connections_test

import (
	"bytes"
	"compress/flate"
	"context"
	"encoding/binary"
	"encoding/json/jsontext"
	"fmt"
	"io"
	"math/rand/v2"
	"slices"
	"strconv"
	"strings"
	"sync"
	"testing"

	"github.com/coder/websocket"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/connections"
)

type script struct {
	api.Object
	Events []api.JSONObject `json:"events"`
}

type scripted struct {
	api.Object
	Data api.JSONObject `json:"data"`
}

// play emits the events it is given in order, then answers with the last.
func play(_ context.Context, _ api.Owner, p script, emit func(scripted) error) (scripted, error) {
	for _, event := range p.Events {
		if err := emit(scripted{Data: event}); err != nil {
			return scripted{}, err
		}
	}
	return scripted{Data: p.Events[len(p.Events)-1]}, nil
}

func dialQuery(t *testing.T, socket, query string) *websocket.Conn {
	t.Helper()
	conn, _, err := websocket.Dial(t.Context(), "ws://nyte/api/control"+query, &websocket.DialOptions{HTTPClient: connections.Client(socket)}) //nolint:bodyclose // The connection owns the response of an upgrade.
	if err != nil {
		t.Fatal(err)
	}
	conn.SetReadLimit(-1)
	t.Cleanup(func() { _ = conn.CloseNow() })
	return conn
}

// inflater is a client's end of a connection's DEFLATE stream: it inflates
// each TagDeflated message's bytes with one decompressor, in order.
type inflater struct {
	in      chan []byte
	starved chan struct{}
	pending []byte
	mu      sync.Mutex
	out     bytes.Buffer
	err     error
}

func newInflater() *inflater {
	f := &inflater{in: make(chan []byte), starved: make(chan struct{})}
	go func() {
		r := flate.NewReader(f)
		buf := make([]byte, 32<<10)
		for {
			n, err := r.Read(buf)
			f.mu.Lock()
			f.out.Write(buf[:n])
			if err != nil {
				f.err = err
			}
			f.mu.Unlock()
			if err != nil {
				close(f.starved)
				return
			}
		}
	}()
	<-f.starved
	return f
}

// ReadByte and Read hand the decompressor what arrived, and say when it has
// taken all of it: it asks for more only once it has given out every byte the
// input before made.
func (f *inflater) ReadByte() (byte, error) {
	var b [1]byte
	_, err := f.Read(b[:])
	return b[0], err
}

func (f *inflater) Read(p []byte) (int, error) {
	for len(f.pending) == 0 {
		f.starved <- struct{}{}
		chunk, ok := <-f.in
		if !ok {
			return 0, io.EOF
		}
		f.pending = chunk
	}
	n := copy(p, f.pending)
	f.pending = f.pending[n:]
	return n, nil
}

// inflate is the frame a TagDeflated message's bytes hold.
func (f *inflater) inflate(compressed []byte) ([]byte, error) {
	f.in <- compressed
	<-f.starved
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.err != nil {
		return nil, f.err
	}
	frame := bytes.Clone(f.out.Bytes())
	f.out.Reset()
	return frame, nil
}

func (f *inflater) close() { close(f.in) }

// frame is a binary frame as the client read it: deflated says it came as
// TagDeflated, size is the message's length, and raw is the frame inside.
type frame struct {
	tag      byte
	id       uint64
	payload  []byte
	raw      []byte
	deflated bool
	size     int
}

// reader reads one connection's frames.
type reader struct {
	conn     *websocket.Conn
	inflater *inflater
}

func newReader(t *testing.T, conn *websocket.Conn) *reader {
	t.Helper()
	r := &reader{conn: conn, inflater: newInflater()}
	t.Cleanup(r.inflater.close)
	return r
}

func (r *reader) decode(raw []byte) (frame, error) {
	f := frame{size: len(raw)}
	if len(raw) > 0 && raw[0] == connections.TagDeflated {
		if !bytes.HasSuffix(raw, []byte{0, 0, 0xff, 0xff}) {
			return f, fmt.Errorf("a deflated message ends % x, not in a sync flush", raw[max(len(raw)-4, 0):])
		}
		f.deflated = true
		var err error
		if raw, err = r.inflater.inflate(raw[1:]); err != nil {
			return f, err
		}
	}
	if len(raw) < 2 {
		return f, fmt.Errorf("a frame of %d bytes", len(raw))
	}
	id, n := binary.Uvarint(raw[1:])
	f.tag, f.id, f.payload, f.raw = raw[0], id, raw[1+n:], raw
	return f, nil
}

func (r *reader) next(t *testing.T) frame {
	t.Helper()
	ctx, cancel := context.WithTimeout(t.Context(), within)
	defer cancel()
	kind, raw, err := r.conn.Read(ctx)
	if err != nil {
		t.Fatalf("read a frame: %v", err)
	}
	if kind != websocket.MessageBinary {
		t.Fatalf("the server sent the text frame %.80s, want a binary one", raw)
	}
	f, err := r.decode(raw)
	if err != nil {
		t.Fatal(err)
	}
	return f
}

func playScript(t *testing.T, conn *websocket.Conn, id uint64, events []string) {
	t.Helper()
	params := `{"events":[` + strings.Join(events, ",") + `]}`
	if err := conn.Write(t.Context(), websocket.MessageBinary, connections.EncodeBinaryRequest(id, "test.play", jsontext.Value(params))); err != nil {
		t.Fatal(err)
	}
}

func event(data string) string { return `{"data":` + data + `}` }

func snapshot(text string, items ...string) string {
	var list []string
	for _, item := range items {
		list = append(list, fmt.Sprintf(`{"id":%q,"body":%q}`, item, strings.Repeat(item, 40)))
	}
	return fmt.Sprintf(`{"title":"A chat","items":[%s],"text":%q}`, strings.Join(list, ","), text)
}

func TestAStreamSendsPatchesToABinaryClient(t *testing.T) {
	t.Parallel()

	socket, _ := serve(t, api.Stream("test.play", "Emit the events given.", play, api.Repeatable))
	conn := dialQuery(t, socket, "")
	r := newReader(t, conn)

	reply := strings.Repeat("The reply streams in. ", 8)
	events := []string{
		snapshot(reply, "a", "b", "c"),
		snapshot(reply+"And grows 😀.", "a", "b", "c"),
		snapshot(reply+"And grows 😀. Then the window slides.", "b", "c", "d"),
		snapshot("Everything changed", "x", "y"),
		`{"small":true}`,
		`{"small":false}`,
	}
	playScript(t, conn, 1, events)

	var tags []byte
	var built []byte
	for i := range events {
		f := r.next(t)
		tags = append(tags, f.tag)
		switch f.tag {
		case connections.TagEvent:
			built = f.payload
		case connections.TagPatch:
			var err error
			if built, err = api.ApplyPatch(built, f.payload); err != nil {
				t.Fatalf("event %d: %v", i, err)
			}
		}
		if string(built) != event(events[i]) {
			t.Errorf("event %d rebuilt as\n%s\nwant\n%s", i, built, event(events[i]))
		}
	}
	answer := r.next(t)
	tags = append(tags, answer.tag)
	if string(answer.payload) != event(events[len(events)-1]) {
		t.Errorf("the response is %s, want the last event whole", answer.payload)
	}

	want := []byte{connections.TagEvent, connections.TagPatch, connections.TagPatch, connections.TagEvent, connections.TagEvent, connections.TagEvent, connections.TagResponse}
	if !slices.Equal(tags, want) {
		t.Errorf("the frames came tagged %v, want %v: a patch only when it is clearly smaller, never for a response", tags, want)
	}

	playScript(t, conn, 2, events[1:2])
	if f := r.next(t); f.tag != connections.TagEvent || f.id != 2 {
		t.Errorf("a new call's first event came tagged %d for call %d, want whole: patches don't cross calls", f.tag, f.id)
	}
}

func TestOnlyAClientThatAsksGetsDeflatedFramesAndOnlyBinaryOnesPatches(t *testing.T) {
	t.Parallel()

	socket, _ := serve(t, api.Stream("test.play", "Emit the events given.", play, api.Repeatable))
	long := strings.Repeat("text that compresses well ", 60)
	events := []string{snapshot(long, "a", "b"), snapshot(long+"more", "a", "b")}

	// A client that still asks for patches with patch=1 gets what every binary
	// client gets.
	for _, query := range []string{"", "?compress=1", "?patch=1", "?patch=0&deflate=yes"} {
		conn := dialQuery(t, socket, query)
		r := newReader(t, conn)
		playScript(t, conn, 1, events)
		if f := r.next(t); f.deflated || f.tag != connections.TagEvent {
			t.Errorf("with the query %q the first frame came tagged %d, deflated %v", query, f.tag, f.deflated)
		}
		if f := r.next(t); f.deflated || f.tag != connections.TagPatch {
			t.Errorf("with the query %q the second frame came tagged %d, deflated %v", query, f.tag, f.deflated)
		}
		r.next(t)
	}

	conn := dialQuery(t, socket, "?deflate=1")
	send(t, conn, websocket.MessageText, `{"type":"request","id":"a","method":"test.play","params":{"events":[`+strings.Join(events, ",")+`]}}`)
	for i := range events {
		if got, want := next(t, conn), "event a "+event(events[i]); got != want {
			t.Errorf("a text request's event %d is\n%.120s\nwant it whole\n%.120s", i, got, want)
		}
	}
}

// TestAPhoneBuiltBeforePatchesWereForEveryoneKeepsWorking speaks as the iPhone
// app builds before December 17, 2026 do: it asks for patch=1 and deflate=1
// and names its methods by slots.
func TestAPhoneBuiltBeforePatchesWereForEveryoneKeepsWorking(t *testing.T) {
	t.Parallel()

	socket, _ := serve(t, api.Stream("test.play", "Emit the events given.", play, api.Repeatable))
	long := strings.Repeat("text that compresses well ", 60)
	events := []string{snapshot(long, "a", "b"), snapshot(long+"more", "a", "b")}
	params := []byte(`{"events":[` + strings.Join(events, ",") + `]}`)

	conn := dialQuery(t, socket, "?patch=1&deflate=1")
	r := newReader(t, conn)
	for id, request := range [][]byte{slotted(1, 1, "test.play", params), slotted(2, 1, "", params)} {
		if err := conn.Write(t.Context(), websocket.MessageBinary, request); err != nil {
			t.Fatal(err)
		}
		var built []byte
		for i, want := range []byte{connections.TagEvent, connections.TagPatch, connections.TagResponse} {
			f := r.next(t)
			// A patch is shorter than what goes through the DEFLATE stream.
			if f.tag != want || f.id != uint64(id+1) || f.deflated == (want == connections.TagPatch) {
				t.Fatalf("call %d frame %d came tagged %d for call %d, deflated %v; want tag %d", id+1, i, f.tag, f.id, f.deflated, want)
			}
			switch f.tag {
			case connections.TagEvent:
				built = f.payload
			case connections.TagPatch:
				var err error
				if built, err = api.ApplyPatch(built, f.payload); err != nil {
					t.Fatal(err)
				}
				if string(built) != event(events[1]) {
					t.Errorf("call %d rebuilt %.80s, want %.80s", id+1, built, event(events[1]))
				}
			}
		}
	}
}

func TestDeflatedFramesShareOneStream(t *testing.T) {
	t.Parallel()

	socket, _ := serve(t, api.Stream("test.play", "Emit the events given.", play))
	// A frame is its tag, its id and {"data":{"s":"…"}}, 19 bytes and the text.
	sized := func(n int) string { return fmt.Sprintf(`{"s":%q}`, strings.Repeat("z", n-19)) }
	noise := rand.New(rand.NewPCG(1, 2))
	var varied strings.Builder
	for varied.Len() < 5000 {
		fmt.Fprintf(&varied, "%x", noise.Uint64())
	}

	conn := dialQuery(t, socket, "?deflate=1")
	r := newReader(t, conn)
	events := []string{sized(63), sized(64), `{"s":"` + varied.String() + `"}`}
	playScript(t, conn, 1, events)
	var got []string
	var sizes []int
	for _, data := range append(events, events[2]) {
		f := r.next(t)
		got = append(got, fmt.Sprintf("%d bytes, tag %d, deflated %v", len(f.raw), f.tag, f.deflated))
		sizes = append(sizes, f.size)
		if string(f.payload) != event(data) {
			t.Errorf("a frame carried %.60s, want %.60s", f.payload, event(data))
		}
	}
	whole := len(event(events[2])) + 2
	want := []string{
		"63 bytes, tag 3, deflated false",
		"64 bytes, tag 3, deflated true",
		fmt.Sprintf("%d bytes, tag 3, deflated true", whole),
		fmt.Sprintf("%d bytes, tag 4, deflated true", whole),
	}
	if !slices.Equal(got, want) {
		t.Errorf("the frames were\n%q\nwant\n%q", got, want)
	}
	if sizes[3]*20 > sizes[2] {
		t.Errorf("a frame the stream had just seen took %d bytes, after %d the first time: the stream keeps its window", sizes[3], sizes[2])
	}

	send(t, conn, websocket.MessageText, `{"type":"request","id":"a","method":"test.play","params":{"events":[`+events[2]+`]}}`)
	for _, want := range []string{"event a " + event(events[2]), "response a " + event(events[2])} {
		if got := next(t, conn); got != want {
			t.Errorf("a text request on a deflating connection got %.60s, want %.60s", got, want)
		}
	}
	playScript(t, conn, 2, events[1:2])
	if f := r.next(t); f.id != 2 || !f.deflated || string(f.payload) != event(events[1]) {
		t.Errorf("after text frames the stream carried %.60s for call %d, want call 2's event", f.payload, f.id)
	}
}

func TestDeflatedFramesFromManyCallsInflateInOrder(t *testing.T) {
	t.Parallel()

	socket, _ := serve(t, api.Stream("test.play", "Emit the events given.", play, api.Repeatable))
	conn := dialQuery(t, socket, "?patch=1&deflate=1")
	r := newReader(t, conn)

	const calls, each = 24, 12
	want := map[uint64][]string{}
	for id := range uint64(calls) {
		var events []string
		text := fmt.Sprintf("call %d writes ", id)
		for i := range each {
			text += strings.Repeat(fmt.Sprintf("%d:%d ", id, i), 20)
			events = append(events, snapshot(text, "a", strconv.Itoa(i)))
		}
		want[id+1] = events
	}
	for id, events := range want {
		playScript(t, conn, id, events)
	}

	built := map[uint64][]byte{}
	seen := map[uint64]int{}
	for range calls * (each + 1) {
		f := r.next(t)
		events := want[f.id]
		switch f.tag {
		case connections.TagEvent:
			built[f.id] = f.payload
		case connections.TagPatch:
			var err error
			if built[f.id], err = api.ApplyPatch(built[f.id], f.payload); err != nil {
				t.Fatalf("call %d event %d: %v", f.id, seen[f.id], err)
			}
		case connections.TagResponse:
			if string(f.payload) != event(events[each-1]) {
				t.Errorf("call %d answered %.60s", f.id, f.payload)
			}
			continue
		}
		if got := string(built[f.id]); got != event(events[seen[f.id]]) {
			t.Fatalf("call %d event %d rebuilt as %.80s, want %.80s", f.id, seen[f.id], got, event(events[seen[f.id]]))
		}
		seen[f.id]++
	}
}

func TestNonSnapshotStreamSkipsPatching(t *testing.T) {
	t.Parallel()

	socket, _ := serve(t, api.Stream("test.play", "Emit the events given.", play))
	conn := dialQuery(t, socket, "?patch=1")
	r := newReader(t, conn)

	reply := strings.Repeat("The reply streams in. ", 8)
	events := []string{snapshot(reply, "a", "b"), snapshot(reply+"more", "a", "b")}
	playScript(t, conn, 1, events)

	for i, want := range events {
		f := r.next(t)
		if f.tag != connections.TagEvent {
			t.Errorf("non-snapshot event %d came tagged %d, want TagEvent (%d)", i, f.tag, connections.TagEvent)
		}
		if string(f.payload) != event(want) {
			t.Errorf("event %d payload = %.80s, want %.80s", i, f.payload, event(want))
		}
	}
	_ = r.next(t)
}

func TestSnapshotStreamDirectPatchAndBaselineReset(t *testing.T) {
	t.Parallel()

	base := strings.Repeat("streaming output line ", 12)
	var data []api.JSONObject
	var wantSeq []jsontext.Value
	for _, text := range []string{base, base + "delta1 ", base + "delta1 delta2", base, base + "after-reset"} {
		data = append(data, api.JSONObject(fmt.Sprintf(`{"text":%q}`, text)))
		wantSeq = append(wantSeq, jsontext.Value(fmt.Sprintf(`{"data":%s}`, data[len(data)-1])))
	}

	socket, _ := serve(t, api.SnapshotStream("test.direct", "Emit snapshots with direct patches.", func(_ context.Context, _ api.Owner, _ api.None, snap *api.Snapshotter[scripted]) (api.None, error) {
		for i := range data {
			// The second and third go as patches, and the whole snapshot
			// after them must not be diffed against what they replaced.
			var err error
			if (i == 1 || i == 2) && snap.TakesPatch() {
				err = snap.SendPatch(api.DiffJSON(wantSeq[i-1], wantSeq[i]))
			} else {
				err = snap.Send(scripted{Data: data[i]})
			}
			if err != nil {
				return api.None{}, err
			}
		}
		return api.None{}, nil
	}))

	// A binary client gets [TagEvent, TagPatch, TagPatch, TagEvent, TagPatch, TagResponseEmpty].
	conn := dialQuery(t, socket, "?deflate=1")
	r := newReader(t, conn)
	if err := conn.Write(t.Context(), websocket.MessageBinary, connections.EncodeBinaryRequest(1, "test.direct", nil)); err != nil {
		t.Fatal(err)
	}
	wantTags := []byte{connections.TagEvent, connections.TagPatch, connections.TagPatch, connections.TagEvent, connections.TagPatch}
	var built jsontext.Value
	for i, want := range wantSeq {
		f := r.next(t)
		if f.tag != wantTags[i] {
			t.Errorf("event %d tag = %d, want %d", i, f.tag, wantTags[i])
		}
		if f.tag == connections.TagEvent {
			built = f.payload
		} else {
			var err error
			if built, err = api.ApplyPatch(built, f.payload); err != nil {
				t.Fatalf("event %d apply patch: %v", i, err)
			}
		}
		if !bytes.Equal(built, want) {
			t.Errorf("event %d rebuilt as %s, want %s", i, built, want)
		}
	}
	if resp := r.next(t); resp.tag != connections.TagResponseEmpty {
		t.Errorf("final frame tag = %d, want TagResponseEmpty", resp.tag)
	}

	// A text request gets every event whole.
	plain := dialQuery(t, socket, "")
	send(t, plain, websocket.MessageText, `{"type":"request","id":"a","method":"test.direct"}`)
	for i, want := range wantSeq {
		if got := next(t, plain); got != "event a "+string(want) {
			t.Errorf("a text request's event %d is %.120s, want it whole", i, got)
		}
	}
}

func TestTagAckFlowControl(t *testing.T) {
	t.Parallel()

	sendCh := make(chan int, 4)
	emitted := make(chan error, 4)

	socket, _ := serve(t,
		api.Define("test.ping", "Answer at once.", func(context.Context, api.Owner, api.None) (api.None, error) {
			return api.None{}, nil
		}),
		api.Stream("test.feed", "Emit one event per trigger.", func(ctx context.Context, _ api.Owner, _ api.None, emit func(scripted) error) (api.None, error) {
			for {
				select {
				case n := <-sendCh:
					err := emit(scripted{Data: api.JSONObject(fmt.Sprintf(`{"n":%d,"pad":%q}`, n, strings.Repeat("x", 260)))})
					emitted <- err
					if err != nil {
						return api.None{}, err
					}
				case <-ctx.Done():
					return api.None{}, ctx.Err()
				}
			}
		}, api.Repeatable),
	)

	// Part 1: A client that never sends TagAck is never paused between events.
	noAck := dialQuery(t, socket, "?patch=1")
	nr := newReader(t, noAck)
	if err := noAck.Write(t.Context(), websocket.MessageBinary, connections.EncodeBinaryRequest(1, "test.feed", nil)); err != nil {
		t.Fatal(err)
	}
	for i := 1; i <= 3; i++ {
		sendCh <- i
		if err := <-emitted; err != nil {
			t.Fatalf("non-ACK emit %d failed: %v", i, err)
		}
	}
	for i := 1; i <= 3; i++ {
		_ = nr.next(t)
	}
	if err := noAck.Write(t.Context(), websocket.MessageBinary, connections.EncodeBinaryCancel(1)); err != nil {
		t.Fatal(err)
	}
	_ = nr.next(t)

	// Part 2: Once a client sends TagAck, subsequent events pause until acknowledged, and cancel unblocks cleanly.
	acked := dialQuery(t, socket, "?patch=1&deflate=1")
	ar := newReader(t, acked)
	if err := acked.Write(t.Context(), websocket.MessageBinary, connections.EncodeBinaryRequest(1, "test.feed", nil)); err != nil {
		t.Fatal(err)
	}

	// Event 1 completes immediately (before flowControl turns on); client ACKs it to enable flow control.
	sendCh <- 10
	if err := <-emitted; err != nil {
		t.Fatalf("event 1 emit failed: %v", err)
	}
	f1 := ar.next(t)
	if f1.tag != connections.TagEvent {
		t.Fatalf("event 1 tag = %d, want TagEvent", f1.tag)
	}
	if err := acked.Write(t.Context(), websocket.MessageBinary, connections.EncodeBinaryAck(1)); err != nil {
		t.Fatal(err)
	}
	// Round-trip a ping so we know the server read Loop processed TagAck before triggering event 2.
	if err := acked.Write(t.Context(), websocket.MessageBinary, connections.EncodeBinaryRequest(2, "test.ping", nil)); err != nil {
		t.Fatal(err)
	}
	if p := ar.next(t); p.id != 2 || p.tag != connections.TagResponseEmpty {
		t.Fatalf("ping = (id %d, tag %d), want (2, TagResponseEmpty)", p.id, p.tag)
	}

	// Event 2 arrives on the client, while the server handler must stay paused until TagAck arrives.
	sendCh <- 11
	f2 := ar.next(t)
	if f2.tag != connections.TagPatch {
		t.Fatalf("event 2 tag = %d, want TagPatch", f2.tag)
	}
	// Another ping round-trip proves the server read loop stays responsive while call 1 waits for ACK.
	if err := acked.Write(t.Context(), websocket.MessageBinary, connections.EncodeBinaryRequest(3, "test.ping", nil)); err != nil {
		t.Fatal(err)
	}
	if p := ar.next(t); p.id != 3 || p.tag != connections.TagResponseEmpty {
		t.Fatalf("ping 3 = (id %d, tag %d), want (3, TagResponseEmpty)", p.id, p.tag)
	}
	select {
	case err := <-emitted:
		t.Fatalf("event 2 emit returned (%v) before client sent TagAck", err)
	default:
	}

	// Sending TagAck unblocks event 2.
	if err := acked.Write(t.Context(), websocket.MessageBinary, connections.EncodeBinaryAck(1)); err != nil {
		t.Fatal(err)
	}
	if err := <-emitted; err != nil {
		t.Fatalf("event 2 emit after ACK failed: %v", err)
	}

	// Event 3 is unacknowledged; canceling the call must unblock writeAcked cleanly.
	sendCh <- 12
	f3 := ar.next(t)
	if f3.tag != connections.TagPatch {
		t.Fatalf("event 3 tag = %d, want TagPatch", f3.tag)
	}
	if err := acked.Write(t.Context(), websocket.MessageBinary, connections.EncodeBinaryCancel(1)); err != nil {
		t.Fatal(err)
	}
	if err := <-emitted; err == nil {
		t.Fatal("event 3 emit returned nil on cancel, want context.Canceled")
	}
	if end := ar.next(t); end.id != 1 || end.tag != connections.TagError {
		t.Fatalf("canceled call ended with (id %d, tag %d), want (1, TagError)", end.id, end.tag)
	}
}

func TestTagAcksIsAnsweredAndLeavesFlowControlOff(t *testing.T) {
	t.Parallel()

	sendCh := make(chan int, 4)
	emitted := make(chan error, 4)
	socket, _ := serve(t,
		api.Stream("test.feed", "Emit one event per trigger.", func(ctx context.Context, _ api.Owner, _ api.None, emit func(scripted) error) (api.None, error) {
			for {
				select {
				case n := <-sendCh:
					err := emit(scripted{Data: api.JSONObject(fmt.Sprintf(`{"n":%d}`, n))})
					emitted <- err
					if err != nil {
						return api.None{}, err
					}
				case <-ctx.Done():
					return api.None{}, ctx.Err()
				}
			}
		}, api.Repeatable),
	)

	conn := dialQuery(t, socket, "?patch=1")
	r := newReader(t, conn)
	if err := conn.Write(t.Context(), websocket.MessageBinary, []byte{connections.TagAcks, 0}); err != nil {
		t.Fatal(err)
	}
	if f := r.next(t); f.tag != connections.TagAcks || f.id != 0 {
		t.Fatalf("TagAcks was answered (id %d, tag %d), want (0, TagAcks)", f.id, f.tag)
	}
	if err := conn.Write(t.Context(), websocket.MessageBinary, connections.EncodeBinaryRequest(1, "test.feed", nil)); err != nil {
		t.Fatal(err)
	}
	for i := 1; i <= 3; i++ {
		sendCh <- i
		if err := <-emitted; err != nil {
			t.Fatalf("event %d after TagAcks waited for an ack or failed: %v", i, err)
		}
		_ = r.next(t)
	}
}
