//go:build darwin || linux

package terminals_test

import (
	"bytes"
	"encoding/binary"
	"errors"
	"io"
	"slices"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/interfaces-lab/nyte/server/connections"
	"github.com/interfaces-lab/nyte/server/internal/data"
	"github.com/interfaces-lab/nyte/server/internal/nytetest"
	"github.com/interfaces-lab/nyte/server/modules/terminals"
)

type viewer struct {
	t      *testing.T
	conn   *data.Messages
	client string

	epoch, at, acked int64
	out              []byte
	snapshots        int

	size     sized
	sizes    int
	answers  int
	snapshot []byte
	whole    int
	screen   int
	frames   []byte
	exited   bool
	code     *int32
	exitAt   int64
	unknown  []byte
}

type sized struct {
	columns, rows uint16
	yours         bool
	name          string
}

func connect(t *testing.T, owner *nytetest.Client, term, client, name string, epoch, after int64) *viewer {
	t.Helper()

	return dial(t, owner, params{}, term, client, name, epoch, after)
}

func dial(t *testing.T, owner *nytetest.Client, asked params, term, client, name string, epoch, after int64) *viewer {
	t.Helper()

	ticket := owner.Call("terminals.connect", asked).Decode[terminals.Ticket]("")

	hello := binary.LittleEndian.AppendUint64(nil, uint64(epoch))
	hello = binary.LittleEndian.AppendUint64(hello, uint64(after))
	hello = append(append(hello, byte(len(client))), client...)
	hello = append(append(hello, byte(len(name))), name...)
	hello = append(hello, term...)

	conn, err := data.DialMessages(t.Context(), connections.Client(owner.Socket()), "ws://nyte"+data.Path, data.Terminal, ticket.Ticket, hello, 64<<20)
	if err != nil {
		t.Fatalf("couldn't attach to %s: %v", term, err)
	}

	t.Cleanup(func() { _ = conn.Close() })

	return &viewer{t: t, conn: conn, client: client, epoch: epoch, at: after, acked: after}
}

func (v *viewer) next() byte {
	v.t.Helper()

	watchdog := time.AfterFunc(within, func() { v.conn.Reset("the test waited too long for a frame") })
	frame, err := v.conn.Read()
	watchdog.Stop()

	if err != nil {
		v.t.Fatalf("reading the terminal's frames: %v", err)
	}

	v.frames = append(v.frames, frame[0])

	switch frame[0] {
	case 0x10:
		v.epoch, v.at = int64(binary.LittleEndian.Uint64(frame[1:])), int64(binary.LittleEndian.Uint64(frame[9:]))
		v.acked = v.at
		v.snapshot, v.out = frame[17:], nil
		v.snapshots++
	case 0x14:
		v.epoch, v.at = int64(binary.LittleEndian.Uint64(frame[1:])), int64(binary.LittleEndian.Uint64(frame[9:]))
		v.acked = v.at
		v.whole = int(binary.LittleEndian.Uint64(frame[17:]))
		v.snapshot, v.out = frame[25:], nil
		v.screen = len(v.snapshot)
		v.snapshots++
	case 0x15:
		v.snapshot = append(v.snapshot, frame[1:]...)
		if len(v.snapshot) > v.whole {
			v.t.Fatalf("HISTORY brought the snapshot to %d bytes, past the %d SCREEN announced", len(v.snapshot), v.whole)
		}
	case 0x11:
		if at := int64(binary.LittleEndian.Uint64(frame[1:])); at != v.at {
			v.t.Fatalf("DATA starts at %d, after output that ended at %d", at, v.at)
		}

		v.out = append(v.out, frame[9:]...)
		v.at += int64(len(frame) - 9)

		if v.at-v.acked > 256<<10 {
			v.ack()
		}
	case 0x12:
		v.size = sized{columns: binary.LittleEndian.Uint16(frame[1:]), rows: binary.LittleEndian.Uint16(frame[3:]), yours: frame[5]&1 != 0, name: string(frame[6:])}
		v.sizes++
		if frame[5]&2 != 0 {
			v.answers++
		}
	case 0x13:
		v.exited = true
		if frame[1] == 1 {
			code := int32(binary.LittleEndian.Uint32(frame[2:]))
			v.code = &code
		}

		v.exitAt = int64(binary.LittleEndian.Uint64(frame[6:]))
	default:
		v.unknown = frame
	}

	return frame[0]
}

func (v *viewer) until(what string, done func() bool) {
	v.t.Helper()

	for !done() {
		if v.exited {
			v.t.Fatalf("the terminal exited before %s; output %q", what, tail(v.out))
		}

		v.next()
	}
}

func (v *viewer) ask(columns, rows uint16, mode byte) {
	v.t.Helper()

	frame := binary.LittleEndian.AppendUint16([]byte{0x12}, columns)
	frame = binary.LittleEndian.AppendUint16(frame, rows)
	if err := v.conn.Send(append(frame, mode)); err != nil {
		v.t.Fatal(err)
	}
}

func (v *viewer) want(columns, rows uint16, mode byte) sized {
	v.t.Helper()

	before := v.answers
	v.ask(columns, rows, mode)
	v.until("the SIZE was answered", func() bool { return v.answers > before })

	return v.size
}

func (v *viewer) sized() {
	v.t.Helper()
	v.until("its first SIZE", func() bool { return v.sizes > 0 })
}

func (v *viewer) ack() {
	v.t.Helper()

	if err := v.conn.Send(binary.LittleEndian.AppendUint64([]byte{0x03}, uint64(v.at))); err != nil {
		v.t.Fatal(err)
	}

	v.acked = v.at
}

func tail(out []byte) []byte {
	return out[max(0, len(out)-200):]
}

func epochOf(t *testing.T, owner *nytetest.Client, term string) int64 {
	t.Helper()

	for _, listed := range owner.First("terminals.watch", params{}).Decode[terminals.Listed]("").Terminals {
		if listed.ID.String() == term {
			return listed.Epoch
		}
	}

	t.Fatalf("terminal %s isn't listed", term)

	return 0
}

func sizeOf(t *testing.T, owner *nytetest.Client, term string) [2]uint16 {
	t.Helper()

	for _, listed := range owner.First("terminals.watch", params{}).Decode[terminals.Listed]("").Terminals {
		if listed.ID.String() == term {
			return [2]uint16{listed.Columns, listed.Rows}
		}
	}

	t.Fatalf("terminal %s isn't listed", term)

	return [2]uint16{}
}

func TestALaneResumesAfterADropWithoutLosingOrRepeatingAByte(t *testing.T) {
	t.Parallel()

	owner := nytetest.New(t).Owner()
	term := newID()

	owner.Call("terminals.start", params{"id": term, "folder": t.TempDir(), "command": "seq 1 60000", "columns": 80, "rows": 24}).AssertOK()
	epoch := epochOf(t, owner, term)

	first := connect(t, owner, term, "phone", "iPhone", epoch, 0)
	first.until("line 20000", func() bool { return bytes.Contains(first.out, []byte("\r\n20000\r\n")) })
	if first.snapshots != 0 {
		t.Errorf("attached after 0, the lane sent %d snapshots", first.snapshots)
	}

	if err := first.conn.Close(); err != nil {
		t.Fatal(err)
	}

	again := connect(t, owner, term, "phone", "iPhone", first.epoch, first.at)
	again.until("the exit", func() bool { return again.exited })

	if again.snapshots != 0 {
		t.Errorf("resumed at %d, the lane sent %d snapshots", first.at, again.snapshots)
	}

	// A PTY can print a line's end as \r\r\n; the numbers are what count.
	printed := strings.ReplaceAll(string(slices.Concat(first.out, again.out)), "\r", "")
	lines := strings.Split(strings.TrimSuffix(printed, "\n"), "\n")
	for i, line := range lines {
		if line != strconv.Itoa(i+1) {
			t.Fatalf("line %d of the output across the drop is %q, want %d; %d lines in all", i+1, line, i+1, len(lines))
		}
	}

	if len(lines) != 60000 {
		t.Errorf("the output across the drop has %d lines, want 60000", len(lines))
	}

	if again.code == nil || *again.code != 0 || time.Since(time.UnixMilli(again.exitAt)) > time.Minute {
		t.Errorf("EXIT carried code %v at %d, want 0 just now", again.code, again.exitAt)
	}

	if _, err := again.conn.Read(); !errors.Is(err, io.EOF) {
		t.Errorf("after EXIT the stream read %v, want it closed normally", err)
	}
}

func TestBytesThatArentUTF8ArriveAsTheyWerePrinted(t *testing.T) {
	t.Parallel()

	owner := nytetest.New(t).Owner()
	term := newID()

	owner.Call("terminals.start", params{"id": term, "folder": t.TempDir(), "command": `printf '\377\376\200abc\303'`, "columns": 80, "rows": 24}).AssertOK()

	v := connect(t, owner, term, "phone", "iPhone", epochOf(t, owner, term), 0)
	v.until("the exit", func() bool { return v.exited })

	if want := []byte("\xff\xfe\x80abc\xc3"); !bytes.Equal(v.out, want) {
		t.Errorf("the lane carried %x, want %x", v.out, want)
	}
}

func TestAFreshLaneStartsWithTheScreen(t *testing.T) {
	t.Parallel()

	owner := nytetest.New(t).Owner()
	term := newID()

	owner.Call("terminals.start", params{"id": term, "folder": t.TempDir(), "command": "echo before; cat", "columns": 80, "rows": 24}).AssertOK()

	early := connect(t, owner, term, "watcher", "Watcher", epochOf(t, owner, term), 0)
	early.until("the echo", func() bool { return bytes.Contains(early.out, []byte("before\r\n")) })

	v := connect(t, owner, term, "phone", "iPhone", 0, -1)
	if v.next() != 0x10 || v.at != early.at {
		t.Fatalf("a fresh lane began with a snapshot at %d, want one at %d", v.at, early.at)
	}

	if v.next() != 0x12 || v.size.columns != 80 || v.size.rows != 24 || v.size.yours || v.size.name == "" {
		t.Errorf("after the snapshot came SIZE %+v, want 80 by 24 sized for the server's machine", v.size)
	}

	owner.Call("terminals.write", params{"id": term, "data": "after\n"}).AssertOK()
	v.until("the echo", func() bool { return bytes.Contains(v.out, []byte("after\r\nafter\r\n")) })
}

func TestTheSizeFollowsItsOwner(t *testing.T) {
	t.Parallel()

	owner := nytetest.New(t).Owner()
	term := newID()

	owner.Call("terminals.start", params{"id": term, "folder": t.TempDir(), "command": "cat", "columns": 80, "rows": 24}).AssertOK()
	epoch := epochOf(t, owner, term)

	phone := connect(t, owner, term, "phone", "iPhone", epoch, -1)
	studio := connect(t, owner, term, "studio", "Studio", epoch, -1)
	phone.sized()
	studio.sized()
	machine := studio.size.name

	check := func(what string, got sized, want sized, size [2]uint16) {
		t.Helper()

		if got != want {
			t.Errorf("%s: SIZE says %+v, want %+v", what, got, want)
		}

		if listed := sizeOf(t, owner, term); listed != size {
			t.Errorf("%s: the terminal is %v, want %v", what, listed, size)
		}
	}

	check("the phone takes it", phone.want(50, 20, 1), sized{50, 20, true, "iPhone"}, [2]uint16{50, 20})
	check("the studio requests it", studio.want(100, 30, 0), sized{50, 20, false, "iPhone"}, [2]uint16{50, 20})
	check("the studio takes it", studio.want(100, 30, 1), sized{100, 30, true, "Studio"}, [2]uint16{100, 30})
	check("the studio gives it back", studio.want(100, 30, 2), sized{50, 20, false, "iPhone"}, [2]uint16{50, 20})

	if err := phone.conn.Close(); err != nil {
		t.Fatal(err)
	}

	studio.until("the owner left", func() bool { return studio.size.columns == 80 })
	check("the owner is away", studio.size, sized{80, 24, false, machine}, [2]uint16{80, 24})

	back := connect(t, owner, term, "phone", "iPhone", 0, -1)
	back.sized()
	check("the owner is back", back.want(50, 20, 0), sized{50, 20, true, "iPhone"}, [2]uint16{50, 20})

	check("the phone gives it back", back.want(50, 20, 2), sized{80, 24, false, machine}, [2]uint16{80, 24})
}

func TestAViewThatAttachesAgainBeforeLeavingKeepsTheSize(t *testing.T) {
	t.Parallel()

	owner := nytetest.New(t).Owner()
	term := newID()

	owner.Call("terminals.start", params{"id": term, "folder": t.TempDir(), "command": "cat", "columns": 80, "rows": 24}).AssertOK()

	old := connect(t, owner, term, "phone", "iPhone", 0, -1)
	old.sized()
	old.want(50, 20, 1)

	fresh := connect(t, owner, term, "phone", "iPhone", 0, -1)
	fresh.sized()
	if want := (sized{50, 20, true, "iPhone"}); fresh.size != want {
		t.Errorf("the view's second lane began with SIZE %+v, want %+v", fresh.size, want)
	}

	if got, want := fresh.want(50, 20, 0), (sized{50, 20, true, "iPhone"}); got != want {
		t.Errorf("the second lane's request was answered with %+v, want %+v", got, want)
	}

	resized := sized{72, 28, true, "iPhone"}
	if got := fresh.want(72, 28, 0); got != resized {
		t.Errorf("the new lane asked for a different size and got %+v, want %+v", got, resized)
	}
	if got := old.want(48, 20, 0); got != resized {
		t.Errorf("the old lane changed the size to %+v, want %+v", got, resized)
	}
	if listed := sizeOf(t, owner, term); listed != [2]uint16{72, 28} {
		t.Errorf("with both lanes open, the terminal is %v, want 72 by 28", listed)
	}

	if err := old.conn.Close(); err != nil {
		t.Fatal(err)
	}

	if got, want := fresh.want(50, 20, 0), (sized{50, 20, true, "iPhone"}); got != want {
		t.Errorf("after the first lane left, SIZE says %+v, want %+v", got, want)
	}

	if listed := sizeOf(t, owner, term); listed != [2]uint16{50, 20} {
		t.Errorf("after the first lane left, the terminal is %v, want 50 by 20", listed)
	}
}

func TestARerunStartsTheCommandAgainInPlace(t *testing.T) {
	t.Parallel()

	owner := nytetest.New(t).Owner()
	term := newID()

	owner.Call("terminals.start", params{"id": term, "folder": t.TempDir(), "command": "echo ran; exit 3", "columns": 80, "rows": 24}).AssertOK()

	v := connect(t, owner, term, "phone", "iPhone", epochOf(t, owner, term), 0)
	v.until("the exit", func() bool { return v.exited })

	if v.code == nil || *v.code != 3 || !bytes.Contains(v.out, []byte("ran")) {
		t.Fatalf("the first run printed %q and exited with %v, want ran and 3", v.out, v.code)
	}

	owner.Call("terminals.rerun", params{"id": term}).AssertOK()

	again := connect(t, owner, term, "phone", "iPhone", v.epoch, v.at)
	again.until("the second exit", func() bool { return again.exited })

	screen := screenOf(t, again.snapshot, string(again.out))
	if again.snapshots != 1 || again.epoch == v.epoch || strings.Count(screen, "ran") != 1 || again.code == nil || *again.code != 3 {
		t.Errorf("after a rerun the lane sent %d snapshots for epoch %d (was %d), a screen of %q and code %v; want one snapshot of a new epoch showing ran once, and 3", again.snapshots, again.epoch, v.epoch, screen, again.code)
	}
}

func TestKeysAreEncodedForTheProgramsModes(t *testing.T) {
	t.Parallel()

	owner := nytetest.New(t).Owner()
	term := newID()

	command := `stty raw -echo; printf '\033[?1hready\n'; head -c 4 | od -An -tx1`
	owner.Call("terminals.start", params{"id": term, "folder": t.TempDir(), "command": command, "columns": 80, "rows": 24}).AssertOK()

	v := connect(t, owner, term, "phone", "iPhone", epochOf(t, owner, term), 0)
	v.until("ready", func() bool { return bytes.Contains(v.out, []byte("ready")) })

	typed := owner.Call("terminals.input", params{"id": term, "parts": []any{
		map[string]any{"key": map[string]any{"name": "arrow_up"}},
		map[string]any{"key": map[string]any{"name": "key_c", "mods": []string{"ctrl"}}},
	}}).Decode[terminals.Typed]("")
	if typed.Bytes != 4 {
		t.Errorf("arrow up and ctrl+c wrote %d bytes, want 4", typed.Bytes)
	}

	v.until("the exit", func() bool { return v.exited })

	// BSD od pads each byte with two spaces and GNU od with one.
	if !strings.Contains(strings.Join(strings.Fields(string(v.out)), " "), "1b 4f 41 03") {
		t.Errorf("with application cursor keys, arrow up and ctrl+c reached the program as %q, want 1b 4f 41 03", tail(v.out))
	}
}
