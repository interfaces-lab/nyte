package code

import (
	"crypto/sha256"
	"encoding/hex"
	"io"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/modules/language"
)

// Change is what an edit does to one file.
type Change struct {
	Path      string `json:"path" jsonschema:"relative to folder, with slashes; absolute when the file is outside it"`
	Edits     int    `json:"edits" jsonschema:"how many spans of the file's text the edit replaces"`
	Operation string `json:"operation,omitzero" jsonschema:"create when the edit makes the file, delete when it removes it; a file it moves is removed at one path and made at another"`
	Diff      string `json:"diff,omitzero" jsonschema:"with plan, what the edit does to the file as git writes a diff, from the text its provider is shown, unsaved text included; git apply takes it in folder"`
}

// plan is a workspace edit a provider answered with, and what applying it
// would do: a row and a diff for each file it changes, in path order, and an
// ID that names the edit by what it does. Every question that ends in an edit
// plans it, and then answers the plan or carries it out.
type plan struct {
	edit    *language.Edit
	planned []language.Planned
	changes []Change
	id      string
}

func (q *query) plan(server *language.Server, edit *language.Edit) (plan, error) {
	planned, err := server.Plan(edit)
	if err != nil {
		return plan{}, err
	}
	return q.planned(edit, planned), nil
}

func (q *query) planned(edit *language.Edit, planned []language.Planned) plan {
	made, hash := plan{edit: edit, planned: planned, changes: make([]Change, len(planned))}, sha256.New()
	for i, file := range planned {
		change := Change{Path: q.shown(file.File), Edits: len(file.Spans)}
		switch {
		case file.Made:
			change.Operation = "create"
		case file.Gone:
			change.Operation = "delete"
		}
		change.Diff = unified(change.Path, file.Before, file.After, file.Made, file.Gone)
		_, _ = io.WriteString(hash, change.Diff)
		made.changes[i] = change
	}
	made.id = hex.EncodeToString(hash.Sum(nil))[:16]
	return made
}

// carry answers a plan's rows and applies them when the caller asked for
// that: not for a plan alone, and, where the answer is partial, only when
// told to apply it anyway. Rows carry their diffs only for a plan alone. An
// edit that is no longer the one the caller expects is a conflict that
// changes nothing, and so is a file that changed since the plan read it.
func (q *query) carry(server *language.Server, made plan, wanted planParams, answer Answer) (rows []Change, applied bool, err error) {
	switch {
	case wanted.Expect != "" && wanted.Expect != made.id:
		return nil, false, &api.Error{Code: api.CodeConflict, Message: "the edit is no longer the one planned as " + wanted.Expect + ": it is now " + made.id + "; nothing was changed"}
	case wanted.Plan:
		return made.changes, false, nil
	}
	rows = make([]Change, len(made.changes))
	for i, change := range made.changes {
		change.Diff = ""
		rows[i] = change
	}
	if len(rows) == 0 || answer.State != Complete && !wanted.Partial {
		return rows, false, nil
	}
	return rows, true, server.Apply(q.ctx, made.edit, made.planned)
}

// planParams is what every method that ends in an edit takes beside its own
// params.
type planParams struct {
	Plan    bool   `json:"plan,omitzero" jsonschema:"answer what the edit would change, with a diff for each file, and change nothing"`
	Expect  string `json:"expect,omitzero" jsonschema:"the id a plan answered: apply only if the edit is still that one"`
	Partial bool   `json:"partial,omitzero" jsonschema:"apply the edit even when the answer is partial"`
}
