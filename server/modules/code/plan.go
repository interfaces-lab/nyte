package code

import (
	"crypto/sha256"
	"encoding/binary"
	"encoding/hex"
	"io"
	"slices"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/modules/language"
)

// Change is what an edit does to one file.
type Change struct {
	Path      string `json:"path" jsonschema:"relative to folder, with slashes; absolute when the file is outside it"`
	Edits     int    `json:"edits" jsonschema:"how many spans of the file's text the edit replaces"`
	From      string `json:"from,omitzero" jsonschema:"for a file code.relocate moves, the path it had, relative to folder; path is where it goes"`
	Operation string `json:"operation,omitzero" jsonschema:"create when the edit makes the file, delete when it removes it, move for a file code.relocate moves; a file a provider's own edit moves is removed at one path and made at another"`
	Diff      string `json:"diff,omitzero" jsonschema:"with plan, what the edit does to the file as git writes a diff, from the text its provider is shown, unsaved text included; git apply takes it in folder"`
}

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
	return q.buildPlan(edit, planned), nil
}

// buildPlan names the plan by its files, each by its path, where it was,
// what is done to it and its texts before and after; a row's diff is written
// by carried, when a plan is asked for.
func (q *query) buildPlan(edit *language.Edit, files []language.Planned) plan {
	made, hash := plan{edit: edit, planned: files, changes: make([]Change, len(files))}, sha256.New()
	var size [8]byte
	for i, file := range files {
		change := Change{Path: q.rel(file.File), Edits: len(file.Spans)}
		switch {
		case file.From != "":
			change.From, change.Operation = q.rel(file.From), "move"
		case file.Made:
			change.Operation = "create"
		case file.Gone:
			change.Operation = "delete"
		}
		for _, field := range []string{change.Path, change.From, change.Operation, file.Before, file.After} {
			binary.BigEndian.PutUint64(size[:], uint64(len(field)))
			_, _ = hash.Write(size[:])
			_, _ = io.WriteString(hash, field)
		}
		made.changes[i] = change
	}
	made.id = hex.EncodeToString(hash.Sum(nil))[:16]
	return made
}

// carry returns plan rows and applies them unless plan-only, expecting a
// different ID, or partial without consent.
func (q *query) carry(server *language.Server, made plan, wanted planParams, answer Answer) (rows []Change, applied bool, err error) {
	return carried(made, wanted, answer, func() error { return server.Apply(q.ctx, made.edit, made.planned) })
}

// carried is carry with what applies the plan.
func carried(made plan, wanted planParams, answer Answer, apply func() error) (rows []Change, applied bool, err error) {
	switch {
	case wanted.Expect != "" && wanted.Expect != made.id:
		return nil, false, &api.Error{Code: api.CodeConflict, Message: "the edit is no longer the one planned as " + wanted.Expect + ": it is now " + made.id + "; nothing was changed"}
	case wanted.Plan:
		rows = slices.Clone(made.changes)
		for i := range rows {
			rows[i].Diff = unified(rows[i], made.planned[i])
		}
		return rows, false, nil
	case len(made.changes) == 0 || answer.State != Complete && !wanted.Partial:
		return made.changes, false, nil
	}
	return made.changes, true, apply()
}

type planParams struct {
	Plan    bool   `json:"plan,omitzero" jsonschema:"answer what the edit would change, with a diff for each file, and change nothing"`
	Expect  string `json:"expect,omitzero" jsonschema:"the id a plan answered: apply only if the edit is still that one"`
	Partial bool   `json:"partial,omitzero" jsonschema:"apply the edit even when the answer is partial"`
}
