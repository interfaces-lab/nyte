package workspaces

import (
	"context"
	"fmt"
	"slices"
	"strings"
	"time"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/internal/abs"
	"github.com/interfaces-lab/nyte/server/internal/id"
	"github.com/interfaces-lab/nyte/server/store"
	"github.com/interfaces-lab/nyte/server/workspace"
)

const cloneTellsEvery = 200 * time.Millisecond

type cloneParams struct {
	api.Object

	ID   id.Workspace `json:"id"`
	URL  string       `json:"url"`
	Path abs.Path     `json:"path"`
	Name string       `json:"name,omitzero"`
}

type cloneStep struct {
	api.Object

	Phase   string `json:"phase"`
	Percent *int   `json:"percent,omitzero"`
}

func (w *Workspaces) cloneWorkspace(ctx context.Context, owner api.Owner, params cloneParams, emit func(cloneStep) error) (workspaceResult, error) {
	switch {
	case strings.TrimSpace(params.URL) == "":
		return workspaceResult{}, &api.Error{Code: api.CodeBadRequest, Message: "workspaces.clone: give the repository's url"}
	case strings.HasPrefix(params.URL, "-"):
		return workspaceResult{}, &api.Error{Code: api.CodeBadRequest, Message: fmt.Sprintf("workspaces.clone: %q is no address of a repository", params.URL)}
	case params.Name != "" && strings.TrimSpace(params.Name) == "":
		return workspaceResult{}, &api.Error{Code: api.CodeBadRequest, Message: "workspaces.clone: give a name"}
	}
	path := string(params.Path)
	add := addParams{ID: params.ID, Path: params.Path, Name: params.Name}

	done, err := w.cloning.Take(ctx, path)
	if err != nil {
		return workspaceResult{}, err
	}
	defer done()

	records, err := store.Setting[[]workspaceRecord](ctx, w.store, workspacesSetting)
	if err != nil {
		return workspaceResult{}, err
	}
	// workspaces.add answers for an ID or a path a workspace has.
	if len(records) >= workspaceLimit || slices.ContainsFunc(records, func(r workspaceRecord) bool { return r.ID == params.ID || r.Path == path }) {
		return w.addWorkspace(ctx, owner, add)
	}

	ctx, stop := context.WithCancel(ctx)
	defer stop()
	var last cloneStep
	var told time.Time
	undo, err := workspace.Clone(ctx, params.URL, path, func(phase string, percent *int) {
		whole := percent != nil && *percent == 100 && (last.Percent == nil || *last.Percent != 100)
		if phase == last.Phase && !whole && time.Since(told) < cloneTellsEvery {
			return
		}
		last, told = cloneStep{Phase: phase, Percent: percent}, time.Now()
		if emit(last) != nil {
			stop()
		}
	})
	if err != nil {
		return workspaceResult{}, err
	}
	// The clone is whole, so a call canceled from here on still adds it.
	added, err := w.addWorkspace(context.WithoutCancel(ctx), owner, add)
	if err != nil {
		undo()
	}
	return added, err
}
