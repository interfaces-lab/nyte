package workspace

import (
	"context"
	"errors"
	"time"

	"github.com/interfaces-lab/nyte/server/api"
)

const (
	settleFor = 40 * time.Millisecond
	lookEvery = 2 * time.Second
)

type (
	watchParams struct {
		api.Object
		Folder string  `json:"folder"`
		After  *Cursor `json:"after,omitzero"`
	}
	follower struct {
		folder       string
		after        *Cursor
		sent         *status
		letGo        func()
		none, failed bool
	}
)

type Change struct {
	api.Object
	Cursor     Cursor      `json:"cursor"`
	Snapshot   bool        `json:"snapshot,omitzero"`
	Repository *Repository `json:"repository,omitzero"`
	Files      []File      `json:"files"`
	Removed    []string    `json:"removed"`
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
	f.sent, f.after, f.none = nil, nil, true
	return Change{Snapshot: true}, !told, nil, nil
}

func (w *Workspace) status(ctx context.Context, _ api.Owner, p folderParams) (Change, error) {
	if repo, letGo, err := w.repository(ctx, p.Folder); err == nil {
		defer letGo()
		repo.stream.Flush()
	}
	following := &follower{folder: p.Folder, failed: true}
	defer following.hold(nil)
	change, _, _, err := w.next(ctx, following)
	return change, err
}

func (w *Workspace) watch(ctx context.Context, _ api.Owner, p watchParams, emit func(Change) error) (api.None, error) {
	following := &follower{folder: p.Folder, after: p.After}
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
	previous, resumed := following.sent, following.after != nil && *following.after == cursor
	following.sent, following.after, following.none = now, nil, false
	change := Change{Cursor: cursor, Repository: &now.repository}
	switch {
	case previous == now || (previous == nil && resumed):
		return change, false, wake, nil
	case previous == nil:
		change.Snapshot, change.Files = true, now.files
	default:
		prev, cur := previous.files, now.files
		i, j := 0, 0
		for i < len(prev) && j < len(cur) {
			switch {
			case prev[i].Path == cur[j].Path:
				if prev[i] != cur[j] {
					change.Files = append(change.Files, cur[j])
				}
				i++
				j++
			case prev[i].Path < cur[j].Path:
				change.Removed = append(change.Removed, prev[i].Path)
				i++
			default:
				change.Files = append(change.Files, cur[j])
				j++
			}
		}
		for ; i < len(prev); i++ {
			change.Removed = append(change.Removed, prev[i].Path)
		}
		if j < len(cur) {
			change.Files = append(change.Files, cur[j:]...)
		}
	}
	return change, true, wake, nil
}
