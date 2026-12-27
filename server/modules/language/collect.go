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

// planning is why a server is told an edit it sent was not applied, when the
// edit is collected: the caller plans it, and applies it or not.
const planning = "nyte plans the edit and applies it itself"

// supposing is the key a context carries, while a server is shown texts no
// file has, to say its requests are about them.
type supposing struct{}

// Operations lists the operations that change code that the server's row
// says how to carry out: the one named and those named after it and a dot,
// such as extract.function for extract, or all of them for no name.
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

// Operation is how the server's row says it carries out an operation that
// changes code.
func (s *Server) Operation(name string) Operation { return s.in.server.operations[name] }

// Withholds is why the server's row has it not asked for a kind of code
// action it declares. It is empty for a kind it is asked for.
func (s *Server) Withholds(kind string) string { return s.in.server.withholds[kind] }

// Manifest is the name of the file that says what a project of the
// server's depends on, as its row has it. It is empty when the row has none.
func (s *Server) Manifest() string { return s.in.server.manifest }

// Published is what the server last published about a file it is shown, as
// LSP writes diagnostics. A server publishes in its own time: what says it
// has published is the caller's to know.
func (s *Server) Published(file string) []jsontext.Value {
	found, _, _, _ := s.in.published(fileURI(file))
	published := make([]jsontext.Value, len(found))
	for i, each := range found {
		published[i] = jsontext.Value(each)
	}
	return published
}

// Formatting is the options the server's row has textDocument/formatting
// asked with. It is nil when the row has none.
func (s *Server) Formatting() jsontext.Value { return s.in.server.formatting }

// Collect sends one LSP request and answers with its result and with the
// workspace edits the server sent while it worked on it, as
// workspace/applyEdit sends them, in the order they came. None of them is
// applied: the server is told so, and that the caller plans the edit. A
// server may then fail the request for that reason, as gopls does, which is
// no error here. No other workspace/executeCommand runs meanwhile, so the
// edits are this request's. When ctx ends first, the server is told to stop,
// and what it sends until it has answered is still not applied.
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
		in.commands.Lock()
		defer in.commands.Unlock()
		if err := ctx.Err(); err != nil {
			got.err = err
			return
		}
		in.mu.Lock()
		in.collected = &got.edits
		in.mu.Unlock()
		defer func() {
			in.mu.Lock()
			in.collected = nil
			in.mu.Unlock()
		}()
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

// Suppose shows the server texts in place of what files hold, by their
// absolute paths, runs ask, and then shows the server the files as they are
// again. A file that is not there is one the server is shown until ask
// returns. Nothing changes on disk or in a document. ask's requests go to the
// server with the context it is given; every other request to the server
// waits until ask returns, so that none is answered from a text no file has.
// ask must not show the server a file.
func (s *Server) Suppose(ctx context.Context, texts map[string]string, ask func(context.Context) error) error {
	in := s.in
	// Claim supposed and drain in-flight normal requests before locking
	// syncing, so Whole can call viewed without deadlocking.
	in.mu.Lock()
	for in.supposed != nil {
		over := in.supposed
		in.mu.Unlock()
		select {
		case <-over:
		case <-ctx.Done():
			return ctx.Err()
		}
		in.mu.Lock()
	}
	if err := ctx.Err(); err != nil {
		in.mu.Unlock()
		return err
	}
	over := make(chan struct{})
	in.supposed = over
	defer func() {
		in.mu.Lock()
		in.supposed, in.trying = nil, false
		in.mu.Unlock()
		close(over)
	}()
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
			return fmt.Errorf("%s failed: %s", in.server.name, msg)
		case <-ctx.Done():
			return ctx.Err()
		}
	}
	in.trying = true
	in.mu.Unlock()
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
