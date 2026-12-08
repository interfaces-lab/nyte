// Package language runs the language servers already on the machine and
// passes the Language Server Protocol through to them.
//
// It owns three things: which server serves a file, the lifecycle of that
// server, and keeping the server's copy of a file's text current. It models
// no language feature. A client sends an LSP request and gets the LSP
// answer, so a feature a server adds needs nothing here.
//
// Nothing is downloaded or installed. A server is looked for in the
// project's node_modules/.bin and on the PATH, and one that isn't there is
// a status that says what to install.
package language

import (
	"context"
	"encoding/json/jsontext"
	"fmt"
	"iter"
	"maps"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/google/jsonschema-go/jsonschema"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/workspace"
)

const (
	// settleFor is how long the diagnostics loop waits after it is woken,
	// so a burst of keystrokes is shown to the server once.
	settleFor = 40 * time.Millisecond

	// stopWithin is how long Close gives the servers to shut down before it
	// kills them.
	stopWithin = 2 * time.Second
)

// server is a language server the package knows how to run.
type server struct {
	name string

	// commands are the ways to start it, the first one found winning.
	commands [][]string

	// languages has the LSP languageId of each file it serves, by extension,
	// or by name for a file that has no extension of its own.
	languages map[string]string

	// markers are the names of files that mark a project's root.
	markers []string
}

var servers = []server{
	{
		name:      "gopls",
		commands:  [][]string{{"gopls"}},
		languages: map[string]string{".go": "go", "go.mod": "go.mod", "go.work": "go.work"},
		markers:   []string{"go.work", "go.mod"},
	},
	{
		name:     "typescript",
		commands: [][]string{{"typescript-language-server", "--stdio"}, {"tsgo", "--lsp", "--stdio"}, {"tsc", "--lsp", "--stdio"}},
		languages: map[string]string{
			".ts": "typescript", ".tsx": "typescriptreact", ".js": "javascript", ".jsx": "javascriptreact",
			".mts": "typescript", ".cts": "typescript", ".mjs": "javascript", ".cjs": "javascript",
		},
		markers: []string{"tsconfig.json", "jsconfig.json", "package.json"},
	},
	{
		name:      "rust-analyzer",
		commands:  [][]string{{"rust-analyzer"}},
		languages: map[string]string{".rs": "rust"},
		markers:   []string{"Cargo.toml"},
	},
	{
		name:     "clangd",
		commands: [][]string{{"clangd"}},
		languages: map[string]string{
			".c": "c", ".h": "c", ".cc": "cpp", ".cpp": "cpp", ".cxx": "cpp", ".hpp": "cpp",
			".m": "objective-c", ".mm": "objective-cpp",
		},
		markers: []string{"compile_commands.json", "compile_flags.txt"},
	},
	{
		name:      "sourcekit-lsp",
		commands:  [][]string{{"sourcekit-lsp"}},
		languages: map[string]string{".swift": "swift"},
		markers:   []string{"Package.swift"},
	},
	{
		name:      "pyright",
		commands:  [][]string{{"basedpyright-langserver", "--stdio"}, {"pyright-langserver", "--stdio"}},
		languages: map[string]string{".py": "python"},
		markers:   []string{"pyproject.toml", "setup.py", "requirements.txt"},
	},
}

// Language is every language server the server runs, one for each kind of
// server and project root that has been asked about.
type Language struct {
	files *workspace.Workspace

	// ctx ends when the package closes, which kills what is still running.
	ctx  context.Context
	stop context.CancelFunc

	mu      sync.Mutex
	running map[key]*instance
}

type key struct {
	server, root string
}

type fileParams struct {
	api.Object

	Folder string `json:"folder"`
	Path   string `json:"path"`
}

type requestParams struct {
	api.Object

	Folder string         `json:"folder"`
	Path   string         `json:"path"`
	Method string         `json:"method"`
	Params api.JSONObject `json:"params"`
}

type answered struct {
	api.Object

	Result value `json:"result"`
}

type diagnosed struct {
	api.Object

	Diagnostics []api.JSONObject `json:"diagnostics"`
}

type statuses struct {
	api.Object

	Servers []Status `json:"servers"`
}

// State is the lifecycle state of a language server.
type State string

const (
	StateStarting State = "starting"
	StateReady    State = "ready"
	StateFailed   State = "failed"
	StateMissing  State = "missing"
)

func (State) JSONSchema() *jsonschema.Schema {
	return &jsonschema.Schema{Type: "string", Enum: []any{StateStarting, StateReady, StateFailed, StateMissing}}
}

// Status is one server that serves a file.
type Status struct {
	Name    string `json:"name"`
	Root    string `json:"root"`
	State   State  `json:"state"`
	Message string `json:"message,omitzero"`
}

// value is JSON a language server sent, passed on as it came.
type value jsontext.Value

func (v value) MarshalJSONTo(enc *jsontext.Encoder) error {
	return enc.WriteValue(jsontext.Value(v))
}

func (value) JSONSchema() *jsonschema.Schema {
	return &jsonschema.Schema{}
}

// target is one file a call is about.
type target struct {
	folder, path string
}

func New(files *workspace.Workspace) *Language {
	ctx, stop := context.WithCancel(context.Background())

	return &Language{files: files, ctx: ctx, stop: stop, running: map[key]*instance{}}
}

// Close asks every server to shut down and kills those that haven't after
// a short wait.
func (l *Language) Close() error {
	l.mu.Lock()
	running := slices.Collect(maps.Values(l.running))
	l.running = map[key]*instance{}
	l.mu.Unlock()

	ctx, cancel := context.WithTimeout(context.Background(), stopWithin)
	defer cancel()

	var stopping sync.WaitGroup

	for _, in := range running {
		stopping.Go(func() { in.shutdown(ctx) })
	}

	stopping.Wait()
	l.stop()

	for _, in := range running {
		<-in.done
	}

	return nil
}

func (l *Language) Methods() []api.Method {
	const within = " folder is an absolute path and path is relative to it. The server for the file is the first one installed among those that serve it: gopls for Go; typescript-language-server, tsgo or tsc --lsp for TypeScript and JavaScript; rust-analyzer; clangd for C, C++ and Objective-C; sourcekit-lsp for Swift; basedpyright or pyright for Python. A server is looked for in each node_modules/.bin from the file's folder up to folder, then on the PATH. It runs for the project the file is in, whose root is the nearest folder holding a file that marks one, such as go.mod or package.json, and else folder. A file no server serves, or whose server isn't installed, is not_found with what to install."

	return []api.Method{
		api.Define("language.request", "Send one Language Server Protocol request to the server for a file and answer with its result, as the server sent it. method is the LSP method, such as textDocument/definition, and params are its LSP params, passed on untouched: name the file in them as a file:// URI of its absolute path, and expect file:// URIs in the answer. Before the request goes, the server is shown the file's text as its editors share it, unsaved changes included. A server that is starting is waited for. An error the server answers with is a bad_request carrying its message. Cancel the call to cancel the request."+within, l.request),
		api.Stream("language.diagnostics", "Follow the diagnostics for a file. The call stays open, and sends an event whenever the list is another: diagnostics has every one the server has for the file, as LSP diagnostics. The first event comes once the server is ready. The server is shown the file's text as its editors share it, again whenever it changes, so unsaved changes are diagnosed too. Cancel the call to stop."+within, l.diagnostics, api.Repeatable),
		api.Define("language.status", "Say how the servers that serve a file are doing, starting them when they aren't running. Each has its name, the root of the project it runs for, and state: starting, ready, failed with message saying what it said, or missing with message naming the commands looked for. A server that failed is started again by the next language.request or language.diagnostics."+within, l.status),
	}
}

func (l *Language) request(ctx context.Context, _ api.Owner, p requestParams) (answered, error) {
	t, err := locate(p.Folder, p.Path)
	if err != nil {
		return answered{}, err
	}

	in, err := l.serving(ctx, t)
	if err != nil {
		return answered{}, err
	}

	_, err = in.sync(l.files, t)
	if err != nil {
		return answered{}, err
	}

	result, err := in.call(ctx, p.Method, p.Params)
	if err != nil {
		return answered{}, err
	}

	return answered{Result: value(result)}, nil
}

func (l *Language) diagnostics(ctx context.Context, _ api.Owner, p fileParams, emit func(diagnosed) error) (api.None, error) {
	t, err := locate(p.Folder, p.Path)
	if err != nil {
		return api.None{}, err
	}

	uri := t.uri()

	var sent []api.JSONObject

	for first := true; ; first = false {
		in, err := l.serving(ctx, t)
		if err != nil {
			return api.None{}, err
		}

		changed, err := in.sync(l.files, t)
		if err != nil {
			return api.None{}, err
		}

		diagnostics, published := in.published(uri)

		if in.pulling {
			pulled, err := in.pull(ctx, uri)
			if err != nil {
				return api.None{}, err
			}

			diagnostics = append(pulled, diagnostics...)
		}

		if first || !slices.EqualFunc(diagnostics, sent, func(a, b api.JSONObject) bool { return string(a) == string(b) }) {
			if err := emit(diagnosed{Diagnostics: diagnostics}); err != nil {
				return api.None{}, err
			}

			sent = diagnostics
		}

		// A server that exits is started again by the next round.
		select {
		case <-changed:
		case <-published:
		case <-in.done:
		case <-ctx.Done():
			return api.None{}, ctx.Err()
		}

		select {
		case <-time.After(settleFor):
		case <-ctx.Done():
			return api.None{}, ctx.Err()
		}
	}
}

func (l *Language) status(_ context.Context, _ api.Owner, p fileParams) (statuses, error) {
	t, err := locate(p.Folder, p.Path)
	if err != nil {
		return statuses{}, err
	}

	var answer statuses

	for s := range t.servers() {
		root := t.root(s)

		argv, ok := s.find(t)
		if !ok {
			answer.Servers = append(answer.Servers, Status{Name: s.name, Root: root, State: StateMissing, Message: "install " + s.wanted() + "; none is on the PATH or in node_modules/.bin"})

			continue
		}

		// A server that failed is left as it is, so its message can be read.
		l.mu.Lock()

		in := l.running[key{s.name, root}]
		if in == nil {
			in = l.start(s, argv, root)
		}

		l.mu.Unlock()

		state, message := in.status()
		answer.Servers = append(answer.Servers, Status{Name: s.name, Root: root, State: State(state), Message: message})
	}

	return answer, nil
}

// serving finds the server for a file, starting it when it isn't running
// or has failed, and waits until it is ready.
func (l *Language) serving(ctx context.Context, t target) (*instance, error) {
	s, argv, err := t.pick()
	if err != nil {
		return nil, err
	}

	root := t.root(s)

	l.mu.Lock()

	in := l.running[key{s.name, root}]
	if in != nil {
		if state, _ := in.status(); state == failed {
			in = nil
		}
	}

	if in == nil {
		in = l.start(s, argv, root)
	}

	l.mu.Unlock()

	select {
	case <-in.ready:
	case <-ctx.Done():
		return nil, ctx.Err()
	}

	if state, message := in.status(); state == failed {
		return nil, fmt.Errorf("%s failed: %s", s.name, message)
	}

	return in, nil
}

// start runs a server for a root and remembers it. The caller holds l.mu.
func (l *Language) start(s *server, argv []string, root string) *instance {
	in := launch(l.ctx, s, argv, root)
	l.running[key{s.name, root}] = in

	return in
}

// locate reads the file a call names. The path must stay inside the folder,
// so that walking up from it ends at the folder.
func locate(folder, path string) (target, error) {
	if !filepath.IsAbs(folder) || !filepath.IsLocal(path) {
		return target{}, &api.Error{Code: api.CodeBadRequest, Message: fmt.Sprintf("folder is %q and path %q; give an absolute folder and a path inside it", folder, path)}
	}

	return target{folder: filepath.Clean(folder), path: filepath.Clean(path)}, nil
}

func (t target) file() string {
	return filepath.Join(t.folder, t.path)
}

func (t target) uri() string {
	return fileURI(t.file())
}

// fileURI is a path as the Language Server Protocol names a file.
func fileURI(path string) string {
	return (&url.URL{Scheme: "file", Path: path}).String()
}

// folders are the file's folder and each one above it, up to the folder
// the call named.
func (t target) folders() iter.Seq[string] {
	return func(yield func(string) bool) {
		for rel := filepath.Dir(t.path); ; rel = filepath.Dir(rel) {
			if !yield(filepath.Join(t.folder, rel)) || rel == "." {
				return
			}
		}
	}
}

// servers are the servers that serve the file, installed or not.
func (t target) servers() iter.Seq[*server] {
	return func(yield func(*server) bool) {
		for i := range servers {
			if servers[i].language(t.path) != "" && !yield(&servers[i]) {
				return
			}
		}
	}
}

// pick finds the first server that serves the file and is installed, and
// the command that starts it.
func (t target) pick() (*server, []string, error) {
	var wanted []string

	for s := range t.servers() {
		if argv, ok := s.find(t); ok {
			return s, argv, nil
		}

		wanted = append(wanted, s.wanted())
	}

	if wanted == nil {
		return nil, nil, &api.Error{Code: api.CodeNotFound, Message: "no language server serves " + t.path}
	}

	return nil, nil, &api.Error{Code: api.CodeNotFound, Message: fmt.Sprintf("%s needs a language server that isn't installed: install %s", t.path, strings.Join(wanted, ", or "))}
}

// root is the root of the project the file is in, for one server.
func (t target) root(s *server) string {
	for dir := range t.folders() {
		for _, marker := range s.markers {
			if _, err := os.Stat(filepath.Join(dir, marker)); err == nil {
				return dir
			}
		}
	}

	return t.folder
}

func (s *server) language(path string) string {
	if id, ok := s.languages[filepath.Base(path)]; ok {
		return id
	}

	return s.languages[filepath.Ext(path)]
}

// find looks for the first of the server's commands that is installed: in
// each node_modules/.bin from the file's folder up, then on the PATH. It
// answers the command with the path of the program first.
func (s *server) find(t target) ([]string, bool) {
	for _, command := range s.commands {
		for dir := range t.folders() {
			if found, err := exec.LookPath(filepath.Join(dir, "node_modules", ".bin", command[0])); err == nil {
				return append([]string{found}, command[1:]...), true
			}
		}

		if found, err := exec.LookPath(command[0]); err == nil {
			return append([]string{found}, command[1:]...), true
		}
	}

	return nil, false
}

// wanted names the commands that would start the server.
func (s *server) wanted() string {
	names := make([]string, len(s.commands))

	for i, command := range s.commands {
		names[i] = command[0]
	}

	return strings.Join(names, " or ")
}
