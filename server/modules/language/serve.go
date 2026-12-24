package language

import (
	"bytes"
	"context"
	"encoding/json/jsontext"
	"encoding/json/v2"
	"fmt"
	"path/filepath"
	"slices"
	"strings"
	"sync"
)

// Server is the language server that serves a file, for one question asked of
// it from Go. It stays running, and the files it was shown stay shown, until
// Release. A file is named by its absolute path.
type Server struct {
	l       *Language
	in      *instance
	folder  string
	release func()

	mu   sync.Mutex
	held []func()
}

// An UnservedError is why no language server answers for a file: none in the table
// serves it, the one that does isn't installed, or it failed to start. It
// reads, and is answered over the API, as language.request answers it.
type UnservedError struct {
	// Server is the server that serves the file. It is empty when none does.
	Server string
	// State is StateMissing or StateFailed.
	State State
	// Why is the commands to install one of, for a server that is missing,
	// and what went wrong, for one that failed.
	Why string
	err error
}

func (u *UnservedError) Error() string { return u.err.Error() }
func (u *UnservedError) Unwrap() error { return u.err }

// ProviderKey identifies the language server process that Serve uses for a
// file. Server is empty when no server in the table serves the file, and
// Command is empty when none is installed for it.
type ProviderKey struct {
	Server  string
	Root    string
	Command string
}

// ProviderFor returns the identity of the language server that Serve selects
// for path in folder without starting it.
func (l *Language) ProviderFor(folder, path string) (ProviderKey, error) {
	t, err := locate(folder, path)
	if err != nil {
		return ProviderKey{}, err
	}
	s, root, argv, first, wanted := resolve(t)
	if s != nil {
		return ProviderKey{Server: s.name, Root: root, Command: argv[0]}, nil
	}
	if len(wanted) > 0 {
		return ProviderKey{Server: first}, nil
	}
	return ProviderKey{}, nil
}

// Serve answers with the server for the file at path in folder, as
// language.request finds it: started when it isn't running, waited for until
// it is ready, and shown the file and every file an editor has open under its
// root. It is first told of every change made on disk before the call, where
// it asked to be. A server that loads its root isn't shown the file unless an
// editor has it open. When no server can answer, the error is an
// *UnservedError.
func (l *Language) Serve(ctx context.Context, folder, path string) (*Server, error) {
	t, err := locate(folder, path)
	if err != nil {
		return nil, err
	}
	in, release, err := l.serving(ctx, t)
	if err != nil {
		return nil, err
	}
	in.mu.Lock()
	watch := in.watch
	in.mu.Unlock()
	if watch != nil {
		watch.Flush()
	}
	if in.server.loads == loadsRoot {
		in.syncing.Lock()
		err = in.follow()
		in.syncing.Unlock()
	} else {
		_, err = in.sync(t)
	}
	if err != nil {
		release()
		return nil, err
	}
	return &Server{l: l, in: in, folder: t.folder, release: release}, nil
}

// LoadsRoot says the server loaded every project under its root when it
// started and reads from the disk the files it isn't shown. It answers about
// a file without being shown it, loading the file then if it can, and refuses
// one it can't load until it is shown it.
func (s *Server) LoadsRoot() bool { return s.in.server.loads == loadsRoot }

// Name is the server's name in the table, such as gopls or typescript.
func (s *Server) Name() string { return s.in.server.name }

// Root is the folder the server runs for.
func (s *Server) Root() string { return s.in.root }

// Language is the language the server takes a file to be in, by its name.
// It is empty for a file the server doesn't serve.
func (s *Server) Language(file string) string { return s.in.server.language(file) }

// Within says whether a file is under the server's root, where it can be
// shown to it.
func (s *Server) Within(file string) bool {
	_, ok := s.in.within(file)
	return ok
}

// Package is the folder of the package a file is in: the nearest folder
// holding one of the server's marker files, from the file's up to the folder
// the server was asked for in, or that folder when none does.
func (s *Server) Package(file string) string {
	for dir := filepath.Dir(file); dir != s.folder && dir != filepath.Dir(dir); dir = filepath.Dir(dir) {
		if s.in.server.marks(dir) {
			return dir
		}
	}
	return s.folder
}

// Capability is what the server answered initialize with for one of its
// capabilities, such as referencesProvider or, with dots, a capability inside
// another, such as workspace.fileOperations.willRename. It is nil when the
// server didn't name it.
func (s *Server) Capability(path string) jsontext.Value {
	found := s.in.offered
	for name := range strings.SplitSeq(path, ".") {
		var inside map[string]jsontext.Value
		if json.Unmarshal(found, &inside) != nil {
			return nil
		}
		found = inside[name]
	}
	return found
}

// Offers says whether the server answers an LSP request: it named the
// request's capability when it started, as anything but false or null, or has
// registered the request's method since.
func (s *Server) Offers(method, capability string) bool {
	if named := bytes.TrimSpace(s.Capability(capability)); len(named) > 0 && !bytes.Equal(named, []byte("false")) && !bytes.Equal(named, []byte("null")) {
		return true
	}
	s.in.mu.Lock()
	defer s.in.mu.Unlock()
	for _, registered := range s.in.dynamic {
		if registered == method {
			return true
		}
	}
	return false
}

// Misses is what the server's answer to an LSP request leaves out though
// its language counts it, as its row says. It is empty when the row says
// nothing of the request.
func (s *Server) Misses(method string) string { return s.in.server.misses[method] }

// Shows says whether the server is shown a file now, by an editor or by a
// caller. A server that loads its root may answer for such a file from
// another view of the code than the one it loaded at the start.
func (s *Server) Shows(file string) bool {
	rel, _ := s.in.within(file)
	s.in.syncing.Lock()
	defer s.in.syncing.Unlock()
	_, shown := s.in.shown[rel]
	return shown
}

// Loaded says the server is known to have loaded a file without being shown
// it: Answered recorded that it answered a question about the file, and
// nothing has since changed the file on disk, or a file that marks a
// project.
func (s *Server) Loaded(file string) bool {
	rel, _ := s.in.within(file)
	s.in.mu.Lock()
	defer s.in.mu.Unlock()
	return s.in.loaded[rel]
}

// Answered records that the server answered a question about a file it was
// not shown, as it does for a file it has loaded. It records nothing for a
// server whose folder isn't watched for changes.
func (s *Server) Answered(file string) {
	rel, _ := s.in.within(file)
	s.in.mu.Lock()
	defer s.in.mu.Unlock()
	if s.in.watch == nil {
		return
	}
	if s.in.loaded == nil {
		s.in.loaded = map[string]bool{}
	}
	s.in.loaded[rel] = true
}

// RefusedDefinition returns a remembered textDocument/definition reply for
// a place in a file the server refused until shown, along with the cache
// generation. ok is false when nothing is remembered or the folder is not watched.
func (s *Server) RefusedDefinition(file string, line, character int) (result jsontext.Value, refusal string, gen uint64, ok bool) {
	rel, within := s.in.within(file)
	if !within {
		return nil, "", 0, false
	}
	in := s.in
	in.mu.Lock()
	defer in.mu.Unlock()
	if in.watch == nil || in.unwatched {
		return nil, "", 0, false
	}
	entry, found := in.refusedDefs[refusedDefKey{rel: rel, line: line, char: character}]
	return entry.result, entry.refusal, in.refusedGen, found
}

// RememberRefusedDefinition stores a textDocument/definition reply for a
// place in a file the server refused until shown, unless a disk or editor
// document change happened since gen or the folder is not watched.
func (s *Server) RememberRefusedDefinition(file string, line, character int, gen uint64, result jsontext.Value, refusal string) {
	rel, within := s.in.within(file)
	if !within {
		return
	}
	in := s.in
	in.mu.Lock()
	defer in.mu.Unlock()
	if in.watch == nil || in.unwatched || in.refusedGen != gen {
		return
	}
	if in.refusedDefs == nil {
		in.refusedDefs = map[refusedDefKey]refusedDef{}
	}
	in.refusedDefs[refusedDefKey{rel: rel, line: line, char: character}] = refusedDef{result: result, refusal: refusal}
}

// Show shows the server more files, as their editors share them, and keeps
// them shown until Release. A server that loads a project only once it has
// seen one of its files answers for that project from then on.
func (s *Server) Show(files ...string) error {
	s.in.syncing.Lock()
	defer s.in.syncing.Unlock()
	for _, file := range files {
		rel, ok := s.in.within(file)
		if !ok {
			return fmt.Errorf("%s is outside %s, the root %s runs for", file, s.in.root, s.in.server.name)
		}
		s.mu.Lock()
		s.held = append(s.held, s.l.keep(s.in.key, s.in, rel))
		s.mu.Unlock()
		if _, err := s.in.show(rel); err != nil {
			return err
		}
	}
	return nil
}

// Text is a file's text as the server is shown it: as its editors share it
// when it is under the server's root, and as it is on disk when it isn't.
func (s *Server) Text(file string) (string, error) {
	if rel, ok := s.in.within(file); ok {
		shared, err := s.in.files.Text(s.in.root, rel, "")
		return shared.Text, err
	}
	return s.in.files.ReadText(filepath.Dir(file), filepath.Base(file))
}

// Request sends one LSP request and answers with its result, as
// language.request does.
func (s *Server) Request(ctx context.Context, method string, params any) (jsontext.Value, error) {
	return s.in.call(ctx, method, params)
}

// Release lets go of the server and closes, in it, the files it was shown
// that nothing else holds and no editor has open.
func (s *Server) Release() {
	s.mu.Lock()
	held := slices.Clone(s.held)
	s.held = nil
	s.mu.Unlock()
	for _, release := range held {
		release()
	}
	s.release()
	s.in.syncing.Lock()
	defer s.in.syncing.Unlock()
	_ = s.in.tidy()
}

// URI is the file:// URI of an absolute path, as LSP names a file.
func URI(file string) string { return fileURI(file) }

// Path is the absolute path a file:// URI names.
func Path(uri string) (string, bool) { return uriPath(uri) }

// Marked is the folder of the package a file is in, for the first server in
// the table that serves it, found as Package finds it for a server that runs:
// the nearest folder holding one of that server's marker files, from the
// file's up to folder, or folder when none does. It is empty when no server
// serves the file. The file need not be there.
func Marked(folder, file string) string {
	at := slices.IndexFunc(servers, func(s server) bool { return s.language(file) != "" })
	if at < 0 {
		return ""
	}
	for dir := filepath.Dir(file); dir != folder && dir != filepath.Dir(dir); dir = filepath.Dir(dir) {
		if servers[at].marks(dir) {
			return dir
		}
	}
	return folder
}

// ManifestOf is the name of the file that says what the project a file is in
// depends on, as the row of the server Named names has it. It is empty when
// the row has none, and when no server serves the file.
func ManifestOf(file string) string {
	for i := range servers {
		if servers[i].language(file) != "" {
			return servers[i].manifest
		}
	}
	return ""
}

// Named is the name of the first server in the table that serves a file, by
// its name. It is empty when none does.
func Named(file string) string {
	for i := range servers {
		if servers[i].language(file) != "" {
			return servers[i].name
		}
	}
	return ""
}
