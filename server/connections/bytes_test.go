package connections_test

import (
	"bytes"
	"context"
	"encoding/json/jsontext"
	"encoding/json/v2"
	"fmt"
	"net"
	"net/http"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/coder/websocket"
	kflate "github.com/klauspost/compress/flate"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/connections"
	"github.com/interfaces-lab/nyte/server/nytetest"
	"github.com/interfaces-lab/nyte/server/nytetest/enginetest"
)

// counted counts the bytes a client reads off its socket.
type counted struct {
	net.Conn
	read *atomic.Int64
}

func (c counted) Read(p []byte) (int, error) {
	n, err := c.Conn.Read(p)
	c.read.Add(int64(n))
	return n, err
}

// tally is what one watch sent one client.
type tally struct {
	events  []jsontext.Value // as the client rebuilt them
	full    int              // TagEvent frames
	patches int
	json    int // bytes of the events' JSON
	frames  int // bytes of the messages that carried them
	// alone is what the messages would take if each frame were deflated by
	// itself from 1 KB up, rather than in the connection's stream.
	alone int
}

// watcher is a phone's connection watching a chat, with the frames it takes.
type watcher struct {
	name   string
	conn   *websocket.Conn
	reader *reader
	read   atomic.Int64
	mu     sync.Mutex
	calls  map[uint64]*tally
	tick   chan struct{}
	err    error
}

const watchTurns uint64 = 1

func watch(t *testing.T, socket, name, query string, chat string) *watcher {
	t.Helper()
	w := &watcher{name: name, calls: map[uint64]*tally{watchTurns: {}}, tick: make(chan struct{})}
	client := &http.Client{Transport: &http.Transport{DialContext: func(ctx context.Context, _, _ string) (net.Conn, error) {
		conn, err := (&net.Dialer{}).DialContext(ctx, "unix", socket)
		return counted{conn, &w.read}, err
	}}}
	conn, _, err := websocket.Dial(t.Context(), "ws://nyte/api/control"+query, &websocket.DialOptions{HTTPClient: client}) //nolint:bodyclose // The connection owns the response of an upgrade.
	if err != nil {
		t.Fatal(err)
	}
	conn.SetReadLimit(-1)
	t.Cleanup(func() { _ = conn.CloseNow() })
	w.conn, w.reader = conn, newReader(t, conn)

	call := jsontext.Value(`{"chat":"` + chat + `","brief":true}`)
	if err := conn.Write(t.Context(), websocket.MessageBinary, connections.EncodeBinaryRequest(watchTurns, 0, "turns.watch", call, false)); err != nil {
		t.Fatal(err)
	}
	go w.follow()
	return w
}

// deflatedAlone is how long frame would be deflated by itself.
func deflatedAlone(frame []byte) int {
	if len(frame) < 1024 {
		return len(frame)
	}
	var out bytes.Buffer
	z, _ := kflate.NewWriter(&out, kflate.BestSpeed)
	_, _ = z.Write(frame)
	_ = z.Close()
	return 1 + out.Len()
}

func (w *watcher) follow() {
	for {
		_, raw, err := w.conn.Read(context.Background())
		if err != nil {
			return
		}
		f, err := w.reader.decode(raw)
		if err != nil {
			w.fail(err)
			return
		}
		w.mu.Lock()
		call := w.calls[f.id]
		switch f.tag {
		case connections.TagEvent:
			call.full++
			call.events = append(call.events, f.payload)
		case connections.TagPatch:
			call.patches++
			event, err := api.ApplyPatch(call.events[len(call.events)-1], f.payload)
			if err != nil {
				w.mu.Unlock()
				w.fail(err)
				return
			}
			call.events = append(call.events, event)
		default:
			w.mu.Unlock()
			w.fail(fmt.Errorf("frame %d: %s", f.tag, f.payload))
			return
		}
		call.json += len(call.events[len(call.events)-1])
		call.frames += f.size
		call.alone += deflatedAlone(f.raw)
		close(w.tick)
		w.tick = make(chan struct{})
		w.mu.Unlock()
	}
}

func (w *watcher) fail(err error) {
	w.mu.Lock()
	w.err = err
	close(w.tick)
	w.tick = make(chan struct{})
	w.mu.Unlock()
}

// await waits until the watch id has sent more than seen events, and answers
// with how many it has sent.
func (w *watcher) await(t *testing.T, id uint64, seen int) int {
	t.Helper()
	got, ok := w.within(t, id, seen, nytetest.Patience)
	if !ok {
		t.Fatalf("%s: watch %d sent nothing past event %d within %v", w.name, id, seen, nytetest.Patience)
	}
	return got
}

func (w *watcher) within(t *testing.T, id uint64, seen int, wait time.Duration) (int, bool) {
	t.Helper()
	timeout := time.NewTimer(wait)
	defer timeout.Stop()
	for {
		w.mu.Lock()
		got, tick, err := len(w.calls[id].events), w.tick, w.err
		w.mu.Unlock()
		if err != nil {
			t.Fatalf("%s: %v", w.name, err)
		}
		if got > seen {
			return got, true
		}
		select {
		case <-tick:
		case <-timeout.C:
			return got, false
		}
	}
}

func (w *watcher) latest(id uint64) jsontext.Value {
	w.mu.Lock()
	defer w.mu.Unlock()
	events := w.calls[id].events
	return events[len(events)-1]
}

// opened waits for the watch's first event and answers with the bytes read
// until then.
func (w *watcher) opened(t *testing.T) int64 {
	t.Helper()
	w.await(t, watchTurns, 0)
	return w.read.Load()
}

// budget is the most a phone may read, in bytes on its socket: opening a chat
// of 24 turns, every turn's steps included, each second of a run streaming at
// runs.progress's 40 ms, and opening it again once the run of 30 tool calls has
// ended. Each is about 20% over what it measured; raise one only for a change
// that has to send more.
type budget struct {
	open, perSecond, reopen int64
}

// TestAPhoneReadsWithinItsWireBudget follows a run streaming in a long chat,
// as a phone watching turns.watch with brief does, with deflate and without,
// and holds the bytes each phone reads to its budget. Run it with -v for the
// numbers.
func TestAPhoneReadsWithinItsWireBudget(t *testing.T) {
	t.Parallel()

	configs := []struct {
		name, query string
		budget
	}{
		{"patch", "", budget{open: 150_000, perSecond: 5_700, reopen: 190_000}},
		{"patch and deflate", "?deflate=1", budget{open: 12_500, perSecond: 3_900, reopen: 17_000}},
	}

	app := nytetest.New(t)
	owner := app.Owner()
	engine := enginetest.New(app)
	chat := nytetest.NewID("chat")
	owner.Call("chats.create", nytetest.Params{"id": chat}).AssertOK()

	prose := func(seed, size int) string {
		lines := []string{
			"The handler reads the request, checks the session and writes the reply.",
			"Tests cover the empty case, the error path and a slow client.",
			"`go test ./...` passes; the race detector found nothing.",
			"Renamed `follow` to `stream`, since it now owns its channel.",
			"Ünïcödé and emoji 🚀 come through intact, as do \"quotes\" and \\slashes.",
		}
		var b strings.Builder
		for i := seed; len([]rune(b.String())) < size; i++ {
			b.WriteString(lines[i%len(lines)])
			b.WriteString(" ")
			if i%3 == 0 {
				b.WriteString("\n")
			}
		}
		return string([]rune(b.String())[:size])
	}
	chunk := func(text string, i, size int) string { return string([]rune(text)[i*size : i*size+size]) }
	toolCall := func(i int) nytetest.Params {
		if i%2 == 0 {
			return enginetest.ToolCall(fmt.Sprintf("call_%d", i), "read", nytetest.Params{"path": fmt.Sprintf("server/chats/file_%d.go", i)})
		}
		return enginetest.ToolCall(fmt.Sprintf("call_%d", i), "bash", nytetest.Params{"command": fmt.Sprintf("go test ./chats/... -run Test%d", i)})
	}

	for turn := range 24 {
		owner.Call("chats.send", nytetest.Params{"chat": chat, "id": nytetest.NewID("entry"), "text": prose(turn, 300)}).AssertOK()
		run := engine.Claim()
		for step := range 3 {
			i := turn*10 + step
			run.Append(enginetest.Text(prose(i, 200)), toolCall(i)).AssertOK()
			run.Respond(fmt.Sprintf("call_%d", i), prose(i, 4000))
		}
		run.Reply(prose(turn, 1500))
		run.Finish()
	}

	turn := nytetest.NewID("entry")
	owner.Call("chats.send", nytetest.Params{"chat": chat, "id": turn, "text": "Now make the server send less to the phone."}).AssertOK()

	phones := make([]*watcher, len(configs))
	for i, c := range configs {
		phones[i] = watch(t, owner.Socket(), c.name, c.query, chat)
	}
	seen := make([]int, len(phones))
	opened := make([]int64, len(phones))
	for i, phone := range phones {
		opened[i] = phone.opened(t)
		seen[i] = 1
	}

	// settle waits for every phone's turns.watch to show the step just taken,
	// as a run paced at 40 ms lets each snapshot go out, and checks they all
	// rebuilt the same snapshot.
	steps := 0
	settle := func() {
		t.Helper()
		steps++
		for i, phone := range phones {
			seen[i] = phone.await(t, watchTurns, seen[i])
		}
		deadline := time.Now().Add(2 * time.Second)
		for {
			want := phones[0].latest(watchTurns)
			mismatch := -1
			for i := 1; i < len(phones); i++ {
				if !bytes.Equal(phones[i].latest(watchTurns), want) {
					mismatch = i
					break
				}
			}
			if mismatch < 0 {
				return
			}
			left := time.Until(deadline)
			if left <= 0 {
				t.Fatalf("step %d: %s rebuilt turns.watch as\n%.300s\nwant\n%.300s", steps, phones[mismatch].name, phones[mismatch].latest(watchTurns), want)
			}
			var ticks [2]<-chan struct{}
			moved := false
			for j, phone := range phones {
				phone.mu.Lock()
				got, tick, err := len(phone.calls[watchTurns].events), phone.tick, phone.err
				phone.mu.Unlock()
				if err != nil {
					t.Fatalf("%s: %v", phone.name, err)
				}
				if got > seen[j] {
					seen[j], moved = got, true
				}
				ticks[j] = tick
			}
			if moved {
				continue
			}
			timer := time.NewTimer(left)
			select {
			case <-ticks[0]:
			case <-ticks[1]:
			case <-timer.C:
				timer.Stop()
				t.Fatalf("step %d: %s rebuilt turns.watch as\n%.300s\nwant\n%.300s", steps, phones[mismatch].name, phones[mismatch].latest(watchTurns), want)
			}
			timer.Stop()
		}
	}

	run := engine.Claim()
	for i := range 30 {
		call := 1000 + i
		said := prose(i, 240)
		for n := range 6 {
			run.Progress(fmt.Sprintf("text_%d", i), "text", chunk(said, n, 40))
			settle()
		}
		run.Append(enginetest.Text(said), toolCall(call)).AssertOK()
		settle()
		output := prose(call, 1200)
		for n := range 4 {
			run.Progress(fmt.Sprintf("call_%d", call), "tool", chunk(output, n, 300))
			steps++
		}
		run.Respond(fmt.Sprintf("call_%d", call), prose(call, 5000))
		settle()
	}
	answer := prose(7, 3000)
	for n := range 60 {
		run.Progress("answer", "text", chunk(answer, n, 50))
		settle()
	}
	run.Reply(answer)
	settle()
	run.Finish()

	type ending struct {
		Runs []struct {
			EndedAt string `json:"ended_at"`
		} `json:"runs"`
	}
	for _, phone := range phones {
		for at := 0; ; {
			var ended ending
			if err := json.Unmarshal(phone.latest(watchTurns), &ended); err != nil {
				t.Fatal(err)
			}
			if n := len(ended.Runs); n > 0 && ended.Runs[n-1].EndedAt != "" {
				break
			}
			at = phone.await(t, watchTurns, at)
		}
	}
	for _, phone := range phones[1:] {
		if got, want := phone.latest(watchTurns), phones[0].latest(watchTurns); !bytes.Equal(got, want) {
			t.Fatalf("%s rebuilt turns.watch as\n%.300s\nwant\n%.300s", phone.name, got, want)
		}
	}

	streamed := time.Duration(steps) * 40 * time.Millisecond
	for i, phone := range phones {
		read := phone.read.Load() - opened[i]
		perSecond := int64(float64(read) / streamed.Seconds())
		again := watch(t, owner.Socket(), phone.name, configs[i].query, chat)
		reopened := again.opened(t)
		t.Logf("%-18s open %7d B, streaming %9d B over %v, %8d B/s, reopen %7d B", phone.name, opened[i], read, streamed, perSecond, reopened)
		phone.mu.Lock()
		for _, c := range []struct {
			name string
			*tally
		}{{"turns.watch", phone.calls[watchTurns]}} {
			n := len(c.events)
			t.Logf("  %-11s %4d events (%d whole, %d patches), %6d B of JSON each, %6d B a message each, %5.1f%%; each frame deflated alone, %6d B, %5.1f%%",
				c.name, n, c.full, c.patches, c.json/n, c.frames/n, 100*float64(c.frames)/float64(c.json), c.alone/n, 100*float64(c.alone)/float64(c.json))
		}
		phone.mu.Unlock()

		b := configs[i].budget
		if opened[i] > b.open {
			t.Errorf("%s: opening the chat read %d bytes, over its budget of %d", phone.name, opened[i], b.open)
		}
		if perSecond > b.perSecond {
			t.Errorf("%s: the streaming run read %d bytes a second, over its budget of %d", phone.name, perSecond, b.perSecond)
		}
		if reopened > b.reopen {
			t.Errorf("%s: opening the chat again read %d bytes, over its budget of %d", phone.name, reopened, b.reopen)
		}
	}
}

// TestALongReplyPatchesAsItSnapshots streams a reply past what live shows of
// it, so its tail slides on, and checks a phone rebuilds from patches the
// snapshot chats.read reads.
func TestALongReplyPatchesAsItSnapshots(t *testing.T) {
	t.Parallel()

	app := nytetest.New(t)
	owner := app.Owner()
	engine := enginetest.New(app)
	chat := nytetest.NewID("chat")
	owner.Call("chats.create", nytetest.Params{"id": chat}).AssertOK()
	owner.Call("chats.send", nytetest.Params{"chat": chat, "id": nytetest.NewID("entry"), "text": "Write a long reply."}).AssertOK()
	run := engine.Claim()

	phone := watch(t, owner.Socket(), "phone", "", chat)
	opened := phone.opened(t)

	var sent strings.Builder
	chunk := strings.Repeat(`Ünïcödé 🚀 "quotes", \slashes and tabs	`, 20)
	for i := range 30 {
		run.Progress("reply", "text", chunk)
		sent.WriteString(chunk)
		deadline := time.Now().Add(nytetest.Patience)
		for {
			got := phone.latest(watchTurns)
			var shown struct {
				Live struct {
					Items []struct {
						Offset int    `json:"offset"`
						Text   string `json:"text"`
					} `json:"items"`
				} `json:"live"`
			}
			if err := json.Unmarshal(got, &shown); err != nil {
				t.Fatal(err)
			}
			if items := shown.Live.Items; len(items) == 1 && items[0].Offset+len(items[0].Text) == sent.Len() {
				var rebuilt any
				if err := json.Unmarshal(got, &rebuilt); err != nil {
					t.Fatal(err)
				}
				sorted, err := json.Marshal(rebuilt, json.Deterministic(true))
				if err != nil {
					t.Fatal(err)
				}
				if want := owner.Call("chats.read", nytetest.Params{"chat": chat, "brief": true}).JSON().Raw(""); !bytes.Equal(sorted, want) {
					t.Fatalf("chunk %d: the phone rebuilt\n%.300s\nwant\n%.300s", i, sorted, want)
				}
				break
			}
			if time.Now().After(deadline) {
				t.Fatalf("chunk %d: the phone rebuilt\n%.300s", i, got)
			}
			time.Sleep(time.Millisecond)
		}
	}
	// Each patch carries the chunk it added, not the 16 KB shown.
	if read := phone.read.Load() - opened; read > 3*int64(sent.Len()) {
		t.Errorf("the phone read %d bytes for %d streamed", read, sent.Len())
	}
}
