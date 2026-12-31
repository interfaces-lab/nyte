package language

import (
	"context"
	"encoding/json/jsontext"
	"encoding/json/v2"
	"errors"
	"fmt"
	"maps"
	"path/filepath"
	"slices"
	"strings"

	"github.com/interfaces-lab/nyte/server/api"
)

const planning = "nyte plans the edit and applies it itself"

type supposing struct{}

// Operations lists the code-changing operations the server's row carries out: name and those under it, or all for none.
func (s *Server) Operations(name string) []string {
	var found []string
	for each := range s.in.server.operations {
		if name == "" || each == name || strings.HasPrefix(each, name+".") {
			found = append(found, each)
		}
	}
	slices.Sort(found)
	return found
}

// Operation is how the server's row carries out an operation that changes code.
func (s *Server) Operation(name string) Operation { return s.in.server.operations[name] }

// Withholds is why the server's row has a kind of code action not asked for, or empty.
func (s *Server) Withholds(kind string) string { return s.in.server.withholds[kind] }

// Manifest is the name of the file that says what a project of the server depends on, or empty.
func (s *Server) Manifest() string { return s.in.server.manifest }

// Published is what the server last published about a file it is shown.
func (s *Server) Published(file string) []jsontext.Value {
	found, _, _, _ := s.in.published(fileURI(file))
	published := make([]jsontext.Value, len(found))
	for i, each := range found {
		published[i] = jsontext.Value(each)
	}
	return published
}

// Formatting is the options the row has textDocument/formatting asked with, or nil.
func (s *Server) Formatting() jsontext.Value { return s.in.server.formatting }

// Collect sends one LSP request and answers with its result and the workspace edits the server sent meanwhile, none applied.
func (s *Server) Collect(ctx context.Context, method string, params any) (result jsontext.Value, sent []*Edit, err error) {
	in := s.in
	var got struct {
		result jsontext.Value
		edits  []jsontext.Value
		err    error
	}
	answered := make(chan struct{})
	go func() {
		defer close(answered)
		done, err := in.collecting(ctx, &got.edits)
		if got.err = err; err != nil {
			return
		}
		defer done()
		id, answer, release, err := in.ask(ctx, method, params)
		if got.err = err; err != nil {
			return
		}
		defer release()
		select {
		case m := <-answer:
			got.result, got.err = in.answerOf(m)
		case <-in.dead:
			_, msg := in.status()
			got.err = fmt.Errorf("%s failed: %s", in.server.name, msg)
		case <-ctx.Done():
			in.cancel(id)
			select {
			case <-answer:
			case <-in.dead:
			}
			got.err = ctx.Err()
		}
	}()
	select {
	case <-answered:
	case <-ctx.Done():
		return nil, nil, ctx.Err()
	}

	result, err = got.result, got.err
	for _, each := range got.edits {
		var p struct {
			Edit jsontext.Value `json:"edit"`
		}
		if failed := json.Unmarshal(each, &p); failed != nil {
			return nil, nil, fmt.Errorf("%s sent an edit that isn't a WorkspaceEdit: %w", in.server.name, failed)
		}
		edit, failed := ReadEdit(p.Edit)
		if failed != nil {
			return nil, nil, fmt.Errorf("%s sent %w", in.server.name, failed)
		}
		sent = append(sent, edit)
	}
	if said, ok := errors.AsType[*api.Error](err); ok && len(sent) > 0 && strings.Contains(said.Message, planning) {
		err = nil
	}
	return result, sent, err
}

// Suppose shows the server texts in place of what files hold, runs ask, then shows the files as they are again.
func (s *Server) Suppose(ctx context.Context, texts map[string]string, ask func(context.Context) error) error {
	in := s.in
	over, err := in.claimSupposedAndDrain(ctx)
	if err != nil {
		return err
	}
	defer in.releaseSupposed(over)
	ctx = context.WithValue(ctx, supposing{}, over)

	in.syncing.Lock()
	defer in.syncing.Unlock()

	type document struct {
		URI        string `json:"uri"`
		LanguageID string `json:"languageId,omitzero"`
		Version    int    `json:"version"`
	}
	type opening struct {
		document
		Text string `json:"text"`
	}
	type content struct {
		Text string `json:"text"`
	}
	change := func(rel, text string, now shown) error {
		in.shown[rel] = now
		return in.notify("textDocument/didChange", struct {
			TextDocument   document  `json:"textDocument"`
			ContentChanges []content `json:"contentChanges"`
		}{TextDocument: document{URI: fileURI(filepath.Join(in.root, rel)), Version: now.number}, ContentChanges: []content{{Text: text}}})
	}

	var opened, changing []string
	defer func() {
		for _, rel := range opened {
			_ = in.hide(rel)
		}
		for _, rel := range changing {
			if shared, err := in.files.Text(in.root, rel, ""); err == nil {
				_ = change(rel, shared.Text, shown{version: shared.Version, number: in.line.texts.number(filepath.Join(in.root, rel), hashed(shared.Text)), sum: hashed(shared.Text)})
			}
		}
	}()
	for _, file := range slices.Sorted(maps.Keys(texts)) {
		rel, ok := in.within(file)
		if !ok {
			return fmt.Errorf("%s is outside %s, the root %s runs for", file, in.root, in.server.name)
		}
		if was, had := in.shown[rel]; had {
			changing = append(changing, rel)
			if err := change(rel, texts[file], shown{version: was.version, number: in.line.texts.number(filepath.Join(in.root, rel), hashed(texts[file])), sum: was.sum}); err != nil {
				return err
			}
			continue
		}
		now := shown{number: in.line.texts.number(filepath.Join(in.root, rel), hashed(texts[file]))}
		opened = append(opened, rel)
		in.opened++
		in.shown[rel] = now
		err := in.notify("textDocument/didOpen", struct {
			TextDocument opening `json:"textDocument"`
		}{TextDocument: opening{document: document{URI: fileURI(file), LanguageID: in.l.language(in.server, file), Version: now.number}, Text: texts[file]}})
		if err != nil {
			return err
		}
	}
	return ask(ctx)
}

func (in *instance) claimSupposedAndDrain(ctx context.Context) (over chan struct{}, err error) {
	in.mu.Lock()
	for in.supposed != nil {
		other := in.supposed
		in.mu.Unlock()
		select {
		case <-other:
		case <-ctx.Done():
			return nil, ctx.Err()
		}
		in.mu.Lock()
	}
	if err := ctx.Err(); err != nil {
		in.mu.Unlock()
		return nil, err
	}
	over = make(chan struct{})
	in.supposed = over
	for in.normalActive > 0 {
		if in.drained == nil {
			in.drained = make(chan struct{})
		}
		drained := in.drained
		in.mu.Unlock()
		select {
		case <-drained:
			in.mu.Lock()
		case <-in.dead:
			_, msg := in.status()
			in.releaseSupposed(over)
			return nil, fmt.Errorf("%s failed: %s", in.server.name, msg)
		case <-ctx.Done():
			in.releaseSupposed(over)
			return nil, ctx.Err()
		}
	}
	in.trying = true
	in.mu.Unlock()
	return over, nil
}

func (in *instance) releaseSupposed(over chan struct{}) {
	in.mu.Lock()
	in.supposed, in.trying = nil, false
	in.mu.Unlock()
	close(over)
}
