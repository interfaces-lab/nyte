package language

import (
	"context"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"time"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/internal/abs"
)

type (
	moveParams struct {
		api.Object
		Folder abs.Path `json:"folder"`
		From   string   `json:"from"`
		To     string   `json:"to"`
	}
	fileRename struct {
		OldURI string `json:"oldUri"`
		NewURI string `json:"newUri"`
	}
	renameParams struct {
		Files []fileRename `json:"files"`
	}
)

func (l *Language) move(ctx context.Context, _ api.Owner, p moveParams) (api.None, error) {
	from, err := locate(string(p.Folder), p.From)
	if err != nil {
		return api.None{}, err
	}
	to, err := locate(string(p.Folder), p.To)
	if err != nil {
		return api.None{}, err
	}
	info, err := os.Lstat(from.file())
	if err != nil {
		return api.None{}, &api.Error{Code: api.CodeNotFound, Message: p.From + " is not there"}
	}
	kind := "file"
	if info.IsDir() {
		kind = "folder"
	}
	for _, rel := range l.files.Open(from.folder) {
		file := filepath.Join(from.folder, rel)
		if _, ok := relocated(file, from.file(), from.file()); !ok {
			continue
		}
		shared, err := l.files.Text(from.folder, rel, "")
		if err != nil {
			return api.None{}, err
		}
		if disk, err := os.ReadFile(file); err != nil || string(disk) != shared.Text { //nolint:gosec // G304: a file in the folder an editor has open.
			return api.None{}, &api.Error{Code: api.CodeConflict, Message: rel + " has unsaved changes; save them or drop them before moving it"}
		}
	}

	asked, release, err := l.renaming(ctx, from, kind)
	if err != nil {
		return api.None{}, err
	}
	defer release()

	renamed := renameParams{Files: []fileRename{{OldURI: from.uri(), NewURI: to.uri()}}}
	type plan struct {
		in      *instance
		steps   []change
		planned []Planned
	}
	var plans []plan
	for _, in := range asked {
		if !in.renames.will.match(from.file(), kind) {
			continue
		}
		asked := time.Now()
		in.flush()
		s := l.server(in, from.folder, asked, nil)
		result, err := in.call(ctx, "workspace/willRenameFiles", renamed)
		if err != nil {
			if ctx.Err() != nil {
				return api.None{}, ctx.Err()
			}
			return api.None{}, fmt.Errorf("nothing was moved: %s couldn't say what moving %s changes: %v", in.server.name, p.From, err) //nolint:errorlint // %v: the server's bad_request would hide that nothing was moved.
		}
		steps, err := changes(result)
		if err != nil {
			return api.None{}, fmt.Errorf("nothing was moved: %s answered workspace/willRenameFiles with %w", in.server.name, err)
		}
		planned, err := s.Plan(&Edit{steps: steps})
		if err != nil {
			return api.None{}, &api.Error{Code: api.CodeConflict, Message: fmt.Sprintf("nothing was moved: %v", err)}
		}
		for i := range steps {
			step := &steps[i]
			if path, ok := relocated(step.path, from.file(), to.file()); ok {
				step.path, step.version = path, nil
			}
			if path, ok := relocated(step.to, from.file(), to.file()); ok {
				step.to = path
			}
		}
		for i := range planned {
			planned[i].File, _ = relocated(planned[i].File, from.file(), to.file())
		}
		plans = append(plans, plan{in: in, steps: steps, planned: planned})
	}

	if err := l.files.Move(ctx, string(p.Folder), p.From, p.To); err != nil {
		return api.None{}, err
	}
	var failures []error
	for _, plan := range plans {
		if done := plan.in.apply(ctx, plan.steps, plan.planned); !done.Applied {
			failures = append(failures, fmt.Errorf("%s: %s", plan.in.server.name, done.FailureReason))
		}
	}
	for _, in := range asked {
		if in.renames.did.match(to.file(), kind) {
			_ = in.notify("workspace/didRenameFiles", renamed)
		}
	}
	if len(failures) > 0 {
		return api.None{}, &api.Error{Code: api.CodeConflict, Message: fmt.Sprintf("%s moved to %s, but what refers to it wasn't all updated: %v", p.From, p.To, errors.Join(failures...))}
	}
	return api.None{}, nil
}

func (l *Language) renaming(ctx context.Context, t target, kind string) (asked []*instance, release func(), err error) {
	var releases []func()
	release = func() {
		for _, r := range releases {
			r()
		}
	}
	if kind == "file" {
		_, in, done, err := l.open(ctx, t.folder, t.path)
		switch {
		case err == nil:
			asked, releases = append(asked, in), append(releases, done)
		case ctx.Err() != nil:
			return nil, nil, ctx.Err()
		default:
			// A file that no server serves, whose server isn't installed, or
			// that can't be shown to it as text moves without being asked about.
			if unserved, ok := errors.AsType[*UnservedError](err); ok && unserved.State == StateUntrusted {
				return nil, nil, &api.Error{Code: api.CodeConflict, Message: "nothing was moved: " + err.Error()}
			}
			if _, refused := errors.AsType[*api.Error](err); !refused {
				return nil, nil, fmt.Errorf("nothing was moved: %w", err)
			}
		}
	}

	l.mu.Lock()
	var waiting []*instance
	for k, in := range l.running {
		rel, ok := in.within(t.file())
		// A server a folder declares for what it finds is asked nothing else.
		if !ok || in.server.starts.diagnoser || slices.Contains(asked, in) {
			continue
		}
		releases = append(releases, l.keep(k, in, rel))
		waiting = append(waiting, in)
	}
	l.mu.Unlock()

	for _, in := range waiting {
		select {
		case <-in.ready:
		case <-ctx.Done():
			release()
			return nil, nil, ctx.Err()
		}
		if state, _ := in.status(); state == StateReady {
			asked = append(asked, in)
		}
	}
	return asked, release, nil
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
