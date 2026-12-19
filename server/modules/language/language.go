// Package language runs Language Server Protocol servers, such as gopls and
// typescript-language-server, for the files in the owner's folders. It finds
// the server for a file, starts one per project and stops it once it has been
// idle for a while. Clients and the broker's code tools send their requests
// through it, and it shows each server the text of the files the owner's
// editors have open, unsaved changes included.
package language

import (
	"bytes"
	"context"
	"encoding/json/jsontext"
	"encoding/json/v2"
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
	"github.com/interfaces-lab/nyte/server/internal/abs"
	"github.com/interfaces-lab/nyte/server/internal/tree"
	"github.com/interfaces-lab/nyte/server/workspace"
)

const (
	settleFor  = 40 * time.Millisecond
	stopWithin = 2 * time.Second
	idleFor    = 5 * time.Minute
)

type server struct {
	name      string
	commands  [][]string
	languages map[string]string
	markers   []string
	// options are the initializationOptions. settings are what
	// workspace/configuration answers, by section; announce says they are
	// also pushed with workspace/didChangeConfiguration once the server is
	// initialized, for a server that reads some only from there.
	options, settings jsontext.Value
	announce          bool
}

var servers = []server{
	{
		name:      "gopls",
		commands:  [][]string{{"gopls"}},
		languages: map[string]string{".go": "go", "go.mod": "go.mod", "go.work": "go.work"},
		markers:   []string{"go.work", "go.mod"},
		options:   jsontext.Value(goplsSettings),
		settings:  jsontext.Value(`{"gopls": ` + goplsSettings + `}`),
	},
	{
		name:     "typescript",
		commands: [][]string{{"typescript-language-server", "--stdio"}, {"tsgo", "--lsp", "--stdio"}, {"tsc", "--lsp", "--stdio"}},
		languages: map[string]string{
			".ts": "typescript", ".tsx": "typescriptreact", ".js": "javascript", ".jsx": "javascriptreact",
			".mts": "typescript", ".cts": "typescript", ".mjs": "javascript", ".cjs": "javascript",
		},
		markers:  []string{"tsconfig.json", "jsconfig.json", "package.json"},
		options:  jsontext.Value(typescriptOptions),
		settings: jsontext.Value(typescriptSettings),
		announce: true,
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

// Language is the service that runs the language servers. A server runs while
// a call or a diagnostics stream uses it, and shuts down once nothing has
// used it for five minutes.
type Language struct {
	// Trees records the process tree of each server it starts, so the next
	// server to start ends what a crash left running. A nil ledger records
	// nothing.
	Trees *tree.Ledger

	files *workspace.Workspace
	ctx   context.Context
	stop  context.CancelFunc

	mu      sync.Mutex
	closed  bool
	running map[key]*instance
}

type (
	key struct{ server, root string }

	fileParams struct {
		api.Object
		Folder abs.Path `json:"folder"`
		Path   string   `json:"path"`
	}
	requestParams struct {
		api.Object
		Folder abs.Path       `json:"folder"`
		Path   string         `json:"path"`
		Method string         `json:"method"`
		Params api.JSONObject `json:"params"`
	}
	answered struct {
		api.Object
		Result value `json:"result"`
	}
	tokened struct {
		api.Object
		Types     []string `json:"types"`
		Modifiers []string `json:"modifiers"`
		Data      []uint32 `json:"data"`
	}
	diagnosed struct {
		api.Object
		Diagnostics []api.JSONObject `json:"diagnostics"`
	}
	statuses struct {
		api.Object
		Servers []Status `json:"servers"`
	}
)

// State says how a language server for a project is doing.
type State string

const (
	// StateStarting is a server that is starting and doesn't take requests
	// yet.
	StateStarting State = "starting"
	// StateReady is a server that takes requests.
	StateReady State = "ready"
	// StateFailed is a server that failed to start or exited. The next
	// request or diagnostics stream starts it again.
	StateFailed State = "failed"
	// StateMissing is a server that isn't installed.
	StateMissing State = "missing"
)

// JSONSchema returns the JSON Schema the API checks a State against.
func (State) JSONSchema() *jsonschema.Schema {
	return &jsonschema.Schema{Type: "string", Enum: []any{StateStarting, StateReady, StateFailed, StateMissing}}
}

// Status reports how the server for a project is doing, as language.status
// answers.
type Status struct {
	// Name is the server's name, such as gopls.
	Name string `json:"name"`
	// Root is the root folder of the project the server runs for.
	Root  string `json:"root"`
	State State  `json:"state"`
	// Message says what went wrong for StateFailed, and which commands
	// were looked for for StateMissing.
	Message string `json:"message,omitzero"`
	// Progress is the work the server last reported on, such as loading a
	// project; absent when it has reported none.
	Progress *Progress `json:"progress,omitzero"`
}

// value is a JSON value the server answered, sent on as it is. Its schema
// takes any value.
type value jsontext.Value

func (v value) MarshalJSONTo(enc *jsontext.Encoder) error { return enc.WriteValue(jsontext.Value(v)) }
func (value) JSONSchema() *jsonschema.Schema              { return &jsonschema.Schema{} }

// target is a file: path, relative to the absolute folder.
type target struct{ folder, path string }

// launchPolicy says what [Language.hold] does with a server that failed:
// keepFailed holds it as it is, to report on, and restartFailed starts a new
// one.
type launchPolicy uint8

const (
	keepFailed launchPolicy = iota
	restartFailed
)

// New returns the service. It reads the files' unsaved text from files.
func New(files *workspace.Workspace) *Language {
	ctx, stop := context.WithCancel(context.Background())
	return &Language{files: files, ctx: ctx, stop: stop, running: map[key]*instance{}}
}

// Close shuts every server down and waits for them to exit.
func (l *Language) Close() error {
	l.mu.Lock()
	l.closed = true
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

// Methods returns the API methods the service serves.
func (l *Language) Methods() []api.Method {
	const within = " folder is an absolute path and path is relative to it. The server for the file is the first one installed among those that serve it: gopls for Go; typescript-language-server, tsgo or tsc --lsp for TypeScript and JavaScript; rust-analyzer; clangd for C, C++ and Objective-C; sourcekit-lsp for Swift; basedpyright or pyright for Python. A server is looked for in each node_modules/.bin from the file's folder up to folder, then on the PATH. It runs for the project the file is in. The project's root is the nearest folder holding a file that marks one, such as go.mod or package.json, or folder when there is none. A file no server serves, or whose server isn't installed, is not_found with what to install."
	return []api.Method{
		api.Define("language.request", "Send one Language Server Protocol request to the server for a file and answer with its result, as the server sent it. method is the LSP method, such as textDocument/definition, and params are its LSP params, passed on untouched: name the file in them as a file:// URI of its absolute path, and expect file:// URIs in the answer. Before the request goes, the server is shown the file's text as its editors share it, unsaved changes included. A server that is starting is waited for. An error the server answers with is a bad_request carrying its message. Cancel the call to cancel the request. The server was told the client handles what VS Code's does: snippets in completions, signature help with parameter label offsets, code actions resolved for their edit, inlay hints, folding and selection ranges, linked editing, call hierarchy, workspace symbols, and formatting of a file, a range or as you type. A workspace edit the server answers with, as for textDocument/rename or a code action's edit, is applied with language.apply. A workspace edit that the server sends while it works on a request, such as workspace/applyEdit after workspace/executeCommand runs a code action's command, is applied as language.apply applies one, before the call answers. The server is told whether it was applied, and why not."+within, l.request),
		api.Define("language.apply", "Apply a workspace edit, as LSP writes one, that the server for a file answered with, such as for textDocument/rename, a code action's edit or workspace/willRenameFiles. Its changes are applied in order. An edit to a file that a document holds changes the text its editors share and leaves it unsaved, and documents.open sends the change with the origin language. An edit to any other file, and making, moving and deleting files, change the disk, and a deleted file goes to the Trash. An edit made for a version of a file's text, as the server numbered the versions it was shown, applies only while the text is that version. An edit for an older version is a conflict, found before anything is changed, so nothing changes. A change that fails is a conflict that says why, and how many changes before it were applied. The server is then shown the files it was shown, as they are now."+within, l.edit),
		api.Stream("language.diagnostics", "Follow the diagnostics for a file. The call stays open and sends an event whenever the list changes. diagnostics holds every LSP diagnostic the server has for the file. The first event comes once the server is ready. The server is shown the file's text as its editors share it, and again whenever it changes, so unsaved changes are diagnosed too. A server that pulls diagnostics is asked again when it says a change to another file changed them. Cancel the call to stop."+within, l.diagnostics, api.Repeatable),
		api.Define("language.tokens", "Say what each name in a file is, as the server for it sees it, so an editor can colour names by meaning: a package apart from a type, a parameter apart from a field. types and modifiers are the server's legend, and data its semantic tokens for the whole file in the LSP encoding, five numbers to a token: the line after the last token's, the UTF-16 column after the last token's start on the same line or from the line's start, the length, the index of its type in types, and a bit for each of its modifiers. The tokens are for the file's text as its editors share it when the call is answered. All three are empty when the server colours no names."+within, l.tokens, api.Repeatable),
		api.Define("language.status", "Say how the servers that serve a file are doing, starting them when they aren't running. Each has its name, the root of the project it runs for, and state: starting, ready, failed with message saying what went wrong, or missing with message naming the commands looked for. progress is the work the server last reported on, such as loading a project. It has a title, a message and a percentage when the server gave them, and done once the work has ended and no other work goes on. It is absent until the server reports work. A server that failed is started again by the next language.request or language.diagnostics."+within, l.status, api.Repeatable),
		api.Define("language.move", "Move or rename a file or a folder as files.move does, and update what refers to it, such as the imports of other files. Before the move, the servers running for the projects it is in, and the server for the file, which is started when it isn't running, are asked with workspace/willRenameFiles when they say they handle such a move. After the move, the edits they answered are applied as language.apply applies them, with an edit to a moved file applied at its new path, and the servers are told with workspace/didRenameFiles. When a server can't answer, nothing moves and the call fails. When a file to be moved has a document with unsaved changes, nothing moves and the call is a conflict: save or drop the changes first. When some edits couldn't be applied, the move stays done and the call is a conflict that says which. from and to are paths relative to folder, which is an absolute path. A path that leads out of the folder is refused.", l.move),
	}
}

// open syncs the file at path in folder with its server, and holds the
// server until release is called.
func (l *Language) open(ctx context.Context, folder, path string) (t target, in *instance, release func(), err error) {
	if t, err = locate(folder, path); err != nil {
		return target{}, nil, nil, err
	}
	if in, release, err = l.serving(ctx, t); err != nil {
		return target{}, nil, nil, err
	}
	if _, err := in.sync(t); err != nil {
		release()
		return target{}, nil, nil, err
	}
	return t, in, release, nil
}

func (l *Language) request(ctx context.Context, _ api.Owner, p requestParams) (answered, error) {
	result, err := l.Request(ctx, string(p.Folder), p.Path, p.Method, p.Params)
	if err != nil {
		return answered{}, err
	}
	return answered{Result: value(result)}, nil
}

// Request sends one LSP request to the server for path in folder and returns
// its result, as language.request does. The server's own tools call it.
func (l *Language) Request(ctx context.Context, folder, path, method string, params any) (jsontext.Value, error) {
	_, in, release, err := l.open(ctx, folder, path)
	if err != nil {
		return nil, err
	}
	defer release()
	return in.call(ctx, method, params)
}

// Diagnostics follows the diagnostics for path in folder as
// language.diagnostics does, calling emit with each list until ctx ends.
func (l *Language) Diagnostics(ctx context.Context, folder, path string, emit func([]api.JSONObject) error) error {
	_, err := l.diagnostics(ctx, api.Owner{}, fileParams{Folder: abs.Path(folder), Path: path}, func(d diagnosed) error { return emit(d.Diagnostics) })
	return err
}

func (l *Language) tokens(ctx context.Context, _ api.Owner, p fileParams) (tokened, error) {
	t, in, release, err := l.open(ctx, string(p.Folder), p.Path)
	if err != nil {
		return tokened{}, err
	}
	defer release()
	if len(in.legend.Types) == 0 {
		return tokened{Types: in.legend.Types, Modifiers: in.legend.Modifiers}, nil
	}
	var params textDocParams
	params.TextDocument.URI = t.uri()
	result, err := in.call(ctx, "textDocument/semanticTokens/full", params)
	if err != nil {
		return tokened{}, err
	}
	var answer struct {
		Data []uint32 `json:"data"`
	}
	if err := json.Unmarshal(result, &answer); err != nil {
		return tokened{}, err
	}
	return tokened{Types: in.legend.Types, Modifiers: in.legend.Modifiers, Data: answer.Data}, nil
}

func (l *Language) diagnostics(ctx context.Context, _ api.Owner, p fileParams, emit func(diagnosed) error) (api.None, error) {
	t, err := locate(string(p.Folder), p.Path)
	if err != nil {
		return api.None{}, err
	}
	uri := t.uri()
	var (
		sent    []api.JSONObject
		params  textDocParams
		release func()
	)
	params.TextDocument.URI = uri
	defer func() {
		if release != nil {
			release()
		}
	}()

	for first := true; ; first = false {
		in, done, err := l.serving(ctx, t)
		if release != nil {
			release()
		}
		if release = done; err != nil {
			return api.None{}, err
		}
		changed, err := in.sync(t)
		if err != nil {
			return api.None{}, err
		}
		diagnostics, published := in.published(uri)
		in.mu.Lock()
		refreshed := in.refreshed
		in.mu.Unlock()
		if in.pulling {
			result, err := in.call(ctx, "textDocument/diagnostic", params)
			if err != nil {
				return api.None{}, err
			}
			var report struct {
				Items []api.JSONObject `json:"items"`
			}
			if err := json.Unmarshal(result, &report); err != nil {
				return api.None{}, err
			}
			diagnostics = append(report.Items, diagnostics...)
		}

		if first || !slices.EqualFunc(diagnostics, sent, func(a, b api.JSONObject) bool { return bytes.Equal(a, b) }) {
			if err := emit(diagnosed{Diagnostics: diagnostics}); err != nil {
				return api.None{}, err
			}
			sent = diagnostics
		}

		select {
		case <-changed:
		case <-published:
		case <-refreshed:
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

// hold returns the instance of s for root, launching it when none runs, and
// keeps it running for t until release is called.
func (l *Language) hold(s *server, argv []string, root string, t target, policy launchPolicy) (in *instance, release func(), err error) {
	path, _ := filepath.Rel(root, t.file())
	l.mu.Lock()
	defer l.mu.Unlock()
	if l.closed {
		return nil, nil, context.Canceled
	}
	k := key{s.name, root}
	in = l.running[k]
	if in != nil && policy == restartFailed {
		if state, _ := in.status(); state == StateFailed {
			in = nil
		}
	}
	if in == nil {
		in = launch(l.ctx, s, argv, root, t.folder, l.files, l.Trees)
		l.running[k] = in
	}
	return in, l.keep(k, in, path), nil
}

// keep holds in, running as k, for path, relative to its root, until
// release is called. The caller holds l.mu.
func (l *Language) keep(k key, in *instance, path string) (release func()) {
	in.mu.Lock()
	in.holds[path]++
	if in.idle != nil {
		in.idle.Stop()
		in.idle = nil
	}
	in.mu.Unlock()
	return sync.OnceFunc(func() { l.release(k, in, path) })
}

// release lets go of path on in. Once nothing holds in for idleFor, it is
// shut down and forgotten.
func (l *Language) release(k key, in *instance, path string) {
	in.mu.Lock()
	defer in.mu.Unlock()
	if in.holds[path]--; in.holds[path] > 0 {
		return
	}
	delete(in.holds, path)
	if len(in.holds) > 0 {
		return
	}
	var timer *time.Timer
	timer = time.AfterFunc(idleFor, func() {
		l.mu.Lock()
		in.mu.Lock()
		idle := in.idle == timer && !l.closed
		if idle {
			in.idle = nil
			if l.running[k] == in {
				delete(l.running, k)
			}
		}
		in.mu.Unlock()
		l.mu.Unlock()
		if idle {
			ctx, cancel := context.WithTimeout(l.ctx, stopWithin)
			defer cancel()
			in.shutdown(ctx)
		}
	})
	in.idle = timer
}

func (l *Language) status(_ context.Context, _ api.Owner, p fileParams) (statuses, error) {
	t, err := locate(string(p.Folder), p.Path)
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
		in, release, err := l.hold(s, argv, root, t, keepFailed)
		if err != nil {
			return statuses{}, err
		}
		release()
		state, message := in.status()
		answer.Servers = append(answer.Servers, Status{Name: s.name, Root: root, State: state, Message: message, Progress: in.progress()})
	}
	return answer, nil
}

// serving holds the ready instance that serves t until release is called. It
// runs the first server installed among those that serve the file.
func (l *Language) serving(ctx context.Context, t target) (in *instance, release func(), err error) {
	var (
		s            *server
		argv, wanted []string
	)
	for each := range t.servers() {
		if found, ok := each.find(t); ok {
			s, argv = each, found
			break
		}
		wanted = append(wanted, each.wanted())
	}
	switch {
	case s == nil && wanted == nil:
		return nil, nil, &api.Error{Code: api.CodeNotFound, Message: "no language server serves " + t.path}
	case s == nil:
		return nil, nil, &api.Error{Code: api.CodeNotFound, Message: fmt.Sprintf("%s needs a language server that isn't installed: install %s", t.path, strings.Join(wanted, ", or "))}
	}
	if in, release, err = l.hold(s, argv, t.root(s), t, restartFailed); err != nil {
		return nil, nil, err
	}
	select {
	case <-in.ready:
	case <-ctx.Done():
		release()
		return nil, nil, ctx.Err()
	}
	if state, message := in.status(); state == StateFailed {
		release()
		return nil, nil, fmt.Errorf("%s failed: %s", s.name, message)
	}
	return in, release, nil
}

// locate checks folder and path as the API does for language's methods, for
// the Go callers of Request and Diagnostics, which it doesn't check.
func locate(folder, path string) (target, error) {
	if !filepath.IsAbs(folder) || !filepath.IsLocal(path) {
		return target{}, &api.Error{Code: api.CodeBadRequest, Message: fmt.Sprintf("folder is %q and path %q; give an absolute folder and a path inside it", folder, path)}
	}
	return target{folder: filepath.Clean(folder), path: filepath.Clean(path)}, nil
}

func (t target) file() string    { return filepath.Join(t.folder, t.path) }
func (t target) uri() string     { return fileURI(t.file()) }
func fileURI(path string) string { return (&url.URL{Scheme: "file", Path: path}).String() }

// folders yields the folders from the file's own up to t.folder.
func (t target) folders() iter.Seq[string] {
	return func(yield func(string) bool) {
		for rel := filepath.Dir(t.path); ; rel = filepath.Dir(rel) {
			if !yield(filepath.Join(t.folder, rel)) || rel == "." {
				return
			}
		}
	}
}

// servers yields the servers that serve the file, in order of preference.
func (t target) servers() iter.Seq[*server] {
	return func(yield func(*server) bool) {
		for i := range servers {
			if servers[i].language(t.path) != "" && !yield(&servers[i]) {
				return
			}
		}
	}
}

// root is the root of the project s runs for: the nearest folder that holds
// one of s's markers, or t.folder.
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

// language is the LSP language ID s gives the file at path, or "" when s
// doesn't serve it.
func (s *server) language(path string) string {
	if id, ok := s.languages[filepath.Base(path)]; ok {
		return id
	}
	return s.languages[filepath.Ext(path)]
}

// find returns the command line of the first of s's commands that is
// installed. It looks in each node_modules/.bin from the file's folder up to
// t.folder, then on the PATH.
func (s *server) find(t target) ([]string, bool) {
	for _, cmd := range s.commands {
		for dir := range t.folders() {
			if found, err := exec.LookPath(filepath.Join(dir, "node_modules", ".bin", cmd[0])); err == nil {
				return append([]string{found}, cmd[1:]...), true
			}
		}
		if found, err := exec.LookPath(cmd[0]); err == nil {
			return append([]string{found}, cmd[1:]...), true
		}
	}
	return nil, false
}

// wanted names the programs s runs, for a message that says what to install.
func (s *server) wanted() string {
	names := make([]string, len(s.commands))
	for i, cmd := range s.commands {
		names[i] = cmd[0]
	}
	return strings.Join(names, " or ")
}
