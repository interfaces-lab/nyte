package blocks

import (
	"context"
	"sync"
	"sync/atomic"
)

const fanoutQueue = 1024

type Fanout struct {
	mu      sync.Mutex
	streams []*fanoutStream
	closed  bool
}

func NewFanout() *Fanout {
	return &Fanout{}
}

func (f *Fanout) HasSubscribers() bool {
	f.mu.Lock()
	defer f.mu.Unlock()
	return len(f.streams) > 0
}

func (f *Fanout) Open(prelude ...Chunk) Stream {
	s := &fanoutStream{fanout: f, chunks: make(chan Chunk, fanoutQueue+len(prelude))}
	for _, c := range prelude {
		s.chunks <- c
	}
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.closed {
		close(s.chunks)
		return s
	}
	f.streams = append(f.streams, s)
	return s
}

func (f *Fanout) Publish(c Chunk) {
	f.mu.Lock()
	defer f.mu.Unlock()
	for i := 0; i < len(f.streams); {
		s := f.streams[i]
		select {
		case s.chunks <- c:
			i++
		default:
			s.overrun.Store(true)
			f.dropAt(i)
		}
	}
}

func (f *Fanout) Close() {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.closed = true
	for _, s := range f.streams {
		close(s.chunks)
	}
	clear(f.streams)
	f.streams = f.streams[:0]
}

func (f *Fanout) dropAt(i int) {
	s := f.streams[i]
	last := len(f.streams) - 1
	f.streams[i] = f.streams[last]
	f.streams[last] = nil
	f.streams = f.streams[:last]
	close(s.chunks)
}

type fanoutStream struct {
	fanout  *Fanout
	chunks  chan Chunk
	overrun atomic.Bool
}

func (s *fanoutStream) Next(ctx context.Context) (Chunk, error) {
	select {
	case c, ok := <-s.chunks:
		if ok {
			return c, nil
		}
		if s.overrun.Load() {
			return Chunk{}, ErrStreamOverrun
		}
		return Chunk{}, ErrClosed
	case <-ctx.Done():
		return Chunk{}, ctx.Err()
	}
}

func (s *fanoutStream) Close() error {
	s.fanout.mu.Lock()
	defer s.fanout.mu.Unlock()
	for i, cur := range s.fanout.streams {
		if cur == s {
			s.fanout.dropAt(i)
			break
		}
	}
	return nil
}
