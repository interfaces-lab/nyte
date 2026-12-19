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
// so the next server to start ends what a crash left running. A nil Ledger
// records nothing. It is safe for concurrent use.
type Ledger struct {
	dir string
}

// OpenLedger ends every tree recorded in dir and forgets it, then returns the
// ledger that records new trees there. Each tree gets grace to exit after
// SIGTERM, as in [Tree.End]. A tree that won't end stays recorded, and
// OpenLedger returns the ledger with an error that names the tree.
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

// Add records tag. Call it before anything carrying the tag starts.
func (l *Ledger) Add(tag string) error {
	if l == nil {
		return nil
	}
	return os.WriteFile(l.path(tag), []byte(tag), 0o600)
}

// Remove forgets tag. Call it once the tag's tree has ended.
func (l *Ledger) Remove(tag string) {
	if l == nil {
		return
	}
	_ = os.Remove(l.path(tag))
}

// path returns the file that records tag. Its name is a hash of the tag, so
// any tag makes a safe file name.
func (l *Ledger) path(tag string) string {
	sum := sha256.Sum256([]byte(tag))
	return filepath.Join(l.dir, hex.EncodeToString(sum[:16]))
}
