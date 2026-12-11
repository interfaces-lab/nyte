package tree

import (
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"sync"
	"time"
)

// Ledger records the trees a server starts, one file per tag in a directory,
// so the next server to start ends what a crash left running.
type Ledger struct {
	dir string
}

// OpenLedger ends every tree recorded in dir and forgets it, then returns the
// ledger that records new trees there. A tree that won't end stays recorded,
// and the error names it.
func OpenLedger(dir string, grace time.Duration) (*Ledger, error) {
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return nil, err
	}
	recorded, err := os.ReadDir(dir)
	if err != nil {
		return nil, err
	}

	var ending sync.WaitGroup
	errs := make([]error, len(recorded))
	for i, file := range recorded {
		ending.Go(func() {
			path := filepath.Join(dir, file.Name())
			tag, err := os.ReadFile(path) //nolint:gosec // The ledger reads only its own directory.
			if err != nil {
				errs[i] = err
				return
			}
			if err := (Tree{Tag: string(tag)}).End(grace); err != nil {
				errs[i] = fmt.Errorf("tree %s: %w", tag, err)
				return
			}
			errs[i] = os.Remove(path)
		})
	}
	ending.Wait()
	return &Ledger{dir: dir}, errors.Join(errs...)
}

// Add records tag before anything carrying it starts. A nil ledger records
// nothing.
func (l *Ledger) Add(tag string) error {
	if l == nil {
		return nil
	}
	return os.WriteFile(l.path(tag), []byte(tag), 0o600)
}

// Remove forgets tag once its tree has ended.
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
