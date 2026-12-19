package attachments

import (
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"time"

	"github.com/interfaces-lab/nyte/server/chats"
)

// Pruned reports what [Attachments.Prune] removed.
type Pruned struct {
	// Uploads counts the uploads removed.
	Uploads int
	// Bytes is the size of their files together.
	Bytes int64
}

// Prune removes the uploads older than cutoff that no path in sent names, and
// the empty upload folders older than cutoff. It matches sent paths by their
// place inside the attachments folder, so a path saved before the home moved
// still keeps its upload.
func (a *Attachments) Prune(sent []string, cutoff time.Time) (Pruned, error) {
	var pruned Pruned
	named := make(map[string]struct{}, len(sent))
	for _, path := range sent {
		if inside, ok := chats.Uploaded(a.dir, path); ok {
			named[inside] = struct{}{}
		}
	}

	a.committing.Lock()
	defer a.committing.Unlock()

	folders, err := os.ReadDir(a.dir)
	if errors.Is(err, fs.ErrNotExist) {
		return pruned, nil
	}
	if err != nil {
		return pruned, err
	}

	for _, chat := range folders {
		if !chat.IsDir() || chat.Name() == ".partial" {
			continue
		}
		chatDir := filepath.Join(a.dir, chat.Name())
		uploads, err := os.ReadDir(chatDir)
		if err != nil {
			return pruned, err
		}
	upload:
		for _, upload := range uploads {
			if !upload.IsDir() {
				continue
			}
			folder := filepath.Join(chatDir, upload.Name())
			landed, err := os.ReadDir(folder)
			if err != nil {
				return pruned, err
			}
			if len(landed) == 0 {
				if info, err := upload.Info(); err == nil && info.ModTime().Before(cutoff) {
					_ = os.Remove(folder)
				}
				continue
			}
			var size int64
			for _, f := range landed {
				if _, kept := named[filepath.Join(chat.Name(), upload.Name(), f.Name())]; kept {
					continue upload
				}
				info, err := f.Info()
				if err != nil || !info.ModTime().Before(cutoff) {
					continue upload
				}
				size += info.Size()
			}
			if err := os.RemoveAll(folder); err != nil {
				return pruned, err
			}
			pruned.Uploads++
			pruned.Bytes += size
		}
		_ = os.Remove(chatDir)
	}
	return pruned, nil
}
