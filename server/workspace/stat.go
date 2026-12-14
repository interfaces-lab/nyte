package workspace

import (
	"context"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"syscall"

	"github.com/interfaces-lab/nyte/server/api"
)

type statParams struct {
	api.Object
	Path string `json:"path"`
}

// Stat reports whether a path exists on the server and whether it is a folder.
type Stat struct {
	api.Object
	Exists bool `json:"exists"`
	Folder bool `json:"folder,omitzero"`
}

func (w *Workspace) stat(_ context.Context, _ api.Owner, p statParams) (Stat, error) {
	if !filepath.IsAbs(p.Path) {
		return Stat{}, &api.Error{Code: api.CodeBadRequest, Message: fmt.Sprintf("files.stat: path is %q; give an absolute path", p.Path)}
	}
	info, err := os.Stat(p.Path)
	if errors.Is(err, fs.ErrNotExist) || errors.Is(err, fs.ErrPermission) || errors.Is(err, syscall.ENOTDIR) {
		return Stat{}, nil
	}
	if err != nil {
		return Stat{}, refusal(err, p.Path)
	}
	return Stat{Exists: true, Folder: info.IsDir()}, nil
}
