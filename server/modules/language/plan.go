package language

import (
	"cmp"
	"context"
	"encoding/json/jsontext"
	"fmt"
	"maps"
	"path/filepath"
	"slices"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/workspace"
)

// An Edit is a workspace edit a server answered with, as LSP writes one, read
// once so that it can be joined with another, planned and applied.
type Edit struct{ steps []change }

// Planned is what applying an Edit does to one file, named by its absolute
// path: its text before and after, whether the edit makes the file or
// removes it, and the spans of the text before that it changes. A file an
// edit moves is removed at one path and made at another.
type Planned struct {
	File          string
	Before, After string
	Made, Gone    bool
	Spans         []workspace.Span
}

// ReadEdit reads a workspace edit as a server answered it.
func ReadEdit(raw jsontext.Value) (*Edit, error) {
	steps, err := changes(raw)
	return &Edit{steps: steps}, err
}

// EditFromPlanned builds an Edit for the planned changes without a JSON
// round-trip, leaving the version nil and computing each file's final spans
// from diff.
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

// Empty says the edit changes nothing: it has no change in it.
func (e *Edit) Empty() bool { return len(e.steps) == 0 }

// Join adds to an edit what another does that it doesn't: the edits to a
// file's text that it lacks, and the files it doesn't touch. A server that
// answers for a file from one view of the code and for another file from a
// second gives two edits for one change, which mostly say the same. Two
// edits that change one span of a text differently can't be joined.
func (e *Edit) Join(more *Edit) error {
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
			for _, have := range e.steps[at].edits {
				if before(have.Range.Start, edit.Range.End) && before(edit.Range.Start, have.Range.End) || have.Range == edit.Range {
					return fmt.Errorf("two edits change line %d of %s differently", edit.Range.Start.Line+1, add.path)
				}
			}
			e.steps[at].edits = append(e.steps[at].edits, edit)
		}
	}
	return nil
}

func before(a, b workspace.Position) bool {
	return cmp.Or(cmp.Compare(a.Line, b.Line), cmp.Compare(a.Character, b.Character)) < 0
}

// text is a file's text as its editors share it, and whether the file or a
// document for it is there.
func (in *instance) text(file string) (text string, there bool, err error) {
	folder, path := filepath.Dir(file), filepath.Base(file)
	if rel, ok := in.within(file); ok {
		folder, path = in.root, rel
	}
	shared, err := in.files.Text(folder, path, "")
	return shared.Text, shared.Version != workspace.Absent, err
}

// Plan says what applying an edit would do, file by file in path order,
// without doing it. The text before is the text the server is shown, unsaved
// text included, which is the text the edit was made for. An edit that can't
// be applied to it, such as one to a file that isn't there, or one made for a
// version of a text the server is no longer shown, is a conflict.
func (s *Server) Plan(e *Edit) ([]Planned, error) {
	s.in.syncing.Lock()
	for _, step := range e.steps {
		rel, _ := s.in.within(step.path)
		if was, shown := s.in.shown[rel]; step.version != nil && shown && was.number != *step.version {
			s.in.syncing.Unlock()
			return nil, &api.Error{Code: api.CodeConflict, Message: fmt.Sprintf("%s changed since %s made the edit; nothing was changed", rel, s.in.server.name)}
		}
	}
	s.in.syncing.Unlock()
	return s.Further(nil, e)
}

// Further says what a plan would do if an edit were applied after it: an
// edit made for the texts the plan leaves, as a server answers one that was
// shown them. A file the plan doesn't change is read as Plan reads it. The
// spans are the plan's own: those of the further edit are of a text no file
// has.
func (s *Server) Further(planned []Planned, e *Edit) ([]Planned, error) {
	// While the steps are followed, Made says a file wasn't there before.
	type file struct {
		Planned
		there bool
	}
	files := map[string]*file{}
	spans := map[string][]workspace.Span{}
	for _, p := range planned {
		files[p.File] = &file{Planned: p, there: !p.Gone}
		files[p.File].Gone = false
		spans[p.File] = p.Spans
	}
	load := func(path string) (*file, error) {
		if f, ok := files[path]; ok {
			return f, nil
		}
		text, there, err := s.in.text(path)
		if err != nil {
			return nil, err
		}
		f := &file{File: path, Before: text, After: text, Made: !there, there: there}
		files[path] = f
		return f, nil
	}
	conflict := func(format string, args ...any) error {
		return &api.Error{Code: api.CodeConflict, Message: fmt.Sprintf(format, args...)}
	}
	for _, step := range e.steps {
		f, err := load(step.path)
		if err != nil {
			return nil, err
		}
		switch step.kind {
		case editText:
			if !f.there {
				return nil, conflict("the edit changes %s, which is not there", step.path)
			}
			if f.After, err = workspace.Spliced(step.path, f.After, ordered(step.edits)); err != nil {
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
			to, err := load(step.to)
			switch {
			case err != nil:
				return nil, err
			case !f.there:
				return nil, conflict("the edit moves %s, which is not there", step.path)
			case to.there && step.options.IgnoreIfExists && !step.options.Overwrite:
				continue
			case to.there && !step.options.Overwrite:
				return nil, conflict("the edit moves %s to %s, which is already there", step.path, step.to)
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

// Apply applies an edit as language.apply applies one, if every file is
// still as the plan read it. When one isn't, the call is a conflict and
// nothing is changed. A file a document holds changes in the document and
// stays unsaved, and any other changes on disk. A call that is canceled
// before this changes nothing, and one canceled during it is applied whole.
func (s *Server) Apply(ctx context.Context, e *Edit, planned []Planned) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	return refusal(s.in.apply(context.WithoutCancel(ctx), e.steps, planned))
}
