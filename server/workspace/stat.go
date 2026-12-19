package workspace

import (
	"context"
	"errors"
	"io/fs"
	"os"
	"syscall"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/internal/abs"
)

type statParams struct {
	api.Object
	Path abs.Path `json:"path"`
}

// Stat reports whether a path exists on the server and whether it is a folder.
type Stat struct {
	api.Object
	Exists bool `json:"exists"`
	Folder bool `json:"folder,omitzero"`
}

func (w *Workspace) stat(_ context.Context, _ api.Owner, p statParams) (Stat, error) {
	info, err := os.Stat(string(p.Path))
	if errors.Is(err, fs.ErrNotExist) || errors.Is(err, fs.ErrPermission) || errors.Is(err, syscall.ENOTDIR) {
		return Stat{}, nil
	}
	if err != nil {
		return Stat{}, refusal(err, string(p.Path))
	}
	return Stat{Exists: true, Folder: info.IsDir()}, nil
}
