package workspace

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json/v2"
	"errors"
	"fmt"
	"slices"
	"time"

	"github.com/interfaces-lab/nyte/server/api"
)

const (
	settleFor = 40 * time.Millisecond
	lookEvery = 2 * time.Second
)

type follower struct {
	folder       string
	limit        int
	sent         *status
	letGo        func()
	none, failed bool
}

type Change struct {
	api.Object
	Cursor     Cursor      `json:"cursor"`
	Repository *Repository `json:"repository,omitzero"`
	Files      []File      `json:"files"`
	More       int         `json:"more,omitzero"`
}

type Repository struct {
	Root      string    `json:"root"`
	Head      string    `json:"head,omitzero"`
	Branch    string    `json:"branch,omitzero"`
	Upstream  *Upstream `json:"upstream,omitzero"`
	Operation string    `json:"operation,omitzero"`
}

type Upstream struct {
	Name   string `json:"name"`
	Ahead  int    `json:"ahead"`
	Behind int    `json:"behind"`
}

type File struct {
	ID       string `json:"id"`
	Path     string `json:"path"`
	Status   string `json:"status"`
	Index    string `json:"index,omitzero"`
	Worktree string `json:"worktree,omitzero"`
	Conflict string `json:"conflict,omitzero"`
	From     string `json:"from,omitzero"`
	stamp    stamp
}

func (f *follower) hold(release func()) {
	old := f.letGo
	f.letGo = release
	if old != nil {
		old()
	}
}

func (f *follower) absent() (Change, bool, <-chan struct{}, error) {
	f.hold(nil)
	told := f.none
	f.sent, f.none = nil, true
	return Change{}, !told, nil, nil
}

func (w *Workspace) status(ctx context.Context, _ api.Owner, p folderParams) (Change, error) {
	if repo, letGo, err := w.repository(ctx, string(p.Folder)); err == nil {
		defer letGo()
		repo.stream.Flush()
	}
	following := &follower{folder: string(p.Folder), failed: true}
	defer following.hold(nil)
	change, _, _, err := w.next(ctx, following)
	return change, err
}

func (w *Workspace) watch(ctx context.Context, _ api.Owner, p folderParams, emit func(Change) error) (api.None, error) {
	following := &follower{folder: string(p.Folder), limit: 500}
	defer following.hold(nil)
	for {
		change, moved, wake, err := w.next(ctx, following)
		if err != nil {
			return api.None{}, err
		}
		if moved {
			if emitErr := emit(change); emitErr != nil {
				return api.None{}, emitErr
			}
		}
		var pause <-chan time.Time
		if wake == nil {
			pause = time.After(lookEvery)
		}
		select {
		case <-wake:
			if waitErr := sleepCtx(ctx, settleFor); waitErr != nil {
				return api.None{}, waitErr
			}
		case <-pause:
		case <-ctx.Done():
			return api.None{}, ctx.Err()
		}
	}
}

func (w *Workspace) next(ctx context.Context, following *follower) (Change, bool, <-chan struct{}, error) {
	repo, letGo, err := w.repository(ctx, following.folder)
	if refused, ok := errors.AsType[*api.Error](err); ok && refused.Code == api.CodeNotFound {
		return following.absent()
	}
	if err != nil {
		following.hold(nil)
		return Change{}, false, nil, err
	}
	following.hold(letGo)
	wake := repo.wait()
	now, cursor, err := repo.current(ctx)
	if ctx.Err() != nil {
		following.hold(nil)
		return Change{}, false, nil, ctx.Err()
	}
	if err != nil {
		if found, locErr := locate(ctx, repo.root); locErr != nil || found.root != repo.root {
			w.forget(repo)
			return following.absent()
		}
		following.hold(nil)
		if following.failed {
			return Change{}, false, nil, err
		}
		following.failed = true
		return Change{}, false, nil, nil
	}
	following.failed = false
	if following.sent == now {
		return Change{}, false, wake, nil
	}
	following.sent, following.none = now, false
	// The repository shares its status with every reader. Only the copy sent
	// over the socket needs a patch id for each visible file.
	files := now.files
	if following.limit > 0 && len(files) > following.limit {
		files = files[:following.limit]
	}
	change := Change{Cursor: cursor, Repository: &now.repository, Files: slices.Clone(files)}
	size := 2 // The brackets around files.
	for i := range change.Files {
		file := &change.Files[i]
		sum := sha256.Sum256(fmt.Appendf(nil, "%s\x00%s\x00%s\x00%s\x00%s\x00%v", file.Path, file.From, file.Index, file.Worktree, file.Conflict, file.stamp))
		file.ID = hex.EncodeToString(sum[:8])
		if following.limit == 0 {
			continue
		}
		encoded, marshalErr := json.Marshal(file)
		if marshalErr != nil {
			return Change{}, false, nil, marshalErr
		}
		if i > 0 {
			size++
		}
		size += len(encoded)
		if size > 64<<10 {
			change.Files = change.Files[:i]
			break
		}
	}
	change.More = len(now.files) - len(change.Files)
	return change, true, wake, nil
}
