package language

import (
	"cmp"
	"context"
	"encoding/json/jsontext"
	"fmt"
	"maps"
	"path/filepath"
	"slices"
	"strings"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/workspace"
)

// An Edit is a workspace edit a server answered with, read so it can be joined, planned and applied.
type Edit struct{ steps []change }

// Planned is what applying an Edit does to one file, named by its absolute path.
type Planned struct {
	File, From    string
	Before, After string
	Made, Gone    bool
	Spans         []workspace.Span
}

// ReadEdit reads a workspace edit as a server answered it.
func ReadEdit(raw jsontext.Value) (*Edit, error) {
	steps, err := changes(raw)
	return &Edit{steps: steps}, err
}

// EditFromPlanned builds an Edit for the planned changes without a JSON round-trip.
func EditFromPlanned(planned []Planned, diff func(before, after string) []TextEdit) (*Edit, []Planned) {
	out := slices.Clone(planned)
	steps := make([]change, 0, len(out))
	for i, file := range out {
		if file.Gone {
			out[i].Spans = nil
			steps = append(steps, change{kind: deleteFile, path: file.File})
			continue
		}
		if file.Made {
			steps = append(steps, change{kind: createFile, path: file.File})
		}
		edits := diff(file.Before, file.After)
		spans := make([]workspace.Span, len(edits))
		for j, e := range edits {
			spans[j] = e.Range
		}
		out[i].Spans = spans
		steps = append(steps, change{kind: editText, path: file.File, edits: edits})
	}
	return &Edit{steps: steps}, out
}

// A Replaced is one text an edit puts in the place of another.
type Replaced struct {
	File string
	TextEdit
}

// Replaces lists what an edit puts in the place of what, file by file.
func (e *Edit) Replaces() []Replaced {
	var all []Replaced
	for _, step := range e.steps {
		for _, edit := range step.edits {
			all = append(all, Replaced{step.path, edit})
		}
	}
	return all
}

// Reword has an edit put another text where it puts one now.
func (e *Edit) Reword(is Replaced, text string) {
	for _, step := range e.steps {
		if i := slices.Index(step.edits, is.TextEdit); i >= 0 && step.path == is.File {
			step.edits[i].NewText = text
		}
	}
}

// Empty says the edit changes nothing: it has no change in it.
func (e *Edit) Empty() bool { return len(e.steps) == 0 }

// Join adds to an edit what another does that it doesn't.
func (e *Edit) Join(more *Edit) error { return e.join(more, "") }

// JoinRename joins two renames to one new name.
func (e *Edit) JoinRename(more *Edit, newName string) error { return e.join(more, newName) }

func (e *Edit) join(more *Edit, newName string) error {
	for _, add := range more.steps {
		at := slices.IndexFunc(e.steps, func(c change) bool { return c.kind == add.kind && c.path == add.path && c.to == add.to })
		if at < 0 {
			add.version = nil
			e.steps = append(e.steps, add)
			continue
		}
		for _, edit := range add.edits {
			if slices.Contains(e.steps[at].edits, edit) {
				continue
			}
			settled := false
			for i, have := range e.steps[at].edits {
				if newName != "" && have.Range == edit.Range && strings.Contains(have.NewText, newName) && strings.Contains(edit.NewText, newName) {
					e.steps[at].edits[i].NewText, settled = newName, true
					break
				}
				if before(have.Range.Start, edit.Range.End) && before(edit.Range.Start, have.Range.End) || have.Range == edit.Range {
					return fmt.Errorf("two edits change line %d of %s differently", edit.Range.Start.Line+1, add.path)
				}
			}
			if !settled {
				e.steps[at].edits = append(e.steps[at].edits, edit)
			}
		}
	}
	return nil
}

func before(a, b workspace.Position) bool {
	return cmp.Or(cmp.Compare(a.Line, b.Line), cmp.Compare(a.Character, b.Character)) < 0
}

func (in *instance) text(file string) (workspace.Shared, error) {
	folder, path := in.place(file)
	return in.files.Text(folder, path, "")
}

func (in *instance) place(file string) (folder, path string) {
	if rel, ok := in.within(file); ok {
		return in.root, rel
	}
	return filepath.Dir(file), filepath.Base(file)
}

// Plan says what applying an edit would do, file by file in path order, without doing it.
func (s *Server) Plan(e *Edit, others ...*Server) ([]Planned, error) {
	return s.in.plan(nil, e.steps, func(file string, shared workspace.Shared) bool {
		return s.fits(file, shared) || slices.ContainsFunc(others, func(other *Server) bool { return other.fits(file, shared) })
	})
}

// Moved plans an edit and its plan as they apply after what is at from moves to to.
func (e *Edit) Moved(planned []Planned, moved []string, from, to string) (*Edit, []Planned) {
	steps := slices.Clone(e.steps)
	for i := range steps {
		if path, ok := relocated(steps[i].path, from, to); ok {
			steps[i].path, steps[i].version = path, nil
		}
		if path, ok := relocated(steps[i].to, from, to); ok {
			steps[i].to = path
		}
	}
	planned = slices.Clone(planned)
	for i := range planned {
		if path, ok := relocated(planned[i].File, from, to); ok {
			planned[i].File, planned[i].From = path, planned[i].File
		}
	}
	for _, file := range moved {
		if !slices.ContainsFunc(planned, func(p Planned) bool { return p.From == file }) {
			path, _ := relocated(file, from, to)
			planned = append(planned, Planned{File: path, From: file})
		}
	}
	slices.SortFunc(planned, func(a, b Planned) int { return strings.Compare(a.File, b.File) })
	return &Edit{steps: steps}, planned
}

func relocated(path, from, to string) (string, bool) {
	if path == from {
		return to, true
	}
	if rest, ok := strings.CutPrefix(path, from+string(filepath.Separator)); ok {
		return filepath.Join(to, rest), true
	}
	return path, false
}

func (in *instance) current(file string, version int, text string) bool {
	rel, _ := in.within(file)
	in.syncing.Lock()
	now, shown := in.shown[rel]
	in.syncing.Unlock()
	sum := hashed(text)
	return version == 0 && !shown || shown && now.number == version && now.sum == sum || in.line.texts.had(file, version, sum)
}

// Further says what a plan would do if an edit were applied after it.
func (s *Server) Further(planned []Planned, e *Edit) ([]Planned, error) {
	steps := slices.Clone(e.steps)
	for i := range steps {
		steps[i].version = nil
	}
	return s.in.plan(planned, steps, s.fits)
}

func (in *instance) plan(planned []Planned, steps []change, fits func(file string, shared workspace.Shared) bool) ([]Planned, error) {
	type file struct {
		Planned
		there, unsaved bool
	}
	files := map[string]*file{}
	spans := map[string][]workspace.Span{}
	for _, p := range planned {
		files[p.File] = &file{Planned: p, there: !p.Gone}
		files[p.File].Gone = false
		spans[p.File] = p.Spans
	}
	load := func(path string, version *int) (*file, error) {
		if f, ok := files[path]; ok {
			return f, nil
		}
		shared, err := in.text(path)
		if err != nil {
			return nil, err
		}
		there := shared.Version != workspace.Absent
		if there && (!fits(path, shared) || version != nil && !in.current(path, *version, shared.Text)) {
			return nil, &api.Error{Code: api.CodeConflict, Message: fmt.Sprintf("%s changed since %s made the edit", path, in.server.name)}
		}
		f := &file{File: path, Before: shared.Text, After: shared.Text, Made: !there, there: there, unsaved: shared.Unsaved}
		files[path] = f
		return f, nil
	}
	conflict := func(format string, args ...any) error {
		return &api.Error{Code: api.CodeConflict, Message: fmt.Sprintf(format, args...)}
	}
	for _, step := range steps {
		f, err := load(step.path, step.version)
		if err != nil {
			return nil, err
		}
		if f.unsaved && (step.kind == renameFile || step.kind == deleteFile || step.kind == createFile && step.options.Overwrite) {
			return nil, conflict("%s has unsaved changes; save them or drop them first", step.path)
		}
		switch step.kind {
		case editText:
			if !f.there {
				return nil, conflict("the edit changes %s, which is not there", step.path)
			}
			if f.After, err = workspace.Spliced(step.path, f.After, ordered(f.After, step.edits)); err != nil {
				return nil, err
			}
			for _, edit := range step.edits {
				f.Spans = append(f.Spans, edit.Range)
			}
		case createFile:
			switch {
			case !f.there, step.options.Overwrite:
				f.After, f.there = "", true
			case !step.options.IgnoreIfExists:
				return nil, conflict("the edit makes %s, which is already there", step.path)
			}
		case renameFile:
			to, err := load(step.to, nil)
			switch {
			case err != nil:
				return nil, err
			case !f.there:
				return nil, conflict("the edit moves %s, which is not there", step.path)
			case to.there && step.options.IgnoreIfExists && !step.options.Overwrite:
				continue
			case to.there && !step.options.Overwrite:
				return nil, conflict("the edit moves %s to %s, which is already there", step.path, step.to)
			case to.unsaved:
				return nil, conflict("%s has unsaved changes; save them or drop them first", step.to)
			}
			to.After, to.there, f.After, f.there = f.After, true, "", false
		case deleteFile:
			if !f.there && !step.options.IgnoreIfNotExists {
				return nil, conflict("the edit removes %s, which is not there", step.path)
			}
			f.After, f.there = "", false
		}
	}
	var further []Planned
	for _, path := range slices.Sorted(maps.Keys(files)) {
		f := files[path]
		f.Gone, f.Made = !f.Made && !f.there, f.Made && f.there
		if planned != nil {
			f.Spans = spans[path]
		}
		if f.Made || f.Gone || f.Before != f.After {
			further = append(further, f.Planned)
		}
	}
	return further, nil
}

// Apply applies an edit if every file is still as the plan read it, and is a conflict when one isn't.
func (s *Server) Apply(ctx context.Context, e *Edit, planned []Planned) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	return s.in.apply(context.WithoutCancel(ctx), e.steps, planned).refused()
}
