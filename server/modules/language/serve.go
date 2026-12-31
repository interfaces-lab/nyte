package language

import (
	"context"
	"encoding/json/jsontext"
	"fmt"
	"hash/maphash"
	"path/filepath"
	"slices"
	"sync"
	"time"

	"golang.org/x/sys/unix"

	"github.com/interfaces-lab/nyte/server/workspace"
)

// Server is the language server that serves a file, for one question asked of it from Go.
type Server struct {
	l       *Language
	in      *instance
	folder  string
	release func()

	mu   sync.Mutex
	held []func()

	began time.Time
	seen  map[string]uint64
}

var textSeed = maphash.MakeSeed()

func hashed(text string) uint64 { return maphash.String(textSeed, text) }

// An UnservedError is why no language server answers for a file.
type UnservedError struct {
	// Server is the server that serves the file. It is empty when none does.
	Server string
	// State is StateMissing, StateFailed or StateUntrusted.
	State State
	// Why is the commands to install the server, what went wrong, or what isn't trusted.
	Why string
	// Distrusted is the folder to trust for one that isn't started for that.
	Distrusted string
	reported   bool
	err        error
}

func (u *UnservedError) Error() string { return u.err.Error() }
func (u *UnservedError) Unwrap() error { return u.err }

// ProviderKey identifies the language server process that Serve uses for a file.
type ProviderKey struct {
	Server  string
	Root    string
	Command string
	// Started tells apart servers of one command that are started differently.
	Started string
}

// ProviderFor returns the identity of the language server that Serve selects for path in folder, without starting it.
func (l *Language) ProviderFor(ctx context.Context, folder, path string) (ProviderKey, error) {
	t, err := locate(folder, path)
	if err != nil {
		return ProviderKey{}, err
	}
	c, _, err := l.resolve(ctx, t)
	switch {
	case err != nil || c.server == nil:
		return ProviderKey{}, err
	case c.state == StateMissing:
		return ProviderKey{Server: c.server.name}, nil
	case c.state == StateUntrusted:
		return ProviderKey{Server: c.server.name, Root: c.root}, nil
	}
	return ProviderKey{Server: c.server.name, Root: c.root, Command: c.argv[0], Started: c.server.starts.id}, nil
}

// Ready says whether a server that serves the file at path in folder runs and is ready, without starting one.
func (l *Language) Ready(folder, path string) bool {
	file := filepath.Join(folder, path)
	l.mu.Lock()
	defer l.mu.Unlock()
	for _, in := range l.running {
		if _, ok := in.within(file); !ok || l.language(in.server, file) == "" || in.server.starts.diagnoser {
			continue
		}
		if state, _ := in.status(); state == StateReady {
			return true
		}
	}
	return false
}

// Serve answers with the server for the file at path in folder, started and ready, or an *UnservedError.
func (l *Language) Serve(ctx context.Context, folder, path string) (*Server, error) {
	t, err := locate(folder, path)
	if err != nil {
		return nil, err
	}
	in, release, err := l.serving(ctx, t)
	if err != nil {
		return nil, err
	}
	began := time.Now()
	in.flush()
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
	return l.server(in, t.folder, began, release), nil
}

func (in *instance) flush() {
	in.mu.Lock()
	watch := in.watch
	in.mu.Unlock()
	if watch != nil {
		watch.Flush()
	}
}

// Running answers with every ready server running for a project that has file in it, each held until Release.
func (l *Language) Running(ctx context.Context, folder, file string, held []*Server) ([]*Server, error) {
	type kept struct {
		in      *instance
		release func()
	}
	l.mu.Lock()
	var waiting []kept
	for k, in := range l.running {
		rel, ok := in.within(file)
		if !ok || in.server.starts.diagnoser || slices.ContainsFunc(held, func(s *Server) bool { return s.in == in }) {
			continue
		}
		waiting = append(waiting, kept{in, l.keep(k, in, rel)})
	}
	l.mu.Unlock()

	var ready []*Server
	for _, each := range waiting {
		select {
		case <-each.in.ready:
		case <-ctx.Done():
			for _, all := range waiting {
				all.release()
			}
			return nil, ctx.Err()
		}
		if state, _ := each.in.status(); state != StateReady {
			each.release()
			continue
		}
		began := time.Now()
		each.in.flush()
		ready = append(ready, l.server(each.in, folder, began, each.release))
	}
	return ready, nil
}

func (l *Language) server(in *instance, folder string, began time.Time, release func()) *Server {
	in.syncing.Lock()
	defer in.syncing.Unlock()
	seen := make(map[string]uint64, len(in.shown))
	for path, text := range in.shown {
		seen[path] = text.sum
	}
	return &Server{l: l, in: in, folder: folder, release: release, began: began, seen: seen}
}

// LoadsRoot says the server loaded every project under its root when it started.
func (s *Server) LoadsRoot() bool { return s.in.server.loads == loadsRoot }

// Aliased is what the server writes between a thing's two names where a rename gives an import or an export one of its own.
func (s *Server) Aliased() string { return s.in.server.aliased }

// Name is the server's name in the table, such as gopls or typescript.
func (s *Server) Name() string { return s.in.server.name }

// Without is what of a folder that isn't trusted the server runs without, as a clause with why.
func (s *Server) Without() string { return s.in.server.without }

// Root is the folder the server runs for.
func (s *Server) Root() string { return s.in.root }

// Language is the language the server takes a file to be in.
func (s *Server) Language(file string) string { return s.l.language(s.in.server, file) }

// Within says whether a file is under the server's root.
func (s *Server) Within(file string) bool {
	_, ok := s.in.within(file)
	return ok
}

// Package is the folder of the package a file is in: the nearest folder holding one of the server's marker files.
func (s *Server) Package(file string) string {
	for dir := filepath.Dir(file); dir != s.folder && dir != filepath.Dir(dir); dir = filepath.Dir(dir) {
		if s.in.server.marks(dir) {
			return dir
		}
	}
	return s.folder
}

// Capability is what the server answered initialize with for one of its capabilities.
func (s *Server) Capability(path string) jsontext.Value { return s.in.capability(path) }

// Offers says whether the server answers an LSP request.
func (s *Server) Offers(method, capability string) bool { return s.in.offers(method, capability) }

// Misses is what the server's answer to an LSP request leaves out though its language counts it.
func (s *Server) Misses(method string) string { return s.in.server.misses[method] }

// Shows says whether the server is shown a file now, by an editor or by a caller.
func (s *Server) Shows(file string) bool {
	rel, _ := s.in.within(file)
	s.in.syncing.Lock()
	defer s.in.syncing.Unlock()
	_, shown := s.in.shown[rel]
	return shown
}

// Loaded says the server is known to have loaded a file without being shown it.
func (s *Server) Loaded(file string) bool {
	rel, _ := s.in.within(file)
	s.in.mu.Lock()
	defer s.in.mu.Unlock()
	return s.in.loaded[rel]
}

// Answered records that the server answered a question about a file it was not shown.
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

// Show shows the server more files and keeps them shown until Release.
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
		if _, had := s.seen[rel]; !had {
			s.seen[rel] = s.in.shown[rel].sum
		}
	}
	return nil
}

func (s *Server) fits(file string, shared workspace.Shared) bool {
	if rel, ok := s.in.within(file); ok {
		s.in.syncing.Lock()
		sum, seen := s.seen[rel]
		s.in.syncing.Unlock()
		if seen {
			return sum == hashed(shared.Text)
		}
	}
	var info unix.Stat_t
	return !shared.Unsaved && unix.Stat(file, &info) == nil && time.Unix(info.Ctim.Unix()).Before(s.began)
}

// Text is a file's text as the server is shown it.
func (s *Server) Text(file string) (string, error) {
	if rel, ok := s.in.within(file); ok {
		shared, err := s.in.files.Text(s.in.root, rel, "")
		return shared.Text, err
	}
	return s.in.files.ReadText(filepath.Dir(file), filepath.Base(file))
}

// Request sends one LSP request and answers with its result.
func (s *Server) Request(ctx context.Context, method string, params any) (jsontext.Value, error) {
	return s.in.call(ctx, method, params)
}

// Notify sends one LSP notification.
func (s *Server) Notify(method string, params any) error { return s.in.notify(method, params) }

// Renames says whether the server is to be asked what a move of what is at file changes, and told of it after.
func (s *Server) Renames(file, kind string) (will, did bool) {
	return s.in.renames.will.match(file, kind), s.in.renames.did.match(file, kind)
}

// Release lets go of the server and closes the files it was shown that nothing else holds.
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

const shownFor = 2 * time.Minute

// Keep is Release, later: the files the server was shown for a question stay shown for shownFor.
func (s *Server) Keep() {
	if s.LoadsRoot() {
		s.Release()
		return
	}
	s.in.mu.Lock()
	last, watched := s.in.kept, s.in.watch != nil
	s.in.kept = s
	s.in.mu.Unlock()
	if watched {
		time.AfterFunc(shownFor, s.Release)
	} else {
		s.Release()
	}
	if last != nil {
		last.Release()
	}
}

// URI is the file:// URI of an absolute path, as LSP names a file.
func URI(file string) string { return fileURI(file) }

// Path is the absolute path a file:// URI names.
func Path(uri string) (string, bool) { return uriPath(uri) }

// Marked is the folder of the package a file is in, for the first server in the table that serves it.
func (l *Language) Marked(folder, file string) string {
	at := slices.IndexFunc(servers, func(s server) bool { return l.language(&s, file) != "" })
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

// ManifestOf is the name of the file that says what the project a file is in depends on.
func (l *Language) ManifestOf(file string) string {
	for i := range servers {
		if l.language(&servers[i], file) != "" {
			return servers[i].manifest
		}
	}
	return ""
}

// Named is the name of the first server in the table that serves a file.
func (l *Language) Named(file string) string {
	for i := range servers {
		if l.language(&servers[i], file) != "" {
			return servers[i].name
		}
	}
	return ""
}
