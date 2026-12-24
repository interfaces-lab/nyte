package language

import (
	"context"
	"encoding/json/jsontext"
	"encoding/json/v2"
	"errors"
	"fmt"
	"slices"
	"strings"

	"github.com/interfaces-lab/nyte/server/api"
)

// planning is why a server is told an edit it sent was not applied, when the
// edit is collected: the caller plans it, and applies it or not.
const planning = "nyte plans the edit and applies it itself"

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

// Formatting is the options the server's row has textDocument/formatting
// asked with. It is nil when the row has none.
func (s *Server) Formatting() jsontext.Value { return s.in.server.formatting }

// Collect sends one LSP request and answers with its result and with the
// workspace edits the server sent while it worked on it, as
// workspace/applyEdit sends them, in the order they came. None of them is
// applied: the server is told so, and that the caller plans the edit. A
// server may then fail the request for that reason, as gopls does, which is
// no error here. No other workspace/executeCommand runs meanwhile, so the
// edits are this request's. When ctx ends first, the request is left to end
// by itself, and what the server sends until then is still not applied.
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
		in.mu.Lock()
		in.collected = &got.edits
		in.mu.Unlock()
		got.result, got.err = in.call(context.WithoutCancel(ctx), method, params)
		in.mu.Lock()
		in.collected = nil
		in.mu.Unlock()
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
