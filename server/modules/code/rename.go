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
	t, because, err := q.target(p.symbolParams)
	switch {
	case err != nil:
		return renameResult{}, err
	case because != nil:
		return renameResult{Answer: *because}, nil
	case !t.server.Offers(renames.method, renames.capability):
		return renameResult{Answer: lacks(t.server, renames)}, nil
	case !t.server.Offers(refers.method, refers.capability):
		return renameResult{Answer: lacks(t.server, refers)}, nil
	}
	server := t.server
	// The provider renames in the code it has loaded, so it is brought to
	// load every file that could use the symbol, as for its references.
	found, err := q.uses(t)
	if refused(err) {
		return renameResult{Answer: Answer{State: Unavailable, Provider: server.Name(), Reason: brief(err.Error())}}, nil
	}
	if err != nil {
		return renameResult{}, err
	}
	// What is declared in a file that isn't the folder's own is not the
	// caller's to rename.
	if found.outside != "" {
		return renameResult{Answer: Answer{State: Unavailable, Provider: server.Name(), Reason: cmp.Or(p.Symbol, t.name) + " is declared outside the folder's own files, in " + q.shown(found.outside)}}, nil
	}
	// A twin is declared for another build and renamed with the symbol.
	declared := slices.Concat(found.declared, found.twins)

	// A provider that says no, to the place or to the name, is answered as
	// it said it.
	renamed := func(at place) (*language.Edit, *Answer, error) {
		var edit *language.Edit
		err := q.asked(server, at.file, func() error {
			if string(server.Capability("renameProvider.prepareProvider")) == "true" {
				able, err := server.Request(q.ctx, "textDocument/prepareRename", map[string]any{"textDocument": map[string]string{"uri": language.URI(at.file)}, "position": at.at})
				if err != nil {
					return err
				}
				if able.Kind() == 'n' {
					return &api.Error{Code: api.CodeBadRequest, Message: server.Name() + " renames nothing at this place"}
				}
			}
			answer, err := server.Request(q.ctx, renames.method, map[string]any{"textDocument": map[string]string{"uri": language.URI(at.file)}, "position": at.at, "newName": p.NewName})
			if err != nil {
				return err
			}
			if answer.Kind() == 'n' {
				return &api.Error{Code: api.CodeBadRequest, Message: server.Name() + " renames nothing at this place"}
			}
			edit, err = language.ReadEdit(answer)
			return err
		})
		if refused(err) {
			return nil, &Answer{State: Unavailable, Provider: server.Name(), Reason: brief(err.Error())}, nil
		}
		return edit, nil, err
	}
	edit, because, err := renamed(t.place)
	switch {
	case err != nil:
		return renameResult{}, err
	case because != nil:
		return renameResult{Answer: *because}, nil
	}
	made, err := q.plan(server, edit)
	if err != nil {
		return renameResult{}, err
	}

	// A use the edit leaves as it was is one the provider answers for from
	// another view of the code, when the name there is this symbol or its
	// twin. Asked to rename it from that place, it answers the edit for that
	// view, which is joined to the first.
	left := func() []place {
		spans := map[string][]workspace.Span{}
		for _, file := range made.planned {
			spans[file.File] = file.Spans
		}
		return slices.DeleteFunc(slices.Clone(found.places), func(use place) bool {
			return slices.ContainsFunc(spans[use.file], func(span workspace.Span) bool {
				return comparePlaces(place{at: position(span.Start)}, place{at: use.at}) <= 0 && comparePlaces(place{at: use.at}, place{at: position(span.End)}) <= 0
			})
		})
	}
	mine := map[place]bool{}
	for _, use := range left() {
		if mine[use] = slices.Contains(declared, use); mine[use] || !server.Offers(defines.method, defines.capability) {
			continue
		}
		var leads []place
		err := q.asked(server, use.file, func() (err error) {
			leads, err = q.places(server, defines.method, use, nil)
			return err
		})
		if err != nil {
			return renameResult{}, err
		}
		mine[use] = slices.ContainsFunc(leads, func(to place) bool { return slices.Contains(declared, to) })
	}
	from := map[string]bool{}
	for _, use := range found.places {
		if !mine[use] || from[use.file] || !slices.Contains(left(), use) {
			continue
		}
		from[use.file] = true
		more, because, err := renamed(use)
		if err != nil {
			return renameResult{}, err
		}
		if because != nil {
			continue
		}
		if err := edit.Join(more); err != nil {
			return renameResult{}, &api.Error{Code: api.CodeConflict, Message: server.Name() + " answers the rename differently from " + q.shown(use.file) + ": " + err.Error() + "; nothing was changed"}
		}
		if made, err = q.plan(server, edit); err != nil {
			return renameResult{}, err
		}
	}
	var kept []string
	for _, use := range left() {
		if mine[use] && !slices.Contains(kept, use.file) {
			kept = append(kept, use.file)
		}
	}
	if len(kept) > 0 {
		q.gap("uses in "+q.some(kept), "the edit "+server.Name()+" answers leaves them as they are")
	}
	checked := found.checked
	if len(found.twins) > 0 && !slices.ContainsFunc(found.twins, func(twin place) bool { return slices.Contains(kept, twin.file) }) {
		checked += ", and renamed there"
	}

	result := renameResult{ID: made.id, Answer: q.answer(server.Name(), checked)}
	result.Changes, result.Applied, err = q.carry(server, made, p.planParams, result.Answer)
	return result, err
}
