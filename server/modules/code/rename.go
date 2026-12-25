package code

import (
	"cmp"
	"context"
	"slices"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/modules/language"
	"github.com/interfaces-lab/nyte/server/workspace"
)

var renames = operation{"rename", "textDocument/rename", "renameProvider"}

type (
	renameParams struct {
		symbolParams
		planParams
		NewName string `json:"new_name"`
	}
	renameResult struct {
		api.Object
		Changes []Change `json:"changes" jsonschema:"one for each file the rename changes, sorted by path"`
		Applied bool     `json:"applied" jsonschema:"the changes were made"`
		ID      string   `json:"id,omitzero" jsonschema:"names the edit by what it changes: the same files and texts give the same id"`
		Answer  Answer   `json:"answer"`
	}
)

func (c *Code) rename(ctx context.Context, _ api.Owner, p renameParams) (renameResult, error) {
	if p.NewName == "" {
		return renameResult{}, &api.Error{Code: api.CodeBadRequest, Message: "new_name is empty; give the symbol's new name"}
	}
	q := c.ask(ctx, string(p.Folder))
	defer q.done()
	t, err := q.target(p.symbolParams)
	if because, ok := unavailableAnswer(err); ok {
		return renameResult{Answer: because}, nil
	}
	switch {
	case err != nil:
		return renameResult{}, err
	case !renames.offeredBy(t.server):
		return renameResult{Answer: q.lacks(t.server, renames)}, nil
	case !refers.offeredBy(t.server):
		return renameResult{Answer: q.lacks(t.server, refers)}, nil
	}
	server := t.server
	// The provider renames only in code it has loaded, so load every file that could use the symbol first.
	found, err := q.uses(t)
	if refused(err) {
		return renameResult{Answer: q.unavailable(server.Name(), firstLine(err.Error()))}, nil
	}
	if err != nil {
		return renameResult{}, err
	}
	if found.outside != "" {
		return renameResult{Answer: q.unavailable(server.Name(), cmp.Or(p.Symbol, t.name)+" is declared outside the folder's own files, in "+q.rel(found.outside))}, nil
	}
	if err := q.showUses(server, found); err != nil {
		return renameResult{}, err
	}
	// A twin is renamed with the symbol.
	declared := slices.Concat(found.declared, found.twins)
	edit, because, err := q.renameAt(server, t.place, p.NewName)
	if err != nil {
		return renameResult{}, err
	}
	if because != nil {
		return renameResult{Answer: *because}, nil
	}
	made, err := q.plan(server, edit)
	if err != nil {
		return renameResult{}, err
	}

	// Uses left untouched may belong to another build view; retry from each such file.
	left := untouchedUses(made.planned, found.places)
	mine := map[place]bool{}
	for _, use := range left {
		if mine[use] = slices.Contains(declared, use); mine[use] || !defines.offeredBy(server) {
			continue
		}
		leads, err := q.definitionAt(server, use)
		if err != nil {
			return renameResult{}, err
		}
		mine[use] = slices.ContainsFunc(leads, func(to place) bool { return slices.Contains(declared, to) })
	}
	from := map[string]bool{}
	for _, use := range found.places {
		if !mine[use] || from[use.file] || !slices.Contains(left, use) {
			continue
		}
		from[use.file] = true
		more, because, err := q.renameAt(server, use, p.NewName)
		if err != nil {
			return renameResult{}, err
		}
		if because != nil {
			continue
		}
		if err := edit.Join(more); err != nil {
			return renameResult{}, &api.Error{Code: api.CodeConflict, Message: server.Name() + " answers the rename differently from " + q.rel(use.file) + ": " + err.Error() + "; nothing was changed"}
		}
		if made, err = q.plan(server, edit); err != nil {
			return renameResult{}, err
		}
		left = untouchedUses(made.planned, found.places)
	}
	var kept []string
	for _, use := range left {
		if mine[use] && !slices.Contains(kept, use.file) {
			kept = append(kept, use.file)
		}
	}
	if len(kept) > 0 {
		q.skipFiles("uses in ", kept, "the edit "+server.Name()+" answers leaves them as they are")
	}
	checked := found.checked
	if len(found.twins) > 0 && !slices.ContainsFunc(found.twins, func(twin place) bool { return slices.Contains(kept, twin.file) }) {
		checked += ", and renamed there"
	}

	result := renameResult{ID: made.id, Answer: q.answer(server.Name(), checked)}
	result.Changes, result.Applied, err = q.carry(server, made, p.planParams, result.Answer)
	return result, err
}

func requestRename(ctx context.Context, server *language.Server, at place, newName, nothingMsg string) (*language.Edit, error) {
	if string(server.Capability("renameProvider.prepareProvider")) == "true" {
		able, err := server.Request(ctx, "textDocument/prepareRename", textDocPos(at))
		if err != nil {
			return nil, err
		}
		if able.Kind() == 'n' {
			return nil, &api.Error{Code: api.CodeBadRequest, Message: nothingMsg}
		}
	}
	params := textDocPos(at)
	params["newName"] = newName
	answer, err := server.Request(ctx, renames.method, params)
	if err != nil {
		return nil, err
	}
	if answer.Kind() == 'n' {
		return nil, &api.Error{Code: api.CodeBadRequest, Message: nothingMsg}
	}
	return language.ReadEdit(answer)
}

func (q *query) renameAt(server *language.Server, at place, newName string) (*language.Edit, *Answer, error) {
	var edit *language.Edit
	err := q.askShowingOnRefusal(server, at.file, func() (err error) {
		edit, err = requestRename(q.ctx, server, at, newName, server.Name()+" renames nothing at this place")
		return err
	})
	if refused(err) {
		return nil, new(q.unavailable(server.Name(), refusalLines(err))), nil
	}
	return edit, nil, err
}

func untouchedUses(planned []language.Planned, uses []place) []place {
	spans := map[string][]workspace.Span{}
	for _, file := range planned {
		spans[file.File] = file.Spans
	}
	return slices.DeleteFunc(slices.Clone(uses), func(use place) bool {
		return slices.ContainsFunc(spans[use.file], func(span workspace.Span) bool {
			return comparePlaces(place{at: position(span.Start)}, place{at: use.at}) <= 0 && comparePlaces(place{at: use.at}, place{at: position(span.End)}) <= 0
		})
	})
}
