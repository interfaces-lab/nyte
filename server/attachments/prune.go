package attachments

import (
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"time"

	"github.com/interfaces-lab/nyte/server/chats"
)

// Pruned reports how many unreferenced uploads and bytes Prune removed.
type Pruned struct {
	Uploads int
	Bytes   int64
}

// Prune removes unreferenced uploads older than cutoff whose files are not in
// sent. It matches sent paths by their place inside the attachments folder, so
// paths saved under the home's old path still keep their uploads after it moves.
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
