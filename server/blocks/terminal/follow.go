package terminal

import (
	"context"
	"errors"
	"sync/atomic"

	"github.com/interfaces-lab/nyte/server/blocks"
)

const followQueue = 1024

var ErrBehind = errors.New("terminal: follower fell behind")

type Output struct {
	Bytes  []byte
	Exited bool
	Code   int
}

type Follower struct {
	t      *Terminal
	out    chan Output
	behind atomic.Bool
}

func (t *Terminal) Follow() *Follower {
	t.mu.Lock()
	defer t.mu.Unlock()
	t.flushLocked()
	return t.follow()
}

func (t *Terminal) follow() *Follower {
	f := &Follower{t: t, out: make(chan Output, followQueue)}
	t.followers[f] = struct{}{}
	return f
}

func (f *Follower) Next(ctx context.Context) (Output, error) {
	select {
	case out, ok := <-f.out:
		if ok {
			return out, nil
		}
		if f.behind.Load() {
			return Output{}, ErrBehind
		}
		return Output{}, blocks.ErrClosed
	case <-ctx.Done():
		return Output{}, ctx.Err()
	}
}

func (f *Follower) Close() {
	f.t.mu.Lock()
	defer f.t.mu.Unlock()
	if _, ok := f.t.followers[f]; ok {
		delete(f.t.followers, f)
		close(f.out)
	}
}

func (t *Terminal) followLocked(out Output) {
	for f := range t.followers {
		select {
		case f.out <- out:
		default:
			f.behind.Store(true)
			delete(t.followers, f)
			close(f.out)
		}
	}
}

func (t *Terminal) closeFollowersLocked() {
	for f := range t.followers {
		delete(t.followers, f)
		close(f.out)
	}
}
