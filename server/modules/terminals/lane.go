package terminals

import (
	"context"
	"encoding/binary"
	"errors"
	"fmt"
	"slices"
	"time"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/internal/data"
	"github.com/interfaces-lab/nyte/server/internal/id"
)

// The frames of the nyte.data.terminal.v1 subprotocol on /api/data. Each is
// one binary message that starts with its tag. Numbers are little-endian.
const (
	frameAck      byte = 0x03
	frameSnapshot byte = 0x10
	frameData     byte = 0x11
	frameSize     byte = 0x12
	frameExit     byte = 0x13

	ackLength  = 1 + 8
	wantLength = 1 + 2 + 2 + 1
	clientMax  = 64

	modeRequest byte = 0
	modeTake    byte = 1
	modeGive    byte = 2
)

const connectDescription = "Get a ticket to follow a terminal over /api/data, as raw bytes, and to say what size it should be. Redeem it once before it expires: open a WebSocket on /api/data with the subprotocol nyte.data.terminal.v1 and send one binary message, the HELLO. It holds the byte 0x01, the ticket's 16 bytes decoded from URL-safe base64, epoch and after as little-endian 64-bit integers, one byte for the length of client and then client, one byte for the length of name and then name, and last the terminal's ID. client names this view of the terminal, from 1 to 64 bytes, and stays the same when it reconnects. name is the device's name for people, up to 64 bytes. after is the offset of the last output you applied, with the epoch it came from, to resume right after it. An after of -1 starts fresh, and so does an epoch that isn't the terminal's now or an offset the server no longer keeps (the last 2 MiB). The server answers 0x81, or refuses with 0x82 and a reason (1 ticket, 5 malformed, 7 subprotocol). It then sends frames, each one binary message starting with its type. 0x10 SNAPSHOT holds the epoch and offset as 64-bit integers and then the terminal's screen and scrollback as a libghostty snapshot (GHOSTSNP), empty for a terminal an earlier server ran. On a SNAPSHOT, drop what you hold, restore it into a new emulator and apply output from offset on. 0x11 DATA holds the 64-bit offset of its first byte and then up to 64 KiB of the bytes the program printed, raw. 0x12 SIZE holds the terminal's columns and rows as 16-bit integers, a flags byte, and the name of whoever it is sized for. A SIZE comes before any output printed at that size, and in answer to each SIZE you send. Flag 1 says this client owns the size, and flag 2 says the SIZE answers one you sent. 0x13 EXIT holds a byte that is 1 when a code follows, the exit code as a 32-bit integer, -1 when a signal ended it, and when it exited in milliseconds since 1970 as a 64-bit integer, 0 when no one saw. It comes after all the output, and the server then closes the stream with 1000. terminals.rerun starts the terminal again. A client that falls behind what is kept, or a HELLO that can't resume, gets a SNAPSHOT. Send 0x03 ACK and the 64-bit offset you have applied up to. The server sends DATA only while less than 2 MiB is unacknowledged, so acknowledge every 512 KiB or so. The program never waits for you. Send 0x12 SIZE with the columns and rows you want as 16-bit integers and a mode byte: 0 request, 1 take or 2 give. take makes you the owner, and the terminal takes your size. request makes you the owner only when no client has claimed the size, and otherwise changes nothing. give hands the size back to the client that owned it before you. A terminal no client owns has the size terminals.start gave it, sized for the server's machine. An owner keeps its claim while it is away: the terminal goes to the owner before it, and comes back when it attaches again. Send SIZE again whenever your view's size changes. A terminal that doesn't exist resets the stream with 4012 and why. Type with terminals.input or terminals.write."

// Ticket answers terminals.connect: a ticket for the terminal's lane on
// /api/data, and when it expires.
type Ticket struct {
	api.Object

	Ticket  string    `json:"ticket" jsonschema:"redeem it once on /api/data"`
	Expires time.Time `json:"expires" jsonschema:"when the ticket can no longer be redeemed"`
}

// lane is one client attached over /api/data. Its terminal's mu guards its
// fields.
type lane struct {
	client string
	name   string

	// The size it wants; zero until it says.
	columns, rows uint16

	// at is the offset after the last byte sent, and acked the offset the
	// client has applied up to.
	at, acked int64

	// heard is set once a SIZE it sent has been handled, so that it is
	// answered with a SIZE even when nothing changed.
	heard bool

	// acknowledged wakes the lane when the client acknowledges output or
	// sends a SIZE.
	acknowledged chan struct{}
}

// shown is what a lane has sent besides output.
type shown struct {
	columns, rows uint16
	yours         bool
	name          string
	sized         bool
}

// hello is what a client says in the first message on its lane.
type hello struct {
	terminal id.Terminal
	client   string
	name     string
	epoch    int64
	after    int64
}

func (t *Terminals) connect(ctx context.Context, _ api.Owner, _ api.None) (Ticket, error) {
	if t.data == nil {
		return Ticket{}, errors.New("this server has no /api/data")
	}

	ticket, expires := t.data.IssueMessages(api.Connection(ctx), data.Terminal, t.serveLane)

	return Ticket{Ticket: ticket.String(), Expires: expires}, nil
}

// parseHello reads a HELLO after its tag and ticket, as terminals.connect
// describes it.
func parseHello(raw []byte) (hello, error) {
	const fixed = 8 + 8 + 1

	if len(raw) < fixed {
		return hello{}, errors.New("the HELLO is too short")
	}

	h := hello{epoch: int64(binary.LittleEndian.Uint64(raw)), after: int64(binary.LittleEndian.Uint64(raw[8:]))} //nolint:gosec // Offsets and epochs travel as two's complement.
	size := int(raw[16])
	rest := raw[fixed:]

	if size == 0 || size > clientMax || len(rest) < size {
		return hello{}, fmt.Errorf("the HELLO names a client of %d bytes; give 1 to %d", size, clientMax)
	}

	h.client, rest = string(rest[:size]), rest[size:]

	if len(rest) == 0 || int(rest[0]) > clientMax || len(rest) < 1+int(rest[0]) {
		return hello{}, fmt.Errorf("the HELLO's name is cut short or longer than %d bytes", clientMax)
	}

	h.name, rest = string(rest[1:1+int(rest[0])]), rest[1+int(rest[0]):]
	if err := h.terminal.UnmarshalText(rest); err != nil {
		return hello{}, fmt.Errorf("the HELLO names no terminal: %w", err)
	}

	return h, nil
}

// serveLane serves one client's lane, from its HELLO in raw until the
// stream ends: it sends the terminal's output, size and exit, and hears the
// client's acknowledgements and sizes.
func (t *Terminals) serveLane(ctx context.Context, raw []byte, conn *data.Messages) {
	hello, err := parseHello(raw)
	if err != nil {
		conn.Reset(err.Error())
		return
	}

	term, err := t.find(hello.terminal)
	if err != nil {
		conn.Reset(err.Error())
		return
	}

	l := &lane{client: hello.client, name: hello.name, at: -1, acknowledged: make(chan struct{}, 1)}
	if hello.after >= 0 && hello.epoch == term.Epoch {
		l.at, l.acked = hello.after, hello.after
	}

	term.mu.Lock()
	term.lanes = append(term.lanes, l)
	term.mu.Unlock()

	defer func() {
		term.mu.Lock()
		term.lanes = slices.DeleteFunc(term.lanes, func(other *lane) bool { return other == l })
		term.mu.Unlock()

		t.fit(term)
	}()

	go t.hear(conn, term, l)

	var (
		seen  shown
		frame []byte
	)

	for {
		term.mu.Lock()
		frame, err = term.laneFrame(frame[:0], l, &seen, t.machine)
		last := len(frame) > 0 && frame[0] == frameExit
		var woken <-chan struct{}
		if len(frame) == 0 {
			woken = term.waitChan()
		}
		term.mu.Unlock()

		if err != nil && !errors.Is(err, errMidSequence) {
			conn.Reset(err.Error())
			return
		}

		if len(frame) > 0 {
			if conn.Send(frame) != nil || last {
				return
			}

			continue
		}

		select {
		case <-woken:
		case <-l.acknowledged:
		case <-ctx.Done():
			return
		}
	}
}

// laneFrame appends to frame what l should be sent next, or nothing when it
// has to wait for output, an acknowledgement or the end of a long escape
// sequence. The caller holds term.mu.
func (term *terminal) laneFrame(frame []byte, l *lane, seen *shown, machine string) ([]byte, error) {
	keptLen := term.ring.len()
	first := term.end - int64(keptLen)

	if l.at < first || l.at > term.end {
		at := term.end - int64(term.heldLen)
		frame = append(frame, frameSnapshot)
		frame = binary.LittleEndian.AppendUint64(frame, uint64(term.Epoch)) //nolint:gosec // Epochs are positive.
		frame = binary.LittleEndian.AppendUint64(frame, uint64(at))         //nolint:gosec // Offsets are positive.

		if term.screen != nil {
			var err error

			frame, err = term.snapshotInto(frame)
			if err != nil && !term.done {
				return frame[:0], errMidSequence
			}
		}

		l.at, l.acked, seen.sized = at, at, false

		return frame, nil
	}

	now := shown{columns: term.Columns, rows: term.Rows, name: machine, sized: true}
	if owner := term.owner(); owner != nil {
		now.yours, now.name = owner == l, owner.name
	}

	if l.at >= term.resized && (*seen != now || l.heard) {
		flags := boolByte(now.yours)
		if l.heard {
			flags |= 2
		}

		*seen, l.heard = now, false

		frame = append(frame, frameSize)
		frame = binary.LittleEndian.AppendUint16(frame, now.columns)
		frame = binary.LittleEndian.AppendUint16(frame, now.rows)
		frame = append(frame, flags)

		return append(frame, now.name...), nil
	}

	if l.at < term.end {
		upTo := min(term.end, l.at+eventLimit, l.acked+data.Window)
		if l.at < term.resized {
			upTo = min(upTo, term.resized)
		}

		if upTo <= l.at {
			return frame, nil
		}

		frame = append(frame, frameData)
		frame = binary.LittleEndian.AppendUint64(frame, uint64(l.at)) //nolint:gosec // Offsets are positive.
		frame = term.ring.appendRange(frame, int(l.at-first), int(upTo-first))
		l.at = upTo

		return frame, nil
	}

	if term.done {
		var code int
		coded := term.Exit != nil && term.Exit.Code != nil
		if coded {
			code = *term.Exit.Code
		}
		frame = append(frame, frameExit, boolByte(coded))
		frame = binary.LittleEndian.AppendUint32(frame, uint32(code)) // A negative code travels as two's complement.

		var at int64
		if !term.exitedAt.IsZero() {
			at = term.exitedAt.UnixMilli()
		}

		return binary.LittleEndian.AppendUint64(frame, uint64(at)), nil
	}

	return frame, nil
}

// hear reads what the client sends on its lane until the stream ends.
func (t *Terminals) hear(conn *data.Messages, term *terminal, l *lane) {
	for {
		frame, err := conn.Read()
		if err != nil {
			return
		}

		switch {
		case frame[0] == frameAck && len(frame) == ackLength:
			at := int64(binary.LittleEndian.Uint64(frame[1:])) //nolint:gosec // Two's complement on the wire.

			term.mu.Lock()
			beyond := at > l.at
			l.acked = max(l.acked, at)
			term.mu.Unlock()

			if beyond {
				conn.Reset("ACK counted output that wasn't sent")
				return
			}

			select {
			case l.acknowledged <- struct{}{}:
			default:
			}
		case frame[0] == frameSize && len(frame) == wantLength:
			columns, rows, mode := binary.LittleEndian.Uint16(frame[1:]), binary.LittleEndian.Uint16(frame[3:]), frame[5]
			if mode > modeGive || mode != modeGive && (columns == 0 || rows == 0) {
				conn.Reset(fmt.Sprintf("a SIZE of %d columns by %d rows in mode %d; give at least one of each, in mode 0, 1 or 2", columns, rows, mode))
				return
			}

			term.mu.Lock()
			if mode != modeGive {
				l.columns, l.rows = columns, rows
			}

			mine := func(claim string) bool { return claim == l.client }
			switch {
			case mode == modeTake:
				term.claims = append(slices.DeleteFunc(term.claims, mine), l.client)
			case mode == modeGive:
				term.claims = slices.DeleteFunc(term.claims, mine)
			case len(term.claims) == 0:
				term.claims = append(term.claims, l.client)
			}
			term.mu.Unlock()

			t.fit(term)

			term.mu.Lock()
			l.heard = true
			term.mu.Unlock()

			select {
			case l.acknowledged <- struct{}{}:
			default:
			}
		default:
			conn.Reset("a terminal frame was malformed")
			return
		}
	}
}

// owner is the attached lane whose size the terminal takes: the latest
// claimer that is attached and has said a size. With none, the terminal has
// its base size. The caller holds term.mu.
func (term *terminal) owner() *lane {
	for _, claim := range slices.Backward(term.claims) {
		for _, l := range term.lanes {
			if l.client == claim && l.columns != 0 {
				return l
			}
		}
	}

	return nil
}

// fit gives a running terminal its owner's size, or its base size when no
// one owns it, and tells the lanes when the owner has changed.
func (t *Terminals) fit(term *terminal) {
	t.mutation.Lock()
	defer t.mutation.Unlock()

	term.mu.Lock()
	columns, rows := term.base.columns, term.base.rows
	if owner := term.owner(); owner != nil {
		columns, rows = owner.columns, owner.rows
	}

	if term.Exit != nil || columns == term.Columns && rows == term.Rows {
		term.wake()
		term.mu.Unlock()

		return
	}
	term.mu.Unlock()

	if _, err := t.setSize(context.Background(), term, columns, rows); err != nil {
		term.mu.Lock()
		exited := term.Exit != nil
		term.mu.Unlock()

		if !exited {
			t.log.Error("couldn't give a terminal its owner's size", "terminal", term.ID, "columns", columns, "rows", rows, "error", err)
		}
	}
}

func boolByte(b bool) byte {
	if b {
		return 1
	}

	return 0
}
