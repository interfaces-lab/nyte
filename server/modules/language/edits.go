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
	"strings"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/internal/abs"
	"github.com/interfaces-lab/nyte/server/workspace"
)

type (
	TextEdit struct {
		Range   workspace.Span `json:"range"`
		NewText string         `json:"newText"`
	}
	change struct {
		kind     string
		path, to string
		version  *int
		edits    []TextEdit
		options  changeOptions
	}
	changeOptions struct {
		Overwrite         bool `json:"overwrite"`
		IgnoreIfExists    bool `json:"ignoreIfExists"`
		Recursive         bool `json:"recursive"`
		IgnoreIfNotExists bool `json:"ignoreIfNotExists"`
	}
	applied struct {
		Applied       bool   `json:"applied"`
		FailureReason string `json:"failureReason,omitzero"`
		FailedChange  *int   `json:"failedChange,omitzero"`
		// left is the files that stay changed though the edit failed, and planned
		// what it was to do.
		left    []string
		planned []Planned
	}
)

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

func (l *Language) edit(ctx context.Context, _ api.Owner, p editParams) (api.None, error) {
	_, in, release, err := l.open(ctx, string(p.Folder), p.Path)
	if err != nil {
		return api.None{}, err
	}
	defer release()
	return api.None{}, in.edit(ctx, jsontext.Value(p.Edit))
}

func (in *instance) edit(ctx context.Context, edit jsontext.Value) error {
	steps, err := changes(edit)
	if err != nil {
		return &api.Error{Code: api.CodeBadRequest, Message: err.Error()}
	}
	return in.applied(ctx, steps, func(string, workspace.Shared) bool { return true }).refused()
}

func (done applied) refused() error {
	switch {
	case done.Applied:
		return nil
	case len(done.left) == 0:
		return &api.Error{Code: api.CodeConflict, Message: done.FailureReason + "; nothing was changed"}
	}
	return &api.Error{Code: api.CodeConflict, Message: fmt.Sprintf("%s; the edit was undone, but not in %s", done.FailureReason, strings.Join(done.left, ", "))}
}

// applied plans an edit's steps for the files as they are now, where each fits,
// and applies them. A folder has no text to plan.
func (in *instance) applied(ctx context.Context, steps []change, fits func(file string, shared workspace.Shared) bool) applied {
	files := slices.DeleteFunc(slices.Clone(steps), func(step change) bool {
		info, err := os.Stat(step.path)
		return err == nil && info.IsDir() && (step.kind == renameFile || step.kind == deleteFile)
	})
	planned, err := in.plan(nil, files, fits)
	if err != nil {
		return applied{FailureReason: err.Error()}
	}
	done := in.apply(ctx, steps, planned)
	done.planned = planned
	return done
}

// commanded counts a command among those that run, until done.
func (in *instance) commanded(command *Server) (done func()) {
	in.mu.Lock()
	defer in.mu.Unlock()
	in.running = append(in.running, command)
	return func() {
		in.mu.Lock()
		defer in.mu.Unlock()
		in.running = slices.DeleteFunc(in.running, func(each *Server) bool { return each == command })
	}
}

// applyEdit applies an edit the server sends, which only a command does: what
// asks a question can ask it again. The files have to be as the server was shown
// them when the command began, or as the command left them.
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
	in.mu.Lock()
	running := slices.Clone(in.running)
	if in.trying {
		running = nil
	}
	in.mu.Unlock()
	if len(running) == 0 {
		return applied{FailureReason: "no command is running"}
	}
	done := in.applied(ctx, steps, func(file string, shared workspace.Shared) bool {
		return slices.ContainsFunc(running, func(command *Server) bool { return command.fits(file, shared) })
	})
	if !done.Applied {
		return done
	}
	in.syncing.Lock()
	defer in.syncing.Unlock()
	for _, p := range done.planned {
		if rel, ok := in.within(p.File); ok {
			for _, command := range running {
				command.seen[rel] = hashed(p.After)
			}
		}
	}
	return done
}

func changes(raw jsontext.Value) ([]change, error) {
	var edit struct {
		Changes         map[string][]TextEdit `json:"changes"`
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
			Edits []TextEdit `json:"edits"`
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

// apply applies an edit's steps to the files as the plan read them: all of
// them, or none. A step that fails has the ones before it undone.
func (in *instance) apply(ctx context.Context, steps []change, planned []Planned) applied {
	in.syncing.Lock()
	defer in.syncing.Unlock()

	at, read := map[string]string{}, map[string]workspace.Shared{}
	var held []func()
	defer func() {
		for _, release := range held {
			release()
		}
	}()
	for _, step := range steps {
		if _, had := at[step.path]; had {
			continue
		}
		held = append(held, in.files.Hold(in.place(step.path)))
		if shared, err := in.text(step.path); err == nil {
			at[step.path], read[step.path] = shared.Version, shared
		}
	}
	for _, p := range planned {
		shared, ok := read[p.File]
		var err error
		if !ok {
			shared, err = in.text(p.File)
		}
		if err != nil || shared.Text != p.Before || (shared.Version == workspace.Absent) != p.Made {
			return applied{FailureReason: p.File + " changed since the edit was planned"}
		}
	}
	touched := map[string]bool{}
	defer in.reshow(touched)
	var before []undoing
	for i, n := 0, 0; i < len(steps); i += n {
		var err error
		failed := i
		if n = in.textRun(steps[i:]); n > 0 {
			var made []undoing
			made, err = in.rewrite(ctx, steps[i:i+n], at, read)
			before, failed = append(before, made...), i+len(made)
		} else {
			var back func() error
			if back, err = in.step(ctx, steps[i], at); back != nil {
				before = append(before, undoing{steps[i].path, back})
			}
			n = 1
		}
		for _, step := range steps[i : i+n] {
			touched[step.path] = true
			if step.to != "" {
				touched[step.to] = true
			}
		}
		if err != nil {
			return applied{FailureReason: err.Error(), FailedChange: &failed, left: revert(before)}
		}
	}
	// The writes under the root did not each wait for the folder's watch to
	// see them, which takes longer than the write. It is waited for once.
	if err := in.files.Settle(ctx, in.root); err != nil {
		return applied{FailureReason: err.Error(), left: slices.Sorted(maps.Keys(touched))}
	}
	return applied{Applied: true}
}

var errKept = errors.New("this can't be undone")

// An undoing is what undoes a step made in a file.
type undoing struct {
	path string
	undo func() error
}

// revert undoes steps, the last first, and answers with the files where one
// could not be undone, sorted.
func revert(made []undoing) (left []string) {
	for _, each := range slices.Backward(made) {
		if !slices.Contains(left, each.path) && each.undo() != nil {
			left = append(left, each.path)
		}
	}
	slices.Sort(left)
	return left
}

// textRun counts the steps, from the first, that edit texts in one folder,
// each in a file of its own: none when the first doesn't edit a text.
func (in *instance) textRun(steps []change) int {
	folder, _ := in.place(steps[0].path)
	seen := map[string]bool{}
	for n, step := range steps {
		if dir, _ := in.place(step.path); step.kind != editText || dir != folder || seen[step.path] {
			return n
		}
		seen[step.path] = true
	}
	return len(steps)
}

// rewrite makes a run of steps that textRun counts, in one go, and answers
// with what undoes each it made: put back the text the file had, if nobody
// has changed it since. read has each file's text as the apply first read
// it, still the file's while at has its version. The steps before one whose
// text can't be read are made, and not that one.
func (in *instance) rewrite(ctx context.Context, run []change, at map[string]string, read map[string]workspace.Shared) ([]undoing, error) {
	folder, _ := in.place(run[0].path)
	if folder == in.root {
		ctx = workspace.Unsettled(ctx)
	}
	var (
		changes []workspace.FileChange
		texts   []string
		unread  error
	)
	for _, c := range run {
		shared, ok := read[c.path]
		if !ok || shared.Version != at[c.path] {
			if shared, unread = in.text(c.path); unread != nil {
				break
			}
		}
		_, path := in.place(c.path)
		changes, texts = append(changes, workspace.FileChange{Path: path, Version: at[c.path], Edits: ordered(shared.Text, c.edits)}), append(texts, shared.Text)
	}
	versions, err := in.files.ChangeAll(ctx, folder, changes, "language")
	made := make([]undoing, len(versions))
	for i, version := range versions {
		file, path, text := run[i].path, changes[i].Path, texts[i]
		at[file] = version
		made[i] = undoing{file, func() error {
			now, err := in.files.Change(ctx, folder, path, at[file], []workspace.Edit{{Text: text}}, "language")
			if err == nil {
				at[file] = now
			}
			return err
		}}
	}
	return made, cmp.Or(err, unread)
}

// step makes one change that doesn't edit a text, and answers with what
// undoes it: nil when it changed nothing. at has the version each file is at,
// as the steps and what undid them left it.
func (in *instance) step(ctx context.Context, c change, at map[string]string) (undo func() error, err error) {
	folder, path := in.place(c.path)
	if folder == in.root {
		ctx = workspace.Unsettled(ctx)
	}
	change := func(edits []workspace.Edit) error {
		now, err := in.files.Change(ctx, folder, path, at[c.path], edits, "language")
		if err == nil {
			at[c.path] = now
		}
		return err
	}
	switch c.kind {
	case createFile:
		if _, err := os.Lstat(c.path); err == nil {
			if c.options.Overwrite {
				before, err := in.text(c.path)
				if err != nil {
					return nil, err
				}
				if err := change([]workspace.Edit{{}}); err != nil {
					return nil, err
				}
				return func() error { return change([]workspace.Edit{{Text: before.Text}}) }, nil
			}
			if c.options.IgnoreIfExists {
				return nil, nil
			}
		}
		if err := in.files.Create(ctx, folder, path, workspace.Absent); err != nil {
			return nil, err
		}
		made, err := in.text(c.path)
		at[c.path] = made.Version
		return func() error {
			if now, err := in.text(c.path); err != nil || now.Text != "" {
				return errKept
			}
			return os.Remove(c.path)
		}, err
	case renameFile:
		to, err := filepath.Rel(folder, c.to)
		if err != nil || !filepath.IsLocal(to) || folder != in.root && filepath.Dir(to) != "." {
			return nil, fmt.Errorf("%s would move to %s, outside %s, which only moves within it", c.path, c.to, in.root)
		}
		over := false
		if _, err := os.Lstat(c.to); err == nil {
			switch {
			case c.options.Overwrite:
				if err := in.files.Remove(ctx, folder, to); err != nil {
					return nil, err
				}
				over = true
			case c.options.IgnoreIfExists:
				return nil, nil
			}
		}
		at[c.to] = at[c.path]
		moved := in.files.Move(ctx, folder, path, to)
		if moved != nil && !over {
			return nil, moved
		}
		return func() error {
			at[c.path] = at[c.to]
			err := in.files.Move(ctx, folder, to, path)
			if over {
				return errKept
			}
			return err
		}, moved
	}
	info, err := os.Lstat(c.path)
	switch {
	case errors.Is(err, fs.ErrNotExist) && c.options.IgnoreIfNotExists:
		return nil, nil
	case err == nil && info.IsDir() && !c.options.Recursive:
		if entries, _ := os.ReadDir(c.path); len(entries) > 0 {
			return nil, fmt.Errorf("%s is a folder with files in it, and the edit doesn't delete them", c.path)
		}
	}
	if err := in.files.Remove(ctx, folder, path); err != nil {
		return nil, err
	}
	return func() error { return errKept }, nil
}

// ordered returns edits, which LSP applies all at once to text as it was,
// in an order that applies them one after another as documents.change does:
// the last in the text first, and of those that start at the same place, the
// one that ends last first, then the later in the list first, so that inserts
// at one place keep their order. In a text with a \r\n in it, what an edit
// writes has the line break of the line it starts on, as an editor writes a
// line typed into it: a server such as gopls writes \n there too.
func ordered(text string, edits []TextEdit) []workspace.Edit {
	// crlf says of each line break whether it is a \r\n.
	var crlf []bool
	if strings.Contains(text, "\r\n") {
		for at := range len(text) {
			if text[at] == '\n' {
				crlf = append(crlf, at > 0 && text[at-1] == '\r')
			}
		}
	}
	sequence := make([]workspace.Edit, len(edits))
	for i, edit := range edits {
		written := edit.NewText
		if len(crlf) > 0 && strings.Contains(written, "\n") {
			written = strings.ReplaceAll(written, "\r\n", "\n")
			if line := edit.Range.Start.Line; line >= 0 && crlf[min(line, len(crlf)-1)] {
				written = strings.ReplaceAll(written, "\n", "\r\n")
			}
		}
		sequence[len(edits)-1-i] = workspace.Edit{Range: &edit.Range, Text: written}
	}
	slices.SortStableFunc(sequence, func(x, y workspace.Edit) int {
		a, b := x.Range, y.Range
		return cmp.Or(cmp.Compare(b.Start.Line, a.Start.Line), cmp.Compare(b.Start.Character, a.Start.Character), cmp.Compare(b.End.Line, a.End.Line), cmp.Compare(b.End.Character, a.End.Character))
	})
	return sequence
}

func (in *instance) within(path string) (string, bool) {
	rel, err := filepath.Rel(in.root, path)
	return rel, err == nil && filepath.IsLocal(rel)
}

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
