package vt

import (
	"errors"
	"fmt"
	"sync"

	"go.mitchellh.com/libghostty"
)

const (
	DefaultScrollback = 10_000
	continuationLimit = 64 << 10
)

var ErrClosed = errors.New("vt: terminal closed")

type Size struct {
	Cols, Rows            uint16
	CellWidth, CellHeight uint16
}

type Options struct {
	Scrollback int
}

type Terminal struct {
	mu   sync.Mutex
	term *libghostty.Terminal
}

func New(size Size, opts Options) (*Terminal, error) {
	scrollback := opts.Scrollback
	if scrollback <= 0 {
		scrollback = DefaultScrollback
	}

	term, err := libghostty.NewTerminal(
		libghostty.WithSize(size.Cols, size.Rows),
		libghostty.WithMaxScrollbackLines(uint(scrollback)),
		libghostty.WithMaxScrollbackBytes(^uint(0)),
		libghostty.WithContinuationMaxBytes(continuationLimit),
		libghostty.WithModeDefault(libghostty.ModeGraphemeCluster, true),
	)
	if err != nil {
		return nil, fmt.Errorf("vt: new terminal: %w", err)
	}

	t := &Terminal{term: term}

	if err := t.Resize(size); err != nil {
		_ = t.Close()

		return nil, err
	}

	return t, nil
}

func (t *Terminal) Write(p []byte) {
	t.mu.Lock()
	defer t.mu.Unlock()

	if t.term != nil {
		t.term.VTWrite(p)
	}
}

func (t *Terminal) Resize(size Size) error {
	t.mu.Lock()
	defer t.mu.Unlock()

	if t.term == nil {
		return ErrClosed
	}

	if err := t.term.Resize(size.Cols, size.Rows, uint32(size.CellWidth), uint32(size.CellHeight)); err != nil {
		return fmt.Errorf("vt: resize to %dx%d: %w", size.Cols, size.Rows, err)
	}

	return nil
}

func (t *Terminal) Snapshot() ([]byte, error) {
	t.mu.Lock()
	defer t.mu.Unlock()

	if t.term == nil {
		return nil, ErrClosed
	}

	snap, err := t.term.Snapshot()
	if err != nil {
		return nil, fmt.Errorf("vt: snapshot: %w", err)
	}

	return snap, nil
}

func (t *Terminal) Compress() {
	var last uint64

	for first := true; ; first = false {
		t.mu.Lock()

		if t.term == nil {
			t.mu.Unlock()

			return
		}

		activity, err := t.term.CompressionActivity()
		if err != nil || (!first && activity != last) {
			t.mu.Unlock()

			return
		}

		result, err := t.term.Compress(libghostty.TerminalCompressionIncremental)
		last, _ = t.term.CompressionActivity()
		t.mu.Unlock()

		if err != nil || result != libghostty.TerminalCompressionPending {
			return
		}
	}
}

func (t *Terminal) Close() error {
	t.mu.Lock()
	defer t.mu.Unlock()

	if t.term == nil {
		return nil
	}

	t.term.Close()
	t.term = nil

	return nil
}
