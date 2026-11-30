package terminal

import (
	"bytes"
	"cmp"
	"context"
	"encoding/json"
	jsonv2 "encoding/json/v2"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"runtime"
	"sync"
	"time"

	"github.com/creack/pty"

	"github.com/interfaces-lab/nyte/server/blocks"
	"github.com/interfaces-lab/nyte/server/internal/vt"
	"github.com/interfaces-lab/nyte/server/proto"
)

const Name = "terminal"

type Options struct {
	Command []string          `json:"command,omitempty"`
	Cwd     string            `json:"cwd,omitempty"`
	Env     map[string]string `json:"env,omitempty"`
	Rows    uint16            `json:"rows,omitempty"`
	Cols    uint16            `json:"cols,omitempty"`
}

type Size struct {
	Rows       uint16 `json:"rows"`
	Cols       uint16 `json:"cols"`
	CellWidth  uint16 `json:"cell_width,omitempty"`
	CellHeight uint16 `json:"cell_height,omitempty"`
}

type Creator struct{}

var terminalSchema = sync.OnceValue(func() proto.CreatorSchema {
	return proto.CreatorSchema{
		Creator:     Name,
		Version:     1,
		Description: "A PTY running a shell or command.",
		Flavors:     []string{"shell"},
		Options:     proto.SchemaFor[Options](),
		Methods: []proto.MethodSchema{{
			Name:        "resize",
			Description: "Set the grid size. The stream reports the accepted size.",
			Params:      proto.SchemaFor[Size](),
			Result:      proto.SchemaFor[proto.Empty](),
		}},
		Inputs: []proto.EventSchema{
			{Name: "input", Description: "Bytes typed by the user.", Data: proto.SchemaFor[string]()},
			{Name: "paste", Description: "Pasted text.", Data: proto.SchemaFor[string]()},
		},
		Events: []proto.EventSchema{
			{Name: "child_exited", Description: "The child exited. The block stays open.", Data: proto.SchemaFor[exitData]()},
		},
		DataProtocols: []string{proto.DataTerminalV1},
	}
})

func (Creator) Schema() proto.CreatorSchema { return terminalSchema() }

func (Creator) Create(ctx context.Context, params blocks.CreateParams) (blocks.Block, error) {
	var options Options
	if len(params.Options) > 0 {
		if err := jsonv2.Unmarshal(params.Options, &options); err != nil {
			return nil, fmt.Errorf("terminal options: %w", err)
		}
	}
	t, err := start(ctx, options, params.Host)
	if err != nil {
		return nil, err
	}
	t.run()
	return t, nil
}

func Start(ctx context.Context, options Options) (*Terminal, *Follower, error) {
	t, err := start(ctx, options, quietHost{})
	if err != nil {
		return nil, nil, err
	}
	f := t.follow()
	t.run()
	return t, f, nil
}

func start(ctx context.Context, options Options, host blocks.Host) (*Terminal, error) {
	argv := options.Command
	if len(argv) == 0 {
		argv = []string{defaultShell()}
	}
	size := Size{Rows: cmp.Or(options.Rows, 24), Cols: cmp.Or(options.Cols, 80)}
	screen, err := vt.New(vt.Size{Cols: size.Cols, Rows: size.Rows}, vt.Options{})
	if err != nil {
		return nil, err
	}
	life, stop := context.WithCancel(context.WithoutCancel(ctx))
	cmd := exec.CommandContext(life, argv[0], argv[1:]...) //nolint:gosec // The caller chooses the command; it already runs as this user.
	cmd.Dir = options.Cwd
	cmd.Env = append(os.Environ(), "TERM=xterm-256color")
	for key, value := range options.Env {
		cmd.Env = append(cmd.Env, key+"="+value)
	}
	ptmx, err := pty.StartWithSize(cmd, &pty.Winsize{Rows: size.Rows, Cols: size.Cols})
	if err != nil {
		stop()
		screen.Close()
		return nil, fmt.Errorf("start pty: %w", err)
	}
	t := &Terminal{
		cmd:       cmd,
		stop:      stop,
		ptmx:      ptmx,
		host:      host,
		fanout:    blocks.NewFanout(),
		followers: map[*Follower]struct{}{},
		vt:        screen,
		wake:      make(chan struct{}, 1),
		size:      size,
	}
	t.drained = sync.NewCond(&t.pendMu)
	return t, nil
}

func (t *Terminal) run() {
	if compressWhenIdle {
		t.idle = time.AfterFunc(compressIdle, t.vt.Compress)
	}
	go t.read()
	go t.feed()
}

func (t *Terminal) PID() int { return t.cmd.Process.Pid }

func (t *Terminal) Write(p []byte) error {
	_, err := t.ptmx.Write(p)
	return err
}

func (t *Terminal) Resize(size Size) error {
	if size.Rows == 0 || size.Cols == 0 {
		return errors.New("resize needs rows and cols")
	}
	t.mu.Lock()
	defer t.mu.Unlock()
	t.flushLocked()
	if err := t.vt.Resize(vt.Size{Cols: size.Cols, Rows: size.Rows, CellWidth: size.CellWidth, CellHeight: size.CellHeight}); err != nil {
		return err
	}
	winsize := &pty.Winsize{Rows: size.Rows, Cols: size.Cols, X: size.Cols * size.CellWidth, Y: size.Rows * size.CellHeight}
	if err := pty.Setsize(t.ptmx, winsize); err != nil {
		return fmt.Errorf("set pty size: %w", err)
	}
	t.size = size
	t.fanout.Publish(blocks.Chunk{Meta: marshalResizeMeta(size)})
	return nil
}

type quietHost struct{}

func (quietHost) Emit(string, any)                   {}
func (quietHost) SetStatus(proto.BlockStatus, error) {}

const (
	readSize     = 32 << 10
	maxPending   = 256 << 10
	maxSpare     = 64 << 10
	compressIdle = 250 * time.Millisecond
)

const compressWhenIdle = runtime.GOOS == "linux"

type exitData struct {
	ExitCode int `json:"exit_code"`
}

type Terminal struct {
	cmd    *exec.Cmd
	stop   context.CancelFunc
	ptmx   *os.File
	host   blocks.Host
	fanout *blocks.Fanout
	vt     *vt.Terminal
	wake   chan struct{}

	pendMu  sync.Mutex
	drained *sync.Cond
	pending []byte
	spare   []byte

	mu        sync.Mutex
	idle      *time.Timer
	size      Size
	followers map[*Follower]struct{}
}

func (t *Terminal) read() {
	buf := make([]byte, readSize)
	for {
		n, err := t.ptmx.Read(buf)
		if n > 0 {
			t.queue(buf[:n])
		}
		if err != nil {
			break
		}
	}
	close(t.wake)
	waitErr := t.cmd.Wait()
	code := t.cmd.ProcessState.ExitCode()
	meta, _ := json.Marshal(proto.TerminalMeta{Kind: "child_exited", ExitCode: &code})
	t.mu.Lock()
	t.flushLocked()
	t.fanout.Publish(blocks.Chunk{Meta: meta})
	t.followLocked(Output{Exited: true, Code: code})
	t.mu.Unlock()
	t.host.Emit("child_exited", exitData{ExitCode: code})
	var exitErr *exec.ExitError
	if waitErr != nil && !errors.As(waitErr, &exitErr) {
		t.host.SetStatus(proto.BlockFailed, waitErr)
		return
	}
	t.host.SetStatus(proto.BlockExited, nil)
}

func (t *Terminal) queue(p []byte) {
	t.pendMu.Lock()
	for len(t.pending) >= maxPending {
		t.drained.Wait()
	}
	t.pending = append(t.pending, p...)
	t.pendMu.Unlock()
	select {
	case t.wake <- struct{}{}:
	default:
	}
}

func (t *Terminal) feed() {
	for range t.wake {
		t.mu.Lock()
		t.flushLocked()
		t.mu.Unlock()
	}
}

func (t *Terminal) flushLocked() {
	t.pendMu.Lock()
	batch := t.pending
	t.pending, t.spare = t.spare[:0], nil
	t.drained.Broadcast()
	t.pendMu.Unlock()
	if len(batch) == 0 {
		return
	}
	t.vt.Write(batch)
	if t.fanout.HasSubscribers() || len(t.followers) > 0 {
		out := bytes.Clone(batch)
		t.fanout.Publish(blocks.Chunk{Bytes: out})
		t.followLocked(Output{Bytes: out})
	}
	if t.idle != nil {
		t.idle.Reset(compressIdle)
	}
	if cap(batch) <= maxSpare {
		t.pendMu.Lock()
		t.spare = batch[:0]
		t.pendMu.Unlock()
	}
}

func (t *Terminal) Event(_ context.Context, input proto.BlockInput) error {
	switch input.Name {
	case "input", "paste":
		var text string
		if err := jsonv2.Unmarshal(input.Data, &text); err != nil {
			return fmt.Errorf("%s data: %w", input.Name, err)
		}
		return t.Write([]byte(text))
	}
	return blocks.ErrUnknownInput
}

func (t *Terminal) Method(_ context.Context, name string, params json.RawMessage) (json.RawMessage, error) {
	if name != "resize" {
		return nil, blocks.ErrUnknownMethod
	}
	var size Size
	if err := jsonv2.Unmarshal(params, &size); err != nil {
		return nil, fmt.Errorf("resize params: %w", err)
	}
	if err := t.Resize(size); err != nil {
		return nil, err
	}
	return emptyObject, nil
}

func (t *Terminal) OpenStream(_ context.Context, subprotocol string) (blocks.Stream, error) {
	if subprotocol != proto.DataTerminalV1 {
		return nil, blocks.ErrNoStream
	}
	t.mu.Lock()
	defer t.mu.Unlock()
	t.flushLocked()
	snap, err := t.vt.Snapshot()
	if err != nil {
		return nil, fmt.Errorf("terminal snapshot: %w", err)
	}
	header, _ := json.Marshal(proto.TerminalMeta{Kind: "snapshot", Length: len(snap)})
	return t.fanout.Open(
		blocks.Chunk{Meta: header},
		blocks.Chunk{Bytes: snap},
		blocks.Chunk{Meta: marshalResizeMeta(t.size)},
	), nil
}

var emptyObject = json.RawMessage(`{}`)

func marshalResizeMeta(size Size) json.RawMessage {
	meta, _ := json.Marshal(proto.TerminalMeta{
		Kind: "resize", Rows: size.Rows, Cols: size.Cols,
		CellWidth: size.CellWidth, CellHeight: size.CellHeight,
	})
	return meta
}

func (t *Terminal) Close() error {
	t.mu.Lock()
	if t.idle != nil {
		t.idle.Stop()
	}
	t.closeFollowersLocked()
	t.mu.Unlock()
	t.fanout.Close()
	t.stop()
	err := t.ptmx.Close()
	t.vt.Close()
	return err
}

func defaultShell() string {
	if shell := os.Getenv("SHELL"); shell != "" {
		return shell
	}
	return "/bin/sh"
}
