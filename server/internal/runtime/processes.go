package runtime

import (
	"context"
	"errors"
	"fmt"
	"syscall"

	"github.com/interfaces-lab/nyte/server/blocks/terminal"
	"github.com/interfaces-lab/nyte/server/proto"
)

const (
	ipcProcessStart  = "process.start"
	ipcProcessInput  = "process.input"
	ipcProcessResize = "process.resize"
	ipcProcessSignal = "process.signal"
	ipcProcessClose  = "process.close"

	ipcProcessOutput = "process.output"
	ipcProcessExited = "process.exited"
)

var signals = map[string]syscall.Signal{
	"SIGHUP":  syscall.SIGHUP,
	"SIGINT":  syscall.SIGINT,
	"SIGTERM": syscall.SIGTERM,
	"SIGKILL": syscall.SIGKILL,
}

type processStart struct {
	Command []string          `json:"command"`
	Cwd     string            `json:"cwd"`
	Env     map[string]string `json:"env,omitempty"`
	Rows    uint16            `json:"rows"`
	Cols    uint16            `json:"cols"`
}

type processStarted struct {
	ID  string `json:"id"`
	PID int    `json:"pid"`
}

type processInput struct {
	ID   string `json:"id"`
	Data []byte `json:"data"`
}

type processResize struct {
	ID   string `json:"id"`
	Rows uint16 `json:"rows"`
	Cols uint16 `json:"cols"`
}

type processSignal struct {
	ID     string `json:"id"`
	Signal string `json:"signal"`
}

type processRef struct {
	ID string `json:"id"`
}

type processOutput struct {
	ID   string `json:"id"`
	Data []byte `json:"data,omitempty"`
	Gap  bool   `json:"gap,omitempty"`
}

type processExited struct {
	ID   string `json:"id"`
	Code int    `json:"code"`
}

type process struct {
	term *terminal.Terminal
	stop context.CancelFunc
}

func (r *Runtime) startProcess(ctx context.Context, params processStart) (processStarted, error) {
	term, follow, err := terminal.Start(ctx, terminal.Options{
		Command: params.Command, Cwd: params.Cwd, Env: params.Env,
		Rows: params.Rows, Cols: params.Cols,
	})
	if err != nil {
		return processStarted{}, proto.NewError(proto.ErrBadRequest, err.Error())
	}
	id := fmt.Sprintf("p%d", r.nextID.Add(1))
	pumpCtx, stop := context.WithCancel(context.Background())
	r.addProcess(id, &process{term: term, stop: stop})
	go r.pump(pumpCtx, id, term, follow)
	return processStarted{ID: id, PID: term.PID()}, nil
}

func (r *Runtime) inputProcess(_ context.Context, params processInput) (proto.Empty, error) {
	p, err := r.process(params.ID)
	if err != nil {
		return proto.Empty{}, err
	}
	return proto.Empty{}, p.term.Write(params.Data)
}

func (r *Runtime) resizeProcess(_ context.Context, params processResize) (proto.Empty, error) {
	p, err := r.process(params.ID)
	if err != nil {
		return proto.Empty{}, err
	}
	return proto.Empty{}, p.term.Resize(terminal.Size{Rows: params.Rows, Cols: params.Cols})
}

func (r *Runtime) signalProcess(_ context.Context, params processSignal) (proto.Empty, error) {
	sig, ok := signals[params.Signal]
	if !ok {
		return proto.Empty{}, proto.NewError(proto.ErrBadRequest, "unknown signal "+params.Signal)
	}
	p, err := r.process(params.ID)
	if err != nil {
		return proto.Empty{}, err
	}
	return proto.Empty{}, p.term.Signal(sig)
}

func (r *Runtime) closeProcess(_ context.Context, params processRef) (proto.Empty, error) {
	if p := r.removeProcess(params.ID); p != nil {
		p.stop()
		_ = p.term.Close()
	}
	return proto.Empty{}, nil
}

func (r *Runtime) addProcess(id string, p *process) {
	r.mu.Lock()
	defer r.mu.Unlock()
	r.processes[id] = p
}

func (r *Runtime) removeProcess(id string) *process {
	r.mu.Lock()
	defer r.mu.Unlock()
	p := r.processes[id]
	delete(r.processes, id)
	return p
}

func (r *Runtime) process(id string) (*process, error) {
	r.mu.RLock()
	defer r.mu.RUnlock()
	p := r.processes[id]
	if p == nil {
		return nil, proto.NewError(proto.ErrNotFound, "no process "+id)
	}
	return p, nil
}

type streamEnd int

const (
	endClosed streamEnd = iota
	endBehind
)

func (r *Runtime) pump(ctx context.Context, id string, term *terminal.Terminal, follow *terminal.Follower) {
	for r.forward(ctx, id, follow) == endBehind {
		r.notifyKernel(ipcProcessOutput, processOutput{ID: id, Gap: true})
		follow = term.Follow()
	}
}

func (r *Runtime) forward(ctx context.Context, id string, follow *terminal.Follower) streamEnd {
	defer follow.Close()
	for {
		out, err := follow.Next(ctx)
		switch {
		case errors.Is(err, terminal.ErrBehind):
			return endBehind
		case err != nil:
			return endClosed
		case out.Exited:
			r.notifyKernel(ipcProcessExited, processExited{ID: id, Code: out.Code})
		default:
			r.notifyKernel(ipcProcessOutput, processOutput{ID: id, Data: out.Bytes})
		}
	}
}

func (r *Runtime) notifyKernel(method string, params any) {
	if err := r.child.Conn.Notify(method, params); err != nil {
		r.log.Warn("notify kernel", "method", method, "err", err)
	}
}

func (r *Runtime) closeProcesses() {
	r.mu.Lock()
	processes := r.processes
	r.processes = map[string]*process{}
	r.mu.Unlock()
	for _, p := range processes {
		p.stop()
		_ = p.term.Close()
	}
}
