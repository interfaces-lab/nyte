package language

import (
	"context"
	"encoding/json/jsontext"
	"encoding/json/v2"
	"fmt"
	"path/filepath"
	"slices"

	"github.com/interfaces-lab/nyte/server/api"
)

// Checks says whether the server can say all it finds wrong in some file:
// it answers textDocument/diagnostic, as Pulls says, or publishes it, as
// Tells says.
func (s *Server) Checks() bool {
	return s.Offers("textDocument/diagnostic", "diagnosticProvider") || len(s.in.server.diagnoses) > 0 || s.in.server.tells
}

// Pulls says whether the server answers textDocument/diagnostic for a file
// with all it has to say about it: it named a diagnosticProvider or
// registered the request, or its row says it answers for the file's language
// without saying so.
func (s *Server) Pulls(file string) bool {
	return s.Offers("textDocument/diagnostic", "diagnosticProvider") || slices.Contains(s.in.server.diagnoses, s.l.language(s.in.server, file))
}

// Uncoded is what the server writes as the code of a finding it has no code
// for, as its row says: a finding with that code has none. It is empty for a
// server that leaves the code out.
func (s *Server) Uncoded() string { return s.in.server.uncoded }

// Unparsed is the source of the error the server finds in a file it can't
// parse, as its row says, where it answers for such a file as for one with
// nothing to change. It is empty when the row names none.
func (s *Server) Unparsed() string { return s.in.server.unparsed }

// Tells says the server's row has it publish all it has to say about a file
// once each time the file is opened in it, which Told reads.
func (s *Server) Tells() bool { return s.in.server.tells }

// Told opens a file in the server and answers with the diagnostics the
// server publishes for it, as LSP writes them. A file the server is already
// shown is closed in it and opened again, so that what it publishes is of the
// file and of what the file includes as they are now. The file is closed
// again afterwards unless an editor has it open or a caller holds it. ok is
// false when ctx ended, or the server stopped, before the server published
// for the file.
func (s *Server) Told(ctx context.Context, file string) (told []jsontext.Value, ok bool, err error) {
	in := s.in
	rel, _ := in.within(file)
	uri := fileURI(file)
	in.mu.Lock()
	for wait := in.telling[rel]; wait != nil; wait = in.telling[rel] {
		in.mu.Unlock()
		select {
		case <-wait:
		case <-in.dead:
			_, message := in.status()
			return nil, false, fmt.Errorf("%s failed: %s", in.server.name, message)
		case <-ctx.Done():
			return nil, false, nil
		}
		in.mu.Lock()
	}
	if in.telling == nil {
		in.telling = map[string]chan struct{}{}
	}
	done := make(chan struct{})
	in.telling[rel] = done
	in.mu.Unlock()
	defer func() {
		in.mu.Lock()
		delete(in.telling, rel)
		close(done)
		in.mu.Unlock()
	}()
	release := s.l.keep(in.key, in, rel)
	defer func() {
		release()
		in.syncing.Lock()
		defer in.syncing.Unlock()
		in.mu.Lock()
		held := in.holds[rel] > 0
		in.mu.Unlock()
		if _, shown := in.shown[rel]; shown && !held && !slices.Contains(in.files.Open(in.root), rel) {
			_ = in.hide(rel)
		}
	}()

	in.syncing.Lock()
	if _, shown := in.shown[rel]; shown {
		err = in.close(rel)
	}
	if err == nil {
		_, err = in.show(rel)
	}
	opened := in.shown[rel].number
	in.syncing.Unlock()
	if err != nil {
		return nil, false, err
	}

	for {
		published, version, _, woken := in.published(uri)
		if version != nil && *version == opened {
			told = make([]jsontext.Value, len(published))
			for i, each := range published {
				told[i] = jsontext.Value(each)
			}
			return told, true, nil
		}
		select {
		case <-woken:
		case <-in.dead:
			_, message := in.status()
			return nil, false, fmt.Errorf("%s failed: %s", in.server.name, message)
		case <-ctx.Done():
			return nil, false, nil
		}
	}
}

// Places says what an answer says of a file the server has in none of the
// projects it loaded, when the server can be asked which files those are,
// as Placed asks it. It is empty when it can't.
func (s *Server) Places() string {
	var offered []string
	if json.Unmarshal(s.Capability("executeCommandProvider.commands"), &offered) != nil || !slices.Contains(offered, s.in.server.places.command) {
		return ""
	}
	return s.in.server.places.outside
}

// Placed says whether a file is in a project the server has loaded. A server
// may resolve placement by folder rather than per-file build conditions, so a
// file excluded from the build can still count as placed when a sibling in its
// folder is built; callers must not take Placed as proof the file itself was
// built. A server may load a project only after being shown the file.
func (s *Server) Placed(ctx context.Context, file string) (bool, error) {
	places := s.in.server.places
	answer, err := s.in.call(ctx, "workspace/executeCommand", map[string]any{
		"command":   places.command,
		"arguments": []any{map[string]any{places.files: []string{fileURI(file)}}},
	})
	if err != nil {
		return false, err
	}
	var found map[string]jsontext.Value
	if err := json.Unmarshal(answer, &found); err != nil {
		return false, &api.Error{Code: api.CodeBadRequest, Message: s.in.server.name + " answered " + places.command + " with what isn't an object"}
	}
	var projects []jsontext.Value
	_ = json.Unmarshal(found[places.found], &projects)
	return len(projects) > 0, nil
}

// Guesses is what an answer says of a file the server finds errors in when
// it builds the file by guess: its row says it guesses for a file with none
// of its markers above it, from the file's folder up to the one the server
// was asked for in. It is empty for a file the server has a marker for.
func (s *Server) Guesses(file string) string {
	if s.in.server.guesses == "" {
		return ""
	}
	for dir := filepath.Dir(file); ; dir = filepath.Dir(dir) {
		if s.in.server.marks(dir) {
			return ""
		}
		if dir == s.folder || dir == filepath.Dir(dir) {
			return s.in.server.guesses
		}
	}
}
