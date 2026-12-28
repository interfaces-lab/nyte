package language

import (
	"bufio"
	"bytes"
	"cmp"
	"context"
	"encoding/json/jsontext"
	"encoding/json/v2"
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"reflect"
	"slices"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"time"
	"uuid"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/internal/tree"
	"github.com/interfaces-lab/nyte/server/workspace"
)

const (
	saidLimit       = 4 << 10
	methodNotFound  = -32601
	incrementalSync = 2
)

var capabilities = jsontext.Value(`{
	"window": {"workDoneProgress": true},
	"workspace": {
		"configuration": true,
		"workspaceFolders": true,
		"applyEdit": true,
		"workspaceEdit": {"documentChanges": true, "resourceOperations": ["create", "rename", "delete"], "failureHandling": "abort"},
		"didChangeWatchedFiles": {"dynamicRegistration": true, "relativePatternSupport": true},
		"executeCommand": {},
		"symbol": {},
		"fileOperations": {"willRename": true, "didRename": true},
		"diagnostics": {"refreshSupport": true},
		"inlayHint": {"refreshSupport": true}
	},
	"textDocument": {
		"synchronization": {},
		"publishDiagnostics": {"relatedInformation": true, "versionSupport": true, "tagSupport": {"valueSet": [1, 2]}, "codeDescriptionSupport": true},
		"diagnostic": {},
		"hover": {"contentFormat": ["markdown", "plaintext"]},
		"completion": {
			"contextSupport": true,
			"completionItem": {
				"snippetSupport": true,
				"documentationFormat": ["markdown", "plaintext"],
				"deprecatedSupport": true,
				"tagSupport": {"valueSet": [1]},
				"labelDetailsSupport": true,
				"resolveSupport": {"properties": ["documentation", "detail", "additionalTextEdits"]}
			}
		},
		"signatureHelp": {
			"contextSupport": true,
			"signatureInformation": {
				"documentationFormat": ["markdown", "plaintext"],
				"parameterInformation": {"labelOffsetSupport": true},
				"activeParameterSupport": true
			}
		},
		"declaration": {},
		"definition": {},
		"typeDefinition": {},
		"implementation": {},
		"references": {},
		"documentHighlight": {},
		"documentSymbol": {"hierarchicalDocumentSymbolSupport": true},
		"callHierarchy": {},
		"typeHierarchy": {},
		"rename": {"prepareSupport": true},
		"codeAction": {
			"codeActionLiteralSupport": {"codeActionKind": {"valueSet": ["", "quickfix", "refactor", "refactor.extract", "refactor.inline", "refactor.move", "refactor.rewrite", "source", "source.organizeImports", "source.fixAll"]}},
			"isPreferredSupport": true,
			"disabledSupport": true,
			"dataSupport": true,
			"resolveSupport": {"properties": ["edit"]}
		},
		"formatting": {},
		"rangeFormatting": {},
		"onTypeFormatting": {},
		"inlayHint": {},
		"foldingRange": {},
		"selectionRange": {},
		"linkedEditingRange": {},
		"semanticTokens": {
			"requests": {"full": true},
			"tokenTypes": ["namespace", "type", "class", "enum", "interface", "struct", "typeParameter", "parameter", "variable", "property", "enumMember", "event", "function", "method", "macro", "keyword", "modifier", "comment", "string", "number", "regexp", "operator", "decorator", "label"],
			"tokenModifiers": ["declaration", "definition", "readonly", "static", "deprecated", "abstract", "async", "modification", "documentation", "defaultLibrary"],
			"formats": ["relative"]
		}
	}
}`)

type instance struct {
	// l is what started it, which says what language a file is assigned.
	l      *Language
	server *server
	key    key
	// served is the folders of the files it was started for or asked about, whose
	// trust it runs on. Language guards it.
	served       map[string]struct{}
	root, folder string
	files        *workspace.Workspace
	cmd          *exec.Cmd
	tree         tree.Tree
	trees        *tree.Ledger

	ready chan struct{}
	// configured is closed once the server has been answered what it asked
	// for its configuration.
	configured chan struct{}
	// dead is closed once the server has exited, and done once nothing of it is
	// left.
	dead, done chan struct{}
	// calm is closed once the server has answered something. One started after
	// another died, which can have been of any open file, is shown only the files
	// it is asked about until then.
	calm                 chan struct{}
	line                 *lineage
	offered              jsontext.Value
	pulling, incremental bool
	// linked says what the server finds in a file can depend on other files,
	// and that it doesn't say when.
	linked bool
	// turn is held while a file is asked about again for a change elsewhere,
	// so that a file that changed itself doesn't wait behind all the others.
	turn    chan struct{}
	legend  legend
	renames renames

	writing sync.Mutex
	stdin   io.WriteCloser

	syncing sync.Mutex
	shown   map[string]shown
	// opened counts each time the server was shown a file, or a change to
	// one, since it started.
	opened uint64
	// views is the server's views of the code when it was last shown no
	// file, as viewed reads them.
	views string
	// kept is the question whose files stay shown after it was answered.
	kept *Server

	said tail

	// commands is held by each workspace/executeCommand while it runs, and
	// alone by one whose edits are collected, so that an edit the server
	// sends is the edit of the one command that could have made it send it.
	commands sync.RWMutex
	// running is the commands the client runs now, each as a question asked of
	// the texts the server had been shown when it began.
	running []*Server

	mu sync.Mutex
	// collected is the edits the server sent while a request that collects
	// them runs, and nil while none does.
	collected *[]jsontext.Value
	// supposed is open while the server is shown texts no file has. Only
	// requests about those texts go to the server until it is closed.
	supposed chan struct{}
	// trying says those texts are shown, and the requests before them answered.
	trying       bool
	normalActive int
	drained      chan struct{}
	state        State
	message      string
	reported     time.Time
	next         int64
	waiting      map[int64]chan message
	pushed       map[string]*pushed
	telling      map[string]chan struct{}
	broke        error
	holds        map[string]int
	idle         *time.Timer
	refreshed    chan struct{}
	// told is closed when the server is told of a change to some file.
	told chan struct{}
	// refreshes counts the times the server asked to be asked again for
	// what it finds.
	refreshes int
	// hinted is closed and made again each time the server asks to be asked
	// again for its inlay hints.
	hinted   chan struct{}
	working  []work
	worked   *Progress
	watchers map[string][]watcher
	// loaded is the files, by their paths under the root, that the server
	// answered a question about since they, and the files that mark a
	// project, last changed on disk.
	loaded    map[string]bool
	dynamic   map[string]string
	watch     *workspace.DiskWatch
	unwatched bool
}

type (
	legend struct {
		Types     []string `json:"tokenTypes"`
		Modifiers []string `json:"tokenModifiers"`
	}
	// shown is a text the server was shown: its version, as Workspace.Text
	// names it, the number the server knows it by, and its hash.
	shown struct {
		version string
		number  int
		sum     uint64
	}
	pushed struct {
		diagnostics []api.JSONObject
		// version is the version of the file the diagnostics are for, where
		// the server said it.
		version *int
		heard   bool
		woken   chan struct{}
	}
	message struct {
		JSONRPC string         `json:"jsonrpc"`
		ID      jsontext.Value `json:"id,omitzero"`
		Method  string         `json:"method,omitzero"`
		Params  jsontext.Value `json:"params,omitzero"`
		Result  jsontext.Value `json:"result,omitzero"`
		Error   *rpcError      `json:"error,omitzero"`
	}
	outMessage struct {
		JSONRPC string    `json:"jsonrpc"`
		ID      any       `json:"id,omitzero"`
		Method  string    `json:"method,omitzero"`
		Params  any       `json:"params,omitzero"`
		Result  any       `json:"result,omitzero"`
		Error   *rpcError `json:"error,omitzero"`
	}
	rpcError struct {
		Code    int    `json:"code"`
		Message string `json:"message"`
	}
	folder struct {
		URI  string `json:"uri"`
		Name string `json:"name"`
	}
	textDocParams struct {
		TextDocument struct {
			URI string `json:"uri"`
		} `json:"textDocument"`
	}
)

func launch(ctx context.Context, l *Language, s *server, argv []string, root, folder string, files *workspace.Workspace, trees *tree.Ledger, line *lineage) *instance {
	in := &instance{
		l:          l,
		server:     s,
		root:       root,
		folder:     folder,
		files:      files,
		tree:       tree.Tree{Tag: uuid.NewV7().String()},
		trees:      trees,
		ready:      make(chan struct{}),
		configured: make(chan struct{}),
		done:       make(chan struct{}),
		dead:       make(chan struct{}),
		calm:       make(chan struct{}),
		line:       line,
		shown:      map[string]shown{},
		state:      StateStarting,
		waiting:    map[int64]chan message{},
		pushed:     map[string]*pushed{},
		telling:    map[string]chan struct{}{},
		holds:      map[string]int{},
		refreshed:  make(chan struct{}),
		hinted:     make(chan struct{}),
		turn:       make(chan struct{}, 1),
		told:       make(chan struct{}),
		watchers:   map[string][]watcher{},
		dynamic:    map[string]string{},
	}
	in.cmd = exec.CommandContext(ctx, argv[0], argv[1:]...) //nolint:gosec // G204: the command is one from the table, found on the owner's machine.
	in.cmd.Dir = cmp.Or(s.starts.dir, root)
	environ := s.starts.environ
	if environ == nil {
		environ = os.Environ()
	}
	in.cmd.Env = slices.Concat(environ, s.starts.env, []string{in.tree.Env()})
	in.cmd.SysProcAttr = &syscall.SysProcAttr{Setsid: true}
	in.cmd.Stderr = &in.said
	// A child left running holds stderr open. Don't wait on it for long.
	in.cmd.WaitDelay = stopWithin

	stdin, err := in.cmd.StdinPipe()
	var stdout io.ReadCloser
	if err == nil {
		stdout, err = in.cmd.StdoutPipe()
	}
	if err == nil {
		err = trees.Add(in.tree.Tag)
	}
	if err == nil {
		in.stdin = stdin
		if err = in.cmd.Start(); err != nil {
			trees.Remove(in.tree.Tag)
		}
	}
	if err != nil {
		in.fail(err.Error())
		close(in.ready)
		close(in.dead)
		close(in.done)
		return in
	}
	in.tree.Session = in.cmd.Process.Pid
	_ = trees.Lead(in.tree.Tag, in.tree.Session)

	go in.read(ctx, stdout)
	go in.wait()
	go in.initialize(ctx)
	return in
}

func (in *instance) initialize(ctx context.Context) {
	defer close(in.ready)

	uri := fileURI(in.root)
	// What the row adds to the capabilities goes into them object by object.
	told := capabilities
	if in.server.capabilities != nil {
		var merge func(into, from map[string]any)
		merge = func(into, from map[string]any) {
			for name, value := range from {
				inside, object := value.(map[string]any)
				if had, ok := into[name].(map[string]any); ok && object {
					merge(had, inside)
					continue
				}
				into[name] = value
			}
		}
		var every, more map[string]any
		_ = json.Unmarshal(capabilities, &every)
		_ = json.Unmarshal(in.server.capabilities, &more)
		merge(every, more)
		told, _ = json.Marshal(every, json.Deterministic(true))
	}
	result, err := in.call(ctx, "initialize", struct {
		ProcessID  int `json:"processId"`
		ClientInfo struct {
			Name string `json:"name"`
		} `json:"clientInfo"`
		RootURI               string         `json:"rootUri"`
		WorkspaceFolders      []folder       `json:"workspaceFolders"`
		Capabilities          jsontext.Value `json:"capabilities"`
		InitializationOptions jsontext.Value `json:"initializationOptions,omitzero"`
	}{
		ProcessID: os.Getpid(),
		ClientInfo: struct {
			Name string `json:"name"`
		}{Name: "nyte"},
		RootURI:               uri,
		WorkspaceFolders:      []folder{{URI: uri, Name: filepath.Base(in.root)}},
		Capabilities:          told,
		InitializationOptions: in.server.options,
	})
	var answer struct {
		Capabilities jsontext.Value `json:"capabilities"`
	}
	var offered struct {
		TextDocumentSync       jsontext.Value `json:"textDocumentSync"`
		DiagnosticProvider     jsontext.Value `json:"diagnosticProvider"`
		SemanticTokensProvider struct {
			Legend legend `json:"legend"`
		} `json:"semanticTokensProvider"`
		Workspace struct {
			FileOperations struct {
				WillRename struct {
					Filters []fileFilter `json:"filters"`
				} `json:"willRename"`
				DidRename struct {
					Filters []fileFilter `json:"filters"`
				} `json:"didRename"`
			} `json:"fileOperations"`
		} `json:"workspace"`
	}
	if err == nil {
		if err = json.Unmarshal(result, &answer); err == nil && len(answer.Capabilities) > 0 {
			err = json.Unmarshal(answer.Capabilities, &offered)
		}
		if err != nil {
			err = fmt.Errorf("initialize answered %w", err)
		}
	}
	if err == nil {
		err = in.notify("initialized", struct{}{})
	}
	if err == nil && in.server.announce {
		err = in.notify("workspace/didChangeConfiguration", struct {
			Settings jsontext.Value `json:"settings"`
		}{Settings: in.server.settings})
	}
	if err != nil {
		// A server that is gone can't be written to, and wait says why.
		if !errors.Is(err, os.ErrClosed) && !errors.Is(err, syscall.EPIPE) {
			in.fail(err.Error())
		}
		_ = in.cmd.Process.Kill()
		<-in.dead
		return
	}

	// A server that answers as if it had no configuration until it has asked
	// for it is ready once it has been answered.
	if in.server.configures {
		select {
		case <-in.configured:
		case <-in.dead:
		case <-time.After(stopWithin):
		}
	}
	in.offered = answer.Capabilities
	in.pulling = len(offered.DiagnosticProvider) > 0 && !bytes.Equal(offered.DiagnosticProvider, []byte("null"))
	var pulls struct {
		InterFileDependencies bool `json:"interFileDependencies"`
	}
	_ = json.Unmarshal(offered.DiagnosticProvider, &pulls)
	in.linked = pulls.InterFileDependencies
	in.legend = offered.SemanticTokensProvider.Legend
	moves := offered.Workspace.FileOperations
	in.renames = renames{will: compileFilters(moves.WillRename.Filters), did: compileFilters(moves.DidRename.Filters)}
	// textDocumentSync is a TextDocumentSyncKind, or options whose change is one.
	var sync struct {
		Change int `json:"change"`
	}
	if json.Unmarshal(offered.TextDocumentSync, &sync.Change) != nil {
		_ = json.Unmarshal(offered.TextDocumentSync, &sync)
	}
	in.incremental = sync.Change == incrementalSync
	// It is shown no file yet, so the views it has now are its root's.
	views, _ := in.viewed(ctx)

	in.mu.Lock()
	in.views = views
	if in.state == StateStarting {
		in.state = StateReady
	}
	in.mu.Unlock()
	go in.attend()
}

// A DiedError is a question that a server died of, or before it was asked. The
// next question starts another server. Text is what the file asked about held,
// where Diagnostics says it.
type DiedError struct{ message, Text string }

func (e *DiedError) Error() string { return e.message }

func (in *instance) died() error {
	_, message := in.status()
	return &DiedError{message: in.server.name + " failed: " + message}
}

// Again is a method that is asked once more, of a new server, when the server
// died of it. It changes nothing before the server's last answer.
func Again[P, R any](ask func(context.Context, api.Owner, P) (R, error)) func(context.Context, api.Owner, P) (R, error) {
	return func(ctx context.Context, owner api.Owner, p P) (R, error) {
		result, err := ask(ctx, owner, p)
		if _, died := errors.AsType[*DiedError](err); died {
			return ask(ctx, owner, p)
		}
		return result, err
	}
}

// gone says whether the server has died, waiting for one that is dying: its
// pipe can break before the system says so.
func (in *instance) gone(ctx context.Context) bool {
	select {
	case <-in.dead:
		return true
	case <-ctx.Done():
	case <-time.After(passEvery * 10):
	}
	return false
}

func (in *instance) shutdown(ctx context.Context) {
	if _, err := in.call(ctx, "shutdown", nil); err == nil {
		_ = in.notify("exit", nil)
	}
	in.closeStdin()
	select {
	case <-in.done:
	case <-ctx.Done():
		if in.cmd.Process != nil {
			_ = in.cmd.Process.Kill()
		}
	}
}

func (in *instance) closeStdin() {
	in.writing.Lock()
	defer in.writing.Unlock()
	if in.stdin != nil {
		_ = in.stdin.Close()
	}
}

func (in *instance) read(ctx context.Context, stdout io.Reader) {
	err := in.receive(ctx, bufio.NewReader(stdout))
	if !errors.Is(err, io.EOF) && !errors.Is(err, os.ErrClosed) {
		in.mu.Lock()
		in.broke = err
		in.mu.Unlock()
		_ = in.cmd.Process.Kill()
	}
	in.closeStdin()
}

// Wait closes stdout once the server has exited, so a
// child that holds it open doesn't keep read going.
func (in *instance) wait() {
	exited := in.cmd.Wait()
	in.mu.Lock()
	broke := in.broke
	in.mu.Unlock()

	reason := fmt.Sprintf("%s exited: %v", in.server.name, exited)
	switch {
	case broke != nil:
		reason = fmt.Sprintf("%s: %v", in.server.name, broke)
	case exited == nil:
		reason = in.server.name + " stopped"
	}
	if stderr := strings.TrimSpace(in.said.String()); stderr != "" {
		reason += "; it said: " + stderr
	}
	in.fail(reason)
	// What waits for an answer can hold what the watch waits for.
	close(in.dead)
	in.mu.Lock()
	in.unwatched = true
	watch := in.watch
	in.mu.Unlock()
	if watch != nil {
		watch.Close()
	}
	if in.tree.End(stopWithin) == nil {
		in.trees.Remove(in.tree.Tag)
	}
	close(in.done)
}

func (in *instance) receive(ctx context.Context, r *bufio.Reader) error {
	for {
		body, err := frame(r)
		if err != nil {
			return err
		}
		var m message
		if err := json.Unmarshal(body, &m); err != nil {
			return fmt.Errorf("the server sent a message that isn't JSON-RPC: %w", err)
		}
		if string(m.ID) == "null" {
			m.ID = nil
		}
		switch {
		case m.Method == "":
			in.answered(m)
		case m.ID != nil && m.Method == "workspace/applyEdit" && in.collectEdit(m):
		case m.ID != nil:
			go in.answer(ctx, m)
		case m.Method == "textDocument/publishDiagnostics":
			in.publish(m.Params)
		case m.Method == "$/progress":
			in.progressed(m.Params)
		case m.Method == "window/showMessage" && in.server.helper:
			var said struct {
				Type    int    `json:"type"`
				Message string `json:"message"`
			}
			if json.Unmarshal(m.Params, &said) == nil && said.Type == 1 {
				in.mu.Lock()
				in.reported = time.Now()
				in.mu.Unlock()
				in.fail(said.Message)
				_ = in.cmd.Process.Kill()
			}
		}
	}
}

func frame(r *bufio.Reader) ([]byte, error) {
	var length string
	for {
		line, err := r.ReadString('\n')
		if err != nil {
			return nil, err
		}
		line = strings.TrimRight(line, "\r\n")
		if line == "" {
			break
		}
		name, value, ok := strings.Cut(line, ":")
		if !ok {
			return nil, fmt.Errorf("the server wrote %q where a header belongs", line)
		}
		if strings.EqualFold(name, "Content-Length") {
			length = strings.TrimSpace(value)
		}
	}
	size, err := strconv.ParseUint(length, 10, 31)
	if err != nil {
		return nil, fmt.Errorf("the server sent a message without a length: %w", err)
	}
	body := make([]byte, size)
	_, err = io.ReadFull(r, body)
	return body, err
}

func (in *instance) answered(m message) {
	id, err := strconv.ParseInt(string(m.ID), 10, 64)
	if err != nil {
		return
	}
	in.mu.Lock()
	waiting, ok := in.waiting[id]
	delete(in.waiting, id)
	in.mu.Unlock()
	if ok {
		waiting <- m
	}
}

// collectEdit records a workspace/applyEdit in receive order so a following
// command response cannot let Collect clear in.collected first.
func (in *instance) collectEdit(m message) bool {
	in.mu.Lock()
	collected := in.collected
	if collected != nil {
		*collected = append(*collected, m.Params)
	}
	in.mu.Unlock()
	if collected == nil {
		return false
	}
	go func() {
		_ = in.send(outMessage{ID: m.ID, Result: applied{FailureReason: planning}})
	}()
	return true
}

// A request the server sends while it works on one of the client's,
// such as workspace/applyEdit during workspace/executeCommand, is answered
// while the client's still waits.
func (in *instance) configuredOnce() {
	in.mu.Lock()
	defer in.mu.Unlock()
	select {
	case <-in.configured:
	default:
		close(in.configured)
	}
}

func (in *instance) answer(ctx context.Context, request message) {
	reply := outMessage{ID: request.ID, Result: jsontext.Value("null")}
	switch request.Method {
	case "workspace/configuration":
		var p struct {
			Items []struct {
				Section string `json:"section"`
			} `json:"items"`
		}
		_ = json.Unmarshal(request.Params, &p)
		sections := make([]jsontext.Value, len(p.Items))
		for i, item := range p.Items {
			sections[i] = in.server.section(item.Section)
		}
		reply.Result = sections
		defer in.configuredOnce()
	case "workspace/workspaceFolders":
		reply.Result = []folder{{URI: fileURI(in.root), Name: filepath.Base(in.root)}}
	case "workspace/applyEdit":
		reply.Result = in.applyEdit(ctx, request.Params)
	case "client/registerCapability":
		in.register(request.Params)
	case "client/unregisterCapability":
		in.unregister(request.Params)
	case "workspace/diagnostic/refresh":
		in.mu.Lock()
		close(in.refreshed)
		in.refreshed = make(chan struct{})
		in.refreshes++
		in.mu.Unlock()
	case "workspace/inlayHint/refresh":
		in.mu.Lock()
		close(in.hinted)
		in.hinted = make(chan struct{})
		in.mu.Unlock()
	case "window/workDoneProgress/create", "window/showMessageRequest",
		"workspace/semanticTokens/refresh", "workspace/codeLens/refresh",
		// typescript-language-server asks to start renaming what a refactor
		// named, such as an extracted constant, once it has applied it.
		// Only the editor could, and it isn't asked; the refactor stands.
		"_typescript.rename":
	default:
		reply.Result, reply.Error = nil, &rpcError{Code: methodNotFound, Message: request.Method + " is not supported"}
	}
	_ = in.send(reply)
}

func (in *instance) publish(params jsontext.Value) {
	var p struct {
		URI         string           `json:"uri"`
		Version     *int             `json:"version"`
		Diagnostics []api.JSONObject `json:"diagnostics"`
	}
	if err := json.Unmarshal(params, &p); err != nil {
		return
	}
	in.mu.Lock()
	defer in.mu.Unlock()
	if in.supposed != nil {
		return // It is of a text no file has.
	}
	pushed := in.pushedFor(p.URI)
	pushed.diagnostics, pushed.version, pushed.heard = p.Diagnostics, p.Version, true
	if pushed.woken != nil {
		close(pushed.woken)
		pushed.woken = nil
	}
}

// published is what the server last published for a file, the version of the
// file it said that was for, whether it published anything, and a channel closed
// when it publishes for the file again.
func (in *instance) published(uri string) (found []api.JSONObject, version *int, heard bool, woken <-chan struct{}) {
	in.mu.Lock()
	defer in.mu.Unlock()
	p := in.pushedFor(uri)
	if p.woken == nil {
		p.woken = make(chan struct{})
	}
	return p.diagnostics, p.version, p.heard, p.woken
}

func (in *instance) pushedFor(uri string) *pushed {
	p, ok := in.pushed[uri]
	if !ok {
		p = &pushed{}
		in.pushed[uri] = p
	}
	return p
}

func (in *instance) sync(t target) (<-chan struct{}, error) {
	in.syncing.Lock()
	defer in.syncing.Unlock()

	rel, _ := filepath.Rel(in.root, t.file())
	changed, err := in.show(rel)
	if err != nil {
		return nil, err
	}
	return changed, in.follow()
}

// syncAlone is sync that leaves out the other files while the server isn't calm.
func (in *instance) syncAlone(t target) (<-chan struct{}, error) {
	select {
	case <-in.calm:
		return in.sync(t)
	default:
	}
	in.syncing.Lock()
	defer in.syncing.Unlock()
	rel, _ := filepath.Rel(in.root, t.file())
	return in.show(rel)
}

// follow shows the server the files editors have open under its root, as
// they share them, and closes the rest as tidy does.
func (in *instance) follow() error {
	for _, path := range in.files.Open(in.root) {
		if in.l.language(in.server, filepath.Join(in.root, path)) == "" {
			continue
		}
		if _, err := in.show(path); err != nil && !errors.Is(err, errSpared) {
			return err
		}
	}
	return in.tidy()
}

// tidy closes, in the server, the files it was shown that nothing holds any
// more and no editor has open, or that it no longer serves.
func (in *instance) tidy() error {
	open := in.files.Open(in.root)
	in.mu.Lock()
	var closing []string
	for path := range in.shown {
		if in.holds[path] == 0 && (!slices.Contains(open, path) || in.l.language(in.server, filepath.Join(in.root, path)) == "") {
			closing = append(closing, path)
		}
	}
	in.mu.Unlock()
	for _, path := range closing {
		if err := in.hide(path); err != nil {
			return err
		}
	}
	return nil
}

func (in *instance) hide(path string) error {
	if err := in.close(path); err != nil {
		return err
	}
	in.mu.Lock()
	delete(in.pushed, fileURI(filepath.Join(in.root, path)))
	in.mu.Unlock()
	return nil
}

// close closes a file in the server, and leaves what the server published
// for it to whoever waits for more.
func (in *instance) close(path string) error {
	var params textDocParams
	params.TextDocument.URI = fileURI(filepath.Join(in.root, path))
	if err := in.notify("textDocument/didClose", params); err != nil {
		return err
	}
	delete(in.shown, path)
	return nil
}

var errSpared error = &api.Error{Code: api.CodeConflict, Message: "language servers die of the text this file has now, so it isn't shown to one until it changes"}

func (in *instance) show(path string) (<-chan struct{}, error) {
	was, opened := in.shown[path]
	shared, err := in.files.Text(in.root, path, was.version)
	if err != nil {
		return nil, err
	}
	if opened && was.version == shared.Version {
		return shared.Changed, nil
	}
	sum := hashed(shared.Text)
	if in.line.spares(path, sum) {
		if opened {
			err = in.hide(path)
		}
		return shared.Changed, cmp.Or(err, errSpared)
	}
	uri := fileURI(filepath.Join(in.root, path))
	now := shown{version: shared.Version, number: in.line.texts.number(filepath.Join(in.root, path), sum), sum: sum}

	switch {
	case !opened:
		type doc struct {
			URI        string `json:"uri"`
			LanguageID string `json:"languageId"`
			Version    int    `json:"version"`
			Text       string `json:"text"`
		}
		in.opened++
		err = in.notify("textDocument/didOpen", struct {
			TextDocument doc `json:"textDocument"`
		}{TextDocument: doc{URI: uri, LanguageID: in.l.language(in.server, filepath.Join(in.root, path)), Version: now.number, Text: shared.Text}})
	default:
		type doc struct {
			URI     string `json:"uri"`
			Version int    `json:"version"`
		}
		changes := []workspace.Edit{{Text: shared.Text}}
		if in.incremental && shared.Edits != nil {
			changes = shared.Edits
		}
		in.opened++
		err = in.notify("textDocument/didChange", struct {
			TextDocument   doc              `json:"textDocument"`
			ContentChanges []workspace.Edit `json:"contentChanges"`
		}{TextDocument: doc{URI: uri, Version: now.number}, ContentChanges: changes})
	}
	if err == nil {
		in.shown[path] = now
	}
	return shared.Changed, err
}

func (in *instance) call(ctx context.Context, method string, params any) (jsontext.Value, error) {
	id, answer, release, err := in.ask(ctx, method, params)
	if err != nil {
		return nil, err
	}
	defer release()
	select {
	case m := <-answer:
		if method != "initialize" {
			in.settle()
		}
		return in.answerOf(m)
	case <-in.dead:
		return nil, in.died()
	case <-ctx.Done():
		in.cancel(id)
		return nil, ctx.Err()
	}
}

// ask sends a request, and answers with its ID, where its answer comes, and a
// release function the caller invokes once it has the answer or stops waiting.
func (in *instance) ask(ctx context.Context, method string, params any) (int64, <-chan message, func(), error) {
	if err := in.forbidden(method, params); err != nil {
		return 0, nil, nil, err
	}
	in.mu.Lock()
	// While the server is shown texts no file has, a request that is not
	// about them waits, so that it is answered from the files.
	for in.supposed != nil && ctx.Value(supposing{}) != in.supposed {
		over := in.supposed
		in.mu.Unlock()
		select {
		case <-over:
		case <-ctx.Done():
			return 0, nil, nil, ctx.Err()
		}
		in.mu.Lock()
	}
	if err := ctx.Err(); err != nil {
		in.mu.Unlock()
		return 0, nil, nil, err
	}
	normal := in.supposed == nil
	if normal {
		in.normalActive++
	}
	in.next++
	id := in.next
	answer := make(chan message, 1)
	in.waiting[id] = answer
	in.mu.Unlock()
	release := sync.OnceFunc(func() {
		in.mu.Lock()
		delete(in.waiting, id)
		if normal {
			in.normalActive--
			if in.normalActive == 0 && in.drained != nil {
				close(in.drained)
				in.drained = nil
			}
		}
		in.mu.Unlock()
	})
	if err := in.send(outMessage{ID: id, Method: method, Params: params}); err != nil {
		release()
		if in.gone(ctx) {
			err = in.died()
		}
		return 0, nil, nil, err
	}
	return id, answer, release, nil
}

func (in *instance) cancel(id int64) {
	_ = in.notify("$/cancelRequest", struct {
		ID int64 `json:"id"`
	}{ID: id})
}

// answerOf is a request's result, or the error the server answered with.
func (in *instance) answerOf(m message) (jsontext.Value, error) {
	if m.Error != nil {
		return nil, &api.Error{Code: api.CodeBadRequest, Message: fmt.Sprintf("%s: %s", in.server.name, m.Error.Message)}
	}
	return m.Result, nil
}

func (in *instance) notify(method string, params any) error {
	if err := in.send(outMessage{Method: method, Params: params}); err != nil {
		return err
	}
	if strings.HasPrefix(method, "textDocument/did") || method == "workspace/didChangeWatchedFiles" {
		in.mu.Lock()
		close(in.told)
		in.told = make(chan struct{})
		in.mu.Unlock()
	}
	return nil
}

// attend shows the server every change to the files editors have open under its
// root, as they make them, until it is gone. What it finds in one file can come
// from a change to another that nobody asks it about.
func (in *instance) attend() {
	select {
	case <-in.calm:
	case <-in.dead:
		return
	}
	for {
		_, opened := in.files.Documents(in.root)
		wait := []<-chan struct{}{in.dead, opened}
		in.syncing.Lock()
		err := in.tidy()
		for _, path := range in.files.Open(in.root) {
			if err != nil || in.l.language(in.server, filepath.Join(in.root, path)) == "" {
				continue
			}
			var changed <-chan struct{}
			if changed, err = in.show(path); err == nil || errors.Is(err, errSpared) {
				wait, err = append(wait, changed), nil
			}
		}
		in.syncing.Unlock()
		cases := make([]reflect.SelectCase, len(wait))
		for i, each := range wait {
			cases[i] = reflect.SelectCase{Dir: reflect.SelectRecv, Chan: reflect.ValueOf(each)}
		}
		if which, _, _ := reflect.Select(cases); which == 0 {
			return
		}
		time.Sleep(passEvery)
	}
}

// settle has the server shown every open file from now on, once servers for its
// root have not died for a while.
func (in *instance) settle() {
	if wait := in.line.troubled(); wait > 0 {
		time.AfterFunc(wait, in.settle)
		return
	}
	in.mu.Lock()
	defer in.mu.Unlock()
	select {
	case <-in.calm:
	default:
		close(in.calm)
	}
}

// quiet waits until the server has been told of nothing for quietFor. It
// answers no when own is closed before that.
func (in *instance) quiet(ctx context.Context, own <-chan struct{}) bool {
	for {
		in.mu.Lock()
		told := in.told
		in.mu.Unlock()
		select {
		case <-told:
		case <-own:
			return false
		case <-time.After(quietFor):
			return true
		case <-in.dead:
			return true
		case <-ctx.Done():
			return true
		}
	}
}

func (in *instance) send(m outMessage) error {
	m.JSONRPC = "2.0"
	body, err := json.Marshal(m)
	if err != nil {
		return err
	}
	in.writing.Lock()
	defer in.writing.Unlock()
	if in.stdin == nil {
		// Its launch failed before it had one.
		return os.ErrClosed
	}
	_, err = fmt.Fprintf(in.stdin, "Content-Length: %d\r\n\r\n%s", len(body), body)
	return err
}

func (in *instance) fail(reason string) {
	in.mu.Lock()
	defer in.mu.Unlock()
	if in.state != StateFailed {
		in.state, in.message = StateFailed, reason
	}
}

// complained is when the server reported an error and was stopped for it, or
// the zero time.
func (in *instance) complained() time.Time {
	in.mu.Lock()
	defer in.mu.Unlock()
	return in.reported
}

// broken says the server failed, as a helper does that reports an error, such
// as a config it can't read, and goes on as if it had none.
func (in *instance) broken() bool {
	state, _ := in.status()
	return state == StateFailed
}

// capability is what the server named for a capability when it started, by
// its path, such as executeCommandProvider.commands.
func (in *instance) capability(path string) jsontext.Value {
	found := in.offered
	for name := range strings.SplitSeq(path, ".") {
		var inside map[string]jsontext.Value
		if json.Unmarshal(found, &inside) != nil {
			return nil
		}
		found = inside[name]
	}
	return found
}

// offers says whether the server answers an LSP request: it named the
// request's capability when it started, as anything but false or null, or has
// registered the request's method since.
func (in *instance) offers(method, capability string) bool {
	if named := bytes.TrimSpace(in.capability(capability)); len(named) > 0 && !bytes.Equal(named, []byte("false")) && !bytes.Equal(named, []byte("null")) {
		return true
	}
	in.mu.Lock()
	defer in.mu.Unlock()
	for _, registered := range in.dynamic {
		if registered == method {
			return true
		}
	}
	return false
}

func (in *instance) status() (State, string) {
	in.mu.Lock()
	defer in.mu.Unlock()
	return in.state, in.message
}

type tail struct {
	mu   sync.Mutex
	kept []byte
}

func (t *tail) Write(p []byte) (int, error) {
	t.mu.Lock()
	defer t.mu.Unlock()
	t.kept = append(t.kept, p...)
	if over := len(t.kept) - saidLimit; over > 0 {
		copy(t.kept, t.kept[over:])
		t.kept = t.kept[:saidLimit]
	}
	return len(p), nil
}

func (t *tail) String() string {
	t.mu.Lock()
	defer t.mu.Unlock()
	return strings.ToValidUTF8(string(t.kept), "\uFFFD")
}
