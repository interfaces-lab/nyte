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

type watchParams struct {
	api.Object

	Folder string  `json:"folder"`
	After  *Cursor `json:"after,omitzero"`
}

type Change struct {
	api.Object

	Cursor   Cursor `json:"cursor"`
	Snapshot bool   `json:"snapshot,omitzero"`

	Repository *Repository `json:"repository,omitzero"`

	Files   []File   `json:"files"`
	Removed []string `json:"removed"`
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

	stamp stamp
}

type follower struct {
	folder string
	after  *Cursor
	sent   *status

	none bool
}

func (w *Workspace) status(ctx context.Context, _ api.Owner, p folderParams) (Change, error) {
	if repo, err := w.repository(ctx, p.Folder); err == nil {
		repo.stream.Flush()
	}

	change, _, _, err := w.next(ctx, &follower{folder: p.Folder})

	return change, err
}

func (w *Workspace) watch(ctx context.Context, _ api.Owner, p watchParams, emit func(Change) error) (api.None, error) {
	following := &follower{folder: p.Folder, after: p.After}

	for {
		change, moved, wake, err := w.next(ctx, following)
		if err != nil {
			return api.None{}, err
		}

		if moved {
			if err := emit(change); err != nil {
				return api.None{}, err
			}
		}

		if wake == nil {
			select {
			case <-time.After(lookEvery):
			case <-ctx.Done():
				return api.None{}, ctx.Err()
			}

			continue
		}

		select {
		case <-wake:
		case <-ctx.Done():
			return api.None{}, ctx.Err()
		}

		select {
		case <-time.After(settleFor):
		case <-ctx.Done():
			return api.None{}, ctx.Err()
		}
	}
}

func (w *Workspace) next(ctx context.Context, following *follower) (change Change, moved bool, wake <-chan struct{}, err error) {
	repo, err := w.repository(ctx, following.folder)
	if refused, ok := errors.AsType[*api.Error](err); ok && refused.Code == api.CodeNotFound {
		return following.absent()
	}

	if err != nil {
		return Change{}, false, nil, err
	}

	wake = repo.wait()

	status, cursor, err := repo.current(ctx)
	if err != nil && repo.gone(ctx) {
		w.forget(repo)

		return following.absent()
	}

	if err != nil {
		return Change{}, false, nil, err
	}

	previous, resumed := following.sent, following.after != nil && *following.after == cursor
	following.sent, following.after, following.none = status, nil, false

	change = Change{Cursor: cursor, Repository: &status.repository}

	switch {
	case previous == status || (previous == nil && resumed):
		return change, false, wake, nil
	case previous == nil:
		change.Snapshot = true
		change.Files, change.Removed = difference(nil, status.files)
	default:
		change.Files, change.Removed = difference(previous.files, status.files)
	}

	return change, true, wake, nil
}

func (f *follower) absent() (Change, bool, <-chan struct{}, error) {
	told := f.none
	f.sent, f.after, f.none = nil, nil, true

	return Change{Snapshot: true}, !told, nil, nil
}

func difference(held, files []File) (changed []File, removed []string) {
	for _, file := range files {
		for len(held) > 0 && held[0].Path < file.Path {
			removed = append(removed, held[0].Path)
			held = held[1:]
		}

		if len(held) > 0 && held[0].Path == file.Path {
			same := held[0] == file
			held = held[1:]

			if same {
				continue
			}
		}

		changed = append(changed, file)
	}

	for _, file := range held {
		removed = append(removed, file.Path)
	}

	return changed, removed
}
