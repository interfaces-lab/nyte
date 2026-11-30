package plugin

import (
	"context"
	"encoding/json"
	jsonv2 "encoding/json/v2"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"os"
	"os/exec"
	"sync"

	"github.com/interfaces-lab/nyte/server/blocks"
	"github.com/interfaces-lab/nyte/server/proto"
)

type Process struct {
	child  *Child
	schema proto.CreatorSchema
	log    *slog.Logger

	data DataParams

	mu     sync.RWMutex
	blocks map[proto.BlockID]*block
}

func Launch(ctx context.Context, log *slog.Logger, path string, args ...string) (*Process, error) {
	p := &Process{log: log.With("plugin", path), blocks: map[proto.BlockID]*block{}}
	child, err := Start(ctx, path, args, NotifyOnly(p.notify), p.exited)
	if err != nil {
		return nil, err
	}
	p.child = child
	if err := child.Conn.Call(ctx, MethodDescribe, nil, &p.schema); err != nil {
		_ = child.Close()
		return nil, fmt.Errorf("describe plugin %s: %w", path, err)
	}
	if p.schema.Creator == "" {
		_ = child.Close()
		return nil, fmt.Errorf("plugin %s described no creator name", path)
	}
	p.log = p.log.With("creator", p.schema.Creator)
	return p, nil
}

func (p *Process) Schema() proto.CreatorSchema { return p.schema }

func (p *Process) Create(ctx context.Context, params blocks.CreateParams) (blocks.Block, error) {
	b := &block{process: p, id: params.ID, host: params.Host, streams: map[string]*blocks.Fanout{}}
	for _, subprotocol := range p.schema.DataProtocols {
		b.streams[subprotocol] = blocks.NewFanout()
	}
	p.mu.Lock()
	p.blocks[params.ID] = b
	p.mu.Unlock()
	err := p.child.Conn.Call(ctx, MethodCreate, &CreateParams{
		Block: params.ID, Session: params.Session, Flavor: params.Flavor, Options: params.Options, State: params.State,
	}, nil)
	if err != nil {
		p.forget(params.ID)
		return nil, err
	}
	return b, nil
}

func (p *Process) Close() error { return p.child.Close() }

func (p *Process) exited(err error) {
	p.mu.Lock()
	running := p.blocks
	p.blocks = map[proto.BlockID]*block{}
	p.mu.Unlock()
	for _, b := range running {
		b.end()
		b.host.SetStatus(proto.BlockFailed, err)
	}
}

func (p *Process) notify(m Message) {
	if err := p.dispatch(m); err != nil {
		p.log.Warn("bad plugin notification", "method", m.Method, "err", err)
	}
}

func (p *Process) lookupBlock(id proto.BlockID) (*block, error) {
	p.mu.RLock()
	b := p.blocks[id]
	p.mu.RUnlock()
	if b == nil {
		return nil, fmt.Errorf("unknown block %q", id)
	}
	return b, nil
}

func (p *Process) dispatch(m Message) error {
	switch m.Method {
	case NotifyEmit:
		var params EmitParams
		if err := jsonv2.Unmarshal(m.Params, &params, ipcDecodeOpts); err != nil {
			return fmt.Errorf("decode emit: %w", err)
		}
		b, err := p.lookupBlock(params.Block)
		if err != nil {
			return err
		}
		b.host.Emit(params.Name, params.Data)
	case NotifyStatus:
		var params StatusParams
		if err := jsonv2.Unmarshal(m.Params, &params, ipcDecodeOpts); err != nil {
			return fmt.Errorf("decode status: %w", err)
		}
		b, err := p.lookupBlock(params.Block)
		if err != nil {
			return err
		}
		var statusErr error
		if params.Error != "" {
			statusErr = errors.New(params.Error)
		}
		b.host.SetStatus(params.Status, statusErr)
	case NotifyData:
		p.data = DataParams{}
		if err := jsonv2.Unmarshal(m.Params, &p.data, ipcDecodeOpts); err != nil {
			return fmt.Errorf("decode data: %w", err)
		}
		params := p.data
		p.data = DataParams{}
		b, err := p.lookupBlock(params.Block)
		if err != nil {
			return err
		}
		fanout := b.streams[params.Subprotocol]
		if fanout == nil {
			return fmt.Errorf("subprotocol %q isn't in the plugin's schema", params.Subprotocol)
		}
		fanout.Publish(blocks.Chunk{Bytes: params.Bytes, Meta: params.Meta})
	default:
		return fmt.Errorf("unknown notification %q", m.Method)
	}
	return nil
}

func (p *Process) forget(id proto.BlockID) {
	p.mu.Lock()
	defer p.mu.Unlock()
	delete(p.blocks, id)
}

type block struct {
	process *Process
	id      proto.BlockID
	host    blocks.Host
	streams map[string]*blocks.Fanout
}

func (b *block) Event(ctx context.Context, input proto.BlockInput) error {
	return b.process.child.Conn.Call(ctx, MethodEvent, &EventParams{Block: b.id, Input: input}, nil)
}

func (b *block) Method(ctx context.Context, name string, params json.RawMessage) (json.RawMessage, error) {
	var result json.RawMessage
	err := b.process.child.Conn.Call(ctx, MethodMethod, &MethodParams{Block: b.id, Method: name, Params: params}, &result)
	return result, err
}

func (b *block) OpenStream(_ context.Context, subprotocol string) (blocks.Stream, error) {
	fanout := b.streams[subprotocol]
	if fanout == nil {
		return nil, blocks.ErrNoStream
	}
	return fanout.Open(), nil
}

func (b *block) Close() error {
	b.process.forget(b.id)
	b.end()
	return b.process.child.Conn.Call(context.Background(), MethodClose, &BlockParams{Block: b.id}, nil)
}

func (b *block) end() {
	for _, fanout := range b.streams {
		fanout.Close()
	}
}

type Child struct {
	Conn  *Conn
	stop  context.CancelFunc
	stdin io.WriteCloser
	ended chan struct{}
}

func Start(ctx context.Context, path string, args []string, h Handler, exited func(error)) (*Child, error) {
	life, stop := context.WithCancel(context.WithoutCancel(ctx))
	cmd := exec.CommandContext(life, path, args...) //nolint:gosec // The operator names the child on the command line.
	cmd.Stderr = os.Stderr
	stdin, err := cmd.StdinPipe()
	if err != nil {
		stop()
		return nil, fmt.Errorf("child stdin: %w", err)
	}
	stdout, err := cmd.StdoutPipe()
	if err != nil {
		stop()
		return nil, fmt.Errorf("child stdout: %w", err)
	}
	if err := cmd.Start(); err != nil {
		stop()
		return nil, fmt.Errorf("start %s: %w", path, err)
	}
	c := &Child{Conn: NewConn(stdin), stop: stop, stdin: stdin, ended: make(chan struct{})}
	go func() {
		readErr := c.Conn.Serve(stdout, h)
		waitErr := cmd.Wait()
		exited(fmt.Errorf("%s exited: %w", path, errors.Join(readErr, waitErr)))
		close(c.ended)
	}()
	return c, nil
}

func (c *Child) Close() error {
	_ = c.stdin.Close()
	c.stop()
	<-c.ended
	return nil
}
