package language

import (
	"cmp"
	"context"
	"encoding/json/jsontext"
	"encoding/json/v2"
	"errors"
	"fmt"
	"io/fs"
	"maps"
	"os"
	"path/filepath"
	"slices"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/internal/abs"
	"github.com/interfaces-lab/nyte/server/workspace"
)

type (
	textEdit struct {
		Range   workspace.Span `json:"range"`
		NewText string         `json:"newText"`
	}
	// change is one step of a WorkspaceEdit: edits to a file's text, or a
	// file made, moved or removed. Paths are absolute.
	change struct {
		kind     string
		path, to string
		version  *int
		edits    []textEdit
		options  changeOptions
	}
	changeOptions struct {
		Overwrite         bool `json:"overwrite"`
		IgnoreIfExists    bool `json:"ignoreIfExists"`
		Recursive         bool `json:"recursive"`
		IgnoreIfNotExists bool `json:"ignoreIfNotExists"`
	}
	// applied is an ApplyWorkspaceEditResult.
	applied struct {
		Applied       bool   `json:"applied"`
		FailureReason string `json:"failureReason,omitzero"`
		FailedChange  *int   `json:"failedChange,omitzero"`
	}
)

// The kinds of change.
const (
	editText   = "edit"
	createFile = "create"
	renameFile = "rename"
	deleteFile = "delete"
)

type editParams struct {
	api.Object
	Folder abs.Path       `json:"folder"`
	Path   string         `json:"path"`
	Edit   api.JSONObject `json:"edit"`
}

// edit applies a workspace edit the server for a file answered with, as
// language.apply does.
func (l *Language) edit(ctx context.Context, _ api.Owner, p editParams) (api.None, error) {
	_, in, release, err := l.open(ctx, string(p.Folder), p.Path)
	if err != nil {
		return api.None{}, err
	}
	defer release()
	steps, err := changes(jsontext.Value(p.Edit))
	if err != nil {
		return api.None{}, &api.Error{Code: api.CodeBadRequest, Message: err.Error()}
	}
	done := in.apply(ctx, steps)
	switch {
	case done.Applied:
		return api.None{}, nil
	case *done.FailedChange > 0:
		return api.None{}, &api.Error{Code: api.CodeConflict, Message: fmt.Sprintf("%s; the %d changes before it were applied", done.FailureReason, *done.FailedChange)}
	}
	return api.None{}, &api.Error{Code: api.CodeConflict, Message: done.FailureReason + "; nothing was changed"}
}

// applyEdit applies the edit a workspace/applyEdit request carries, and
// returns what the server is answered with.
func (in *instance) applyEdit(ctx context.Context, params jsontext.Value) applied {
	var p struct {
		Edit jsontext.Value `json:"edit"`
	}
	if err := json.Unmarshal(params, &p); err != nil {
		return applied{FailureReason: "the edit isn't a WorkspaceEdit: " + err.Error()}
	}
	steps, err := changes(p.Edit)
	if err != nil {
		return applied{FailureReason: err.Error()}
	}
	return in.apply(ctx, steps)
}

// changes reads a WorkspaceEdit as the steps it takes, in order: its
// documentChanges, or else its changes, file by file.
func changes(raw jsontext.Value) ([]change, error) {
	var edit struct {
		Changes         map[string][]textEdit `json:"changes"`
		DocumentChanges []struct {
			Kind         string        `json:"kind"`
			URI          string        `json:"uri"`
			OldURI       string        `json:"oldUri"`
			NewURI       string        `json:"newUri"`
			Options      changeOptions `json:"options"`
			TextDocument struct {
				URI     string `json:"uri"`
				Version *int   `json:"version"`
			} `json:"textDocument"`
			Edits []textEdit `json:"edits"`
		} `json:"documentChanges"`
	}
	if err := json.Unmarshal(raw, &edit); err != nil {
		return nil, fmt.Errorf("the edit isn't a WorkspaceEdit: %w", err)
	}
	var steps []change
	if edit.DocumentChanges != nil {
		for _, c := range edit.DocumentChanges {
			step := change{kind: c.Kind, options: c.Options}
			from, to := c.URI, ""
			switch c.Kind {
			case "":
				step.kind, from, step.version, step.edits = editText, c.TextDocument.URI, c.TextDocument.Version, c.Edits
			case createFile, deleteFile:
			case renameFile:
				from, to = c.OldURI, c.NewURI
			default:
				return nil, fmt.Errorf("the edit has a change of kind %q, which isn't one LSP has", c.Kind)
			}
			var ok bool
			if step.path, ok = uriPath(from); !ok {
				return nil, fmt.Errorf("the edit names %q, which isn't a file:// URI of an absolute path", from)
			}
			if to != "" {
				if step.to, ok = uriPath(to); !ok {
					return nil, fmt.Errorf("the edit names %q, which isn't a file:// URI of an absolute path", to)
				}
			}
			steps = append(steps, step)
		}
		return steps, nil
	}
	for _, uri := range slices.Sorted(maps.Keys(edit.Changes)) {
		path, ok := uriPath(uri)
		if !ok {
			return nil, fmt.Errorf("the edit names %q, which isn't a file:// URI of an absolute path", uri)
		}
		steps = append(steps, change{kind: editText, path: path, edits: edit.Changes[uri]})
	}
	return steps, nil
}

// apply applies the steps of an edit in order, and stops at the first that
// fails, leaving the steps before it applied. Edits to a file a document
// holds change the text its editors share and leave it unsaved. Edits to any
// other file change it on disk. Edits made for a version of a file the server
// was shown apply only while its text is still that version. An edit made for
// an older version fails the whole edit before any step is applied. The
// server is then shown the files it was shown, as they are now.
func (in *instance) apply(ctx context.Context, steps []change) applied {
	in.syncing.Lock()
	defer in.syncing.Unlock()

	versions := make([]string, len(steps))
	for i, step := range steps {
		rel, _ := in.within(step.path)
		was, shown := in.shown[rel]
		if step.version == nil || !shown {
			continue
		}
		if was.number != *step.version {
			return applied{FailureReason: fmt.Sprintf("%s changed since %s made the edit", rel, in.server.name), FailedChange: &i}
		}
		versions[i] = was.version
	}

	touched := map[string]bool{}
	defer in.reshow(touched)
	for i, step := range steps {
		touched[step.path] = true
		if step.to != "" {
			touched[step.to] = true
		}
		if err := in.step(ctx, step, versions[i]); err != nil {
			return applied{FailureReason: err.Error(), FailedChange: &i}
		}
	}
	return applied{Applied: true}
}

// step applies one change in the server's root, or in the file's own folder
// when it is outside the root.
func (in *instance) step(ctx context.Context, c change, version string) error {
	folder, path := filepath.Dir(c.path), filepath.Base(c.path)
	if rel, ok := in.within(c.path); ok {
		folder, path = in.root, rel
	}
	switch c.kind {
	case editText:
		return in.files.Change(ctx, folder, path, version, ordered(c.edits), "language")
	case createFile:
		_, err := os.Lstat(c.path)
		switch exists := err == nil; {
		case exists && c.options.Overwrite:
			return in.files.Create(ctx, folder, path, "")
		case exists && c.options.IgnoreIfExists:
			return nil
		}
		return in.files.Create(ctx, folder, path, workspace.Absent)
	case renameFile:
		// Outside the root, a file moves only within its own folder.
		to, err := filepath.Rel(folder, c.to)
		if err != nil || !filepath.IsLocal(to) || folder != in.root && filepath.Dir(to) != "." {
			return fmt.Errorf("%s would move to %s, outside %s, which only moves within it", c.path, c.to, in.root)
		}
		if _, err := os.Lstat(c.to); err == nil {
			switch {
			case c.options.Overwrite:
				if err := in.files.Remove(ctx, folder, to); err != nil {
					return err
				}
			case c.options.IgnoreIfExists:
				return nil
			}
		}
		return in.files.Move(ctx, folder, path, to)
	}
	info, err := os.Lstat(c.path)
	switch {
	case errors.Is(err, fs.ErrNotExist) && c.options.IgnoreIfNotExists:
		return nil
	case err == nil && info.IsDir() && !c.options.Recursive:
		if entries, _ := os.ReadDir(c.path); len(entries) > 0 {
			return fmt.Errorf("%s is a folder with files in it, and the edit doesn't delete them", c.path)
		}
	}
	return in.files.Remove(ctx, folder, path)
}

// ordered returns edits, which LSP applies all at once to the text as it
// was, in an order that applies them one after another as documents.change
// does: the last in the text first, and of those that start at the same
// place, the one that ends last first, then the later in the list first, so
// that inserts at one place keep their order.
func ordered(edits []textEdit) []workspace.Edit {
	sequence := make([]workspace.Edit, len(edits))
	for i, edit := range edits {
		sequence[len(edits)-1-i] = workspace.Edit{Range: &edit.Range, Text: edit.NewText}
	}
	slices.SortStableFunc(sequence, func(x, y workspace.Edit) int {
		a, b := x.Range, y.Range
		return cmp.Or(cmp.Compare(b.Start.Line, a.Start.Line), cmp.Compare(b.Start.Character, a.Start.Character), cmp.Compare(b.End.Line, a.End.Line), cmp.Compare(b.End.Character, a.End.Character))
	})
	return sequence
}

// within is path relative to the server's root, and false when it is
// outside it.
func (in *instance) within(path string) (string, bool) {
	rel, err := filepath.Rel(in.root, path)
	return rel, err == nil && filepath.IsLocal(rel)
}

// reshow shows the server again the files it was shown that an edit
// touched, as they are now, and closes those that are gone. The caller holds
// in.syncing.
func (in *instance) reshow(touched map[string]bool) {
	for path := range touched {
		rel, _ := in.within(path)
		if _, shown := in.shown[rel]; !shown {
			continue
		}
		if shared, err := in.files.Text(in.root, rel, ""); err == nil && shared.Version == workspace.Absent {
			_ = in.hide(rel)
			continue
		}
		_, _ = in.show(rel)
	}
}
