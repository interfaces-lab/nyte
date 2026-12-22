package tree

import (
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"github.com/interfaces-lab/nyte/server/internal/procinfo"
)

const clockDrift = 2 * time.Second

type Ledger struct {
	dir string
}

func OpenLedger(dir string, grace time.Duration) (*Ledger, error) {
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return nil, err
	}
	files, err := os.ReadDir(dir)
	if err != nil {
		return nil, err
	}

	var ending sync.WaitGroup
	errs := make([]error, len(files))
	for i, file := range files {
		ending.Go(func() {
			path := filepath.Join(dir, file.Name())
			recorded, err := os.ReadFile(path) //nolint:gosec // The ledger reads only its own directory.
			if err != nil {
				errs[i] = err
				return
			}
			left := recall(string(recorded))
			if err := left.End(grace); err != nil {
				errs[i] = fmt.Errorf("tree %s: %w", left.Tag, err)
				return
			}
			errs[i] = os.Remove(path)
		})
	}
	ending.Wait()
	return &Ledger{dir: dir}, errors.Join(errs...)
}

func (l *Ledger) Add(tag string) error {
	if l == nil {
		return nil
	}
	return os.WriteFile(l.path(tag), []byte(tag), 0o600)
}

func (l *Ledger) Lead(tag string, session int) error {
	if l == nil {
		return nil
	}
	started, err := procinfo.Started(session)
	if err != nil {
		return err
	}
	return os.WriteFile(l.path(tag), fmt.Appendf(nil, "%s\x00%d %d", tag, session, started.UnixMicro()), 0o600)
}

func recall(recorded string) Tree {
	tag, leader, _ := strings.Cut(recorded, "\x00")
	left := Tree{Tag: tag}
	var session int
	var micros int64
	if _, err := fmt.Sscanf(leader, "%d %d", &session, &micros); err != nil {
		return left
	}
	started := time.UnixMicro(micros)
	if booted, err := procinfo.Booted(); err != nil || started.Before(booted) {
		return left
	}
	// WARNING: a PID is used again. Another leader under this one means the session is someone else's.
	if now, err := procinfo.Started(session); err == nil && now.Sub(started).Abs() > clockDrift {
		return left
	}
	left.Session = session
	return left
}

func (l *Ledger) Remove(tag string) {
	if l == nil {
		return
	}
	_ = os.Remove(l.path(tag))
}

func (l *Ledger) path(tag string) string {
	sum := sha256.Sum256([]byte(tag))
	return filepath.Join(l.dir, hex.EncodeToString(sum[:16]))
}
