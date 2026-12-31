package code

import (
	"cmp"
	"context"
	"errors"
	"fmt"
	"path/filepath"
	"slices"
	"strings"
	"time"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/internal/abs"
	"github.com/interfaces-lab/nyte/server/modules/language"
	"github.com/interfaces-lab/nyte/server/workspace"
)

var relocates = operation{"relocate", "workspace/willRenameFiles", "workspace.fileOperations.willRename"}

type (
	relocateParams struct {
		api.Object
		planParams
		Folder abs.Path `json:"folder"`
		Path   string   `json:"path" jsonschema:"the file or folder to move, relative to folder"`
		To     string   `json:"to" jsonschema:"where it goes, relative to folder; the folders on the way are made"`
	}
	relocateResult struct {
		api.Object
		Changes []Change `json:"changes" jsonschema:"one for each file the move moves, with operation move, and one for each other file it changes, sorted by path"`
		Applied bool     `json:"applied" jsonschema:"the changes were made"`
		ID      string   `json:"id,omitzero" jsonschema:"names the move by what it changes: the same files and texts give the same id"`
		Answer  Answer   `json:"answer"`
	}
	fileRename struct {
		OldURI string `json:"oldUri"`
		NewURI string `json:"newUri"`
	}
	renameFiles struct {
		Files []fileRename `json:"files"`
	}
)

type move struct {
	path, to, from, dest, kind string
	moved                      []string
	opened, held               []*language.Server
	serving                    []string
	answered                   []string
	unhandled                  []string
	checked                    []string
	edit                       *language.Edit
	planned, edited            []language.Planned
}

func (c *Code) relocate(ctx context.Context, _ api.Owner, p relocateParams) (relocateResult, error) {
	q := c.ask(ctx, string(p.Folder))
	defer q.done()
	m, err := q.startMove(p.Path, p.To)
	if err != nil {
		return relocateResult{}, err
	}
	made, answer, kept := q.keptPlan(m, p.Expect)
	var markBeforePlan workspace.Mark
	if !kept {
		if markBeforePlan, err = q.code.files.Marked(q.folder); err != nil {
			return relocateResult{}, err
		}
		if made, err = q.planMove(m); err != nil {
			return relocateResult{}, err
		}
		answer = q.answer(q.relocated(m))
	}
	result := relocateResult{ID: made.id, Answer: answer}
	result.Changes, result.Applied, err = carried(made, p.planParams, answer, func() error { return q.applyMove(m) })
	switch {
	case result.Applied:
		c.kept.forget(q.folder, made.id)
	case !kept && len(made.changes) > 0:
		if move := q.keeping(m, made, answer, markBeforePlan); move != nil {
			c.kept.keep(move)
		}
	}
	return result, err
}

func (q *query) startMove(path, to string) (*move, error) {
	info, err := q.code.files.Movable(q.folder, path, to)
	if err != nil {
		return nil, err
	}
	m := &move{path: path, to: to, from: filepath.Join(q.folder, path), dest: filepath.Join(q.folder, to), kind: "file", edit: &language.Edit{}}
	if m.from == m.dest {
		return m, nil
	}
	m.moved = []string{m.from}
	if info.IsDir() {
		m.kind = "folder"
		if m.moved, err = q.listedIn(m.from); err != nil {
			return nil, err
		}
	}
	return m, q.serveMove(m)
}

func (q *query) listedIn(dir string) ([]string, error) {
	listed, truncated, err := q.code.files.Listed(q.ctx, q.folder)
	if err != nil {
		return nil, err
	}
	rel, _ := filepath.Rel(q.folder, dir)
	if truncated {
		q.gap("files in "+filepath.ToSlash(rel)+" past one listing", "a language server for them is not asked")
	}
	prefix := filepath.ToSlash(rel) + "/"
	var files []string
	for i, _ := slices.BinarySearch(listed, prefix); i < len(listed) && strings.HasPrefix(listed[i], prefix); i++ {
		if !strings.HasSuffix(listed[i], "/") {
			files = append(files, filepath.Join(q.folder, listed[i]))
		}
	}
	return files, nil
}

func (q *query) serveMove(m *move) error {
	started := map[language.ProviderKey]bool{}
	for _, file := range m.moved {
		if q.code.language.Named(file) == "" {
			continue
		}
		key, err := q.providerKey(file)
		if err != nil {
			return err
		}
		if started[key] {
			continue
		}
		started[key] = true
		server, err := q.serve(file)
		unserved, _ := errors.AsType[*language.UnservedError](err)
		switch {
		case err == nil:
			m.opened = append(m.opened, server)
		case q.ctx.Err() != nil:
			return q.ctx.Err()
		case unserved == nil:
			m.serving = append(m.serving, key.Server)
			q.gap("what refers to "+m.path, firstLine(err.Error()))
		case unserved.Server == "":
		case unserved.State == language.StateMissing:
			m.serving = append(m.serving, unserved.Server)
			m.checked = append(m.checked, fmt.Sprintf("%s is not installed, so nothing was updated: install %s", unserved.Server, unserved.Why))
		case unserved.State == language.StateFailed:
			m.serving = append(m.serving, unserved.Server)
			q.gap("what refers to "+m.path, unserved.Server+" failed to start: "+q.unservedAnswer(unserved).Reason)
		default:
			m.serving = append(m.serving, unserved.Server)
			q.gap("what refers to "+m.path, q.unservedAnswer(unserved).Reason)
		}
	}
	running, err := q.code.language.Running(q.ctx, q.folder, m.from, m.opened)
	if err != nil {
		return err
	}
	for _, server := range running {
		q.hold(server)
	}
	m.held = slices.Concat(m.opened, running)
	return nil
}

func (q *query) keptPlan(m *move, expect string) (plan, Answer, bool) {
	kept := q.code.kept.find(q.folder, expect)
	if kept == nil || kept.from != m.from || kept.dest != m.dest || !slices.Equal(kept.moved, m.moved) || !kept.made.edit.Empty() && len(m.held) == 0 {
		return plan{}, Answer{}, false
	}
	for _, file := range kept.edited {
		shared, err := q.sharedText(cmp.Or(file.From, file.File))
		if err != nil || shared.Text != file.Before || (shared.Version == workspace.Absent) != file.Made {
			return plan{}, Answer{}, false
		}
	}
	for file, version := range kept.uneditedVersions {
		if shared, err := q.sharedText(file); err != nil || shared.Version != version {
			return plan{}, Answer{}, false
		}
	}
	if q.code.files.WrittenSince(kept.markBeforePlan) {
		return plan{}, Answer{}, false
	}
	m.edit, m.planned, m.edited = kept.made.edit, kept.made.planned, kept.edited
	return kept.made, kept.answer, true
}

func (q *query) sharedText(file string) (workspace.Shared, error) {
	rel, err := filepath.Rel(q.folder, file)
	if err != nil {
		return workspace.Shared{}, err
	}
	return q.code.files.Text(q.folder, rel, "")
}

func (q *query) planMove(m *move) (plan, error) {
	if m.from != m.dest {
		if err := q.askMove(m); err != nil {
			return plan{}, err
		}
	}
	return q.buildPlan(m.edit, m.planned), nil
}

func (q *query) askMove(m *move) error {
	var answering []*language.Server
	for _, server := range m.held {
		name := server.Name()
		if will, _ := server.Renames(m.from, m.kind); !will {
			if slices.Contains(m.opened, server) {
				m.serving, m.unhandled = append(m.serving, name), append(m.unhandled, name)
			}
			continue
		}
		result, err := server.Request(q.ctx, relocates.method, m.renamed())
		if q.ctx.Err() != nil {
			return q.ctx.Err()
		}
		var edit *language.Edit
		if err == nil {
			edit, err = language.ReadEdit(result)
			if err != nil {
				err = fmt.Errorf("%s answered %s with %w", name, relocates.method, err)
			}
		} else {
			err = fmt.Errorf("%s couldn't say what moving %s changes: %v", name, m.path, err) //nolint:errorlint // %v: the server's bad_request would make the move a refusal.
		}
		m.serving = append(m.serving, name)
		if err != nil {
			q.gap("what refers to "+m.path, firstLine(err.Error()))
			continue
		}
		m.answered, answering = append(m.answered, name), append(answering, server)
		if m.edit.Empty() {
			m.edit = edit
		} else if err := m.edit.Join(edit); err != nil {
			return &api.Error{Code: api.CodeConflict, Message: err.Error() + "; nothing was changed"}
		}
	}
	slices.Sort(m.answered)
	slices.Sort(m.unhandled)
	m.answered, m.unhandled = slices.Compact(m.answered), slices.Compact(m.unhandled)
	var planned []language.Planned
	if !m.edit.Empty() {
		var err error
		if planned, err = answering[0].Plan(m.edit, answering[1:]...); err != nil {
			return &api.Error{Code: api.CodeConflict, Message: err.Error() + "; nothing was changed"}
		}
	}
	m.edit, m.planned = m.edit.Moved(planned, m.moved, m.from, m.dest)
	m.edited = slices.DeleteFunc(slices.Clone(m.planned), func(file language.Planned) bool {
		return file.From != "" && file.Before == file.After && !file.Made && !file.Gone
	})
	return nil
}

func (q *query) relocated(m *move) (provider, checked string) {
	said := m.checked
	switch {
	case len(m.answered) > 0 && len(m.edited) > 0:
		said = append(said, strings.Join(m.answered, " and ")+" said what refers to "+m.path)
	case len(m.answered) > 0:
		said = append(said, strings.Join(m.answered, " and ")+" finds nothing that refers to "+m.path)
	}
	if len(m.unhandled) > 0 {
		said = append(said, strings.Join(m.unhandled, " and ")+" does not handle moving "+m.path+": what refers to it stays as it is")
	}
	if len(m.serving) == 0 && len(m.planned) > 0 {
		said = append(said, "no language server serves "+m.path+": nothing to update")
	}
	names := slices.Compact(slices.Sorted(slices.Values(m.serving)))
	if len(names) == 1 {
		provider = names[0]
	}
	return provider, strings.Join(said, "; ")
}

func (q *query) applyMove(m *move) error {
	if err := q.ctx.Err(); err != nil {
		return err
	}
	ctx := context.WithoutCancel(q.ctx)
	files, unsettled := q.code.files, workspace.Unsettled(ctx)
	err := files.Move(unsettled, q.folder, m.path, m.to)
	if err == nil && !m.edit.Empty() {
		if err = m.held[0].Apply(ctx, m.edit, m.edited); err != nil {
			if back := files.Move(unsettled, q.folder, m.to, m.path); back != nil {
				err = &api.Error{Code: api.CodeConflict, Message: fmt.Sprintf("%v, but %s stays at %s: moving it back failed: %v", err, m.path, m.to, back)}
			}
		}
	}
	if err := cmp.Or(err, files.Settle(ctx, q.folder)); err != nil {
		return err
	}
	for _, server := range m.held {
		if _, did := server.Renames(m.from, m.kind); did {
			_ = server.Notify("workspace/didRenameFiles", m.renamed())
		}
	}
	return nil
}

func (m *move) renamed() renameFiles {
	return renameFiles{Files: []fileRename{{OldURI: language.URI(m.from), NewURI: language.URI(m.dest)}}}
}

func (q *query) keeping(m *move, made plan, answer Answer, markBeforePlan workspace.Mark) *keptMove {
	uneditedVersions := map[string]string{}
	for _, file := range m.moved {
		if slices.ContainsFunc(m.edited, func(edited language.Planned) bool { return edited.From == file }) {
			continue
		}
		shared, err := q.sharedText(file)
		if err != nil {
			return nil
		}
		uneditedVersions[file] = shared.Version
	}
	return &keptMove{folder: q.folder, from: m.from, dest: m.dest, moved: m.moved, made: made, edited: m.edited, answer: answer, uneditedVersions: uneditedVersions, markBeforePlan: markBeforePlan, at: time.Now()}
}
