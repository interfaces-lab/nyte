package language

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json/jsontext"
	"encoding/json/v2"
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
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
	saidLimit      = 4 << 10
	methodNotFound = -32601
	// incrementalSync is the TextDocumentSyncKind of a server that takes a
	// change to a document as the edits that made it.
	incrementalSync = 2
)

// capabilities are what the client side of each server says it handles. What
// goes to the editor, such as completions and code actions, passes through
// untouched. What the server asks the client for is handled in answer.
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
		"diagnostics": {"refreshSupport": true}
	},
	"textDocument": {
		"synchronization": {},
		"publishDiagnostics": {"relatedInformation": true, "tagSupport": {"valueSet": [1, 2]}, "codeDescriptionSupport": true},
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

// instance is one running language server for one project root.
type instance struct {
	server *server
	// root is the project's root, and folder the folder it was found in,
	// which holds it: the folder the owner opened.
	root, folder string
	files        *workspace.Workspace
	cmd          *exec.Cmd
	tree         tree.Tree
	trees        *tree.Ledger

	ready, done chan struct{}
	// pulling, incremental, legend and renames are written once by
	// initialize before ready closes. incremental says the server takes a
	// change as edits, and renames which file moves it is told of.
	pulling, incremental bool
	legend               legend
	renames              renames

	writing sync.Mutex
	stdin   io.WriteCloser

	syncing sync.Mutex
	shown   map[string]shown

	said tail

	mu      sync.Mutex
	state   State
	message string
	next    int64
	waiting map[int64]chan message
	pushed  map[string]*pushed
	broke   error
	// holds counts the users of each file, relative to root, and idle
	// shuts the instance down once there are none.
	holds map[string]int
	idle  *time.Timer
	// refreshed is closed when the server asks for its diagnostics again.
	refreshed chan struct{}
	// working is the work the server reports on, latest last, and worked
	// the work it ended last.
	working []work
	worked  *Progress
	// watchers are the files the server asked to be told of, by the ID it
	// registered them with. unwatch stops watching folder. unwatched says
	// the server has exited, and nothing more is watched for it.
	watchers  map[string][]watcher
	unwatch   func()
	unwatched bool
}

type (
	legend struct {
		Types     []string `json:"tokenTypes"`
		Modifiers []string `json:"tokenModifiers"`
	}
	shown struct {
		version string
		number  int
	}
	pushed struct {
		diagnostics []api.JSONObject
		woken       chan struct{}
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

// launch starts argv as the server s for root, found in folder, in a session
// of its own whose processes carry a tag recorded in trees until they have
// all ended.
func launch(ctx context.Context, s *server, argv []string, root, folder string, files *workspace.Workspace, trees *tree.Ledger) *instance {
	in := &instance{
		server:    s,
		root:      root,
		folder:    folder,
		files:     files,
		tree:      tree.Tree{Tag: uuid.NewV7().String()},
		trees:     trees,
		ready:     make(chan struct{}),
		done:      make(chan struct{}),
		shown:     map[string]shown{},
		state:     StateStarting,
		waiting:   map[int64]chan message{},
		pushed:    map[string]*pushed{},
		holds:     map[string]int{},
		refreshed: make(chan struct{}),
		watchers:  map[string][]watcher{},
	}
	in.cmd = exec.CommandContext(ctx, argv[0], argv[1:]...) //nolint:gosec // G204: the command is one from the table, found on the owner's machine.
	in.cmd.Dir = root
	in.cmd.Env = append(os.Environ(), in.tree.Env())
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
		close(in.done)
		return in
	}
	in.tree.Session = in.cmd.Process.Pid

	go in.read(ctx, stdout)
	go in.wait()
	go in.initialize(ctx)
	return in
}

// initialize runs the LSP handshake and keeps what the server says it can
// do. It closes in.ready when done, with in ready or failed.
func (in *instance) initialize(ctx context.Context) {
	defer close(in.ready)

	uri := fileURI(in.root)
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
		Capabilities:          capabilities,
		InitializationOptions: in.server.options,
	})
	var answer struct {
		Capabilities struct {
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
		} `json:"capabilities"`
	}
	if err == nil {
		if err = json.Unmarshal(result, &answer); err != nil {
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
		in.fail(err.Error())
		_ = in.cmd.Process.Kill()
		return
	}

	in.pulling = len(answer.Capabilities.DiagnosticProvider) > 0 && !bytes.Equal(answer.Capabilities.DiagnosticProvider, []byte("null"))
	in.legend = answer.Capabilities.SemanticTokensProvider.Legend
	moves := answer.Capabilities.Workspace.FileOperations
	in.renames = renames{will: compileFilters(moves.WillRename.Filters), did: compileFilters(moves.DidRename.Filters)}
	// textDocumentSync is a TextDocumentSyncKind, or options whose change is one.
	var sync struct {
		Change int `json:"change"`
	}
	if json.Unmarshal(answer.Capabilities.TextDocumentSync, &sync.Change) != nil {
		_ = json.Unmarshal(answer.Capabilities.TextDocumentSync, &sync)
	}
	in.incremental = sync.Change == incrementalSync

	in.mu.Lock()
	if in.state == StateStarting {
		in.state = StateReady
	}
	in.mu.Unlock()
}

// shutdown asks the server to exit, and kills it when it hasn't by the time
// ctx ends.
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

// read takes the server's messages until its stdout ends. A server whose
// stdout breaks framing is killed.
func (in *instance) read(ctx context.Context, stdout io.Reader) {
	err := in.receive(ctx, bufio.NewReader(stdout))
	in.closeStdin()
	if !errors.Is(err, io.EOF) && !errors.Is(err, os.ErrClosed) {
		in.mu.Lock()
		in.broke = err
		in.mu.Unlock()
		_ = in.cmd.Process.Kill()
	}
}

// wait waits for the server to exit, then ends what it left running, such as
// a tsserver it started. Wait closes stdout once the server has exited, so a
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
	in.mu.Lock()
	in.unwatched = true
	unwatch := in.unwatch
	in.mu.Unlock()
	if unwatch != nil {
		unwatch()
	}
	if in.tree.End(stopWithin) == nil {
		in.trees.Remove(in.tree.Tag)
	}
	close(in.done)
}

// receive reads messages from r and routes each one: an answer to its
// waiting call, a request to answer, or a notification of diagnostics or
// progress. It returns when reading fails.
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
		case m.ID != nil:
			go in.answer(ctx, m)
		case m.Method == "textDocument/publishDiagnostics":
			in.publish(m.Params)
		case m.Method == "$/progress":
			in.progressed(m.Params)
		}
	}
}

// frame reads one message's headers from r and returns its body.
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

// answered hands the answer m to the call that waits for it, if any.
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

// answer answers a request the server sent. It runs on a goroutine of its
// own, so a request the server sends while it works on one of the client's,
// such as workspace/applyEdit during workspace/executeCommand, is answered
// while the client's still waits.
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
		in.mu.Unlock()
	case "window/workDoneProgress/create", "window/showMessageRequest",
		"workspace/inlayHint/refresh", "workspace/semanticTokens/refresh", "workspace/codeLens/refresh",
		// typescript-language-server asks to start renaming what a refactor
		// named, such as an extracted constant, once it has applied it.
		// Only the editor could, and it isn't asked; the refactor stands.
		"_typescript.rename":
	default:
		reply.Result, reply.Error = nil, &rpcError{Code: methodNotFound, Message: request.Method + " is not supported"}
	}
	_ = in.send(reply)
}

// publish keeps the diagnostics a textDocument/publishDiagnostics carries
// and wakes whoever waits on them.
func (in *instance) publish(params jsontext.Value) {
	var p struct {
		URI         string           `json:"uri"`
		Diagnostics []api.JSONObject `json:"diagnostics"`
	}
	if err := json.Unmarshal(params, &p); err != nil {
		return
	}
	in.mu.Lock()
	defer in.mu.Unlock()
	pushed := in.pushedFor(p.URI)
	pushed.diagnostics = p.Diagnostics
	switch {
	case pushed.woken != nil:
		close(pushed.woken)
		pushed.woken = nil
	case len(p.Diagnostics) == 0:
		delete(in.pushed, p.URI)
	}
}

// published returns the diagnostics the server last pushed for uri, and a
// channel that closes when it pushes again.
func (in *instance) published(uri string) ([]api.JSONObject, <-chan struct{}) {
	in.mu.Lock()
	defer in.mu.Unlock()
	p := in.pushedFor(uri)
	if p.woken == nil {
		p.woken = make(chan struct{})
	}
	return p.diagnostics, p.woken
}

// pushedFor returns the entry for uri, making it when there is none. The
// caller holds in.mu.
func (in *instance) pushedFor(uri string) *pushed {
	p, ok := in.pushed[uri]
	if !ok {
		p = &pushed{}
		in.pushed[uri] = p
	}
	return p
}

// sync shows the server the file t names and every document open under its
// root as their editors share them, and closes the files it was shown before
// that are no longer open in an editor or held by a user of the instance.
func (in *instance) sync(t target) (<-chan struct{}, error) {
	in.syncing.Lock()
	defer in.syncing.Unlock()

	rel, _ := filepath.Rel(in.root, t.file())
	changed, err := in.show(rel)
	if err != nil {
		return nil, err
	}

	open := in.files.Open(in.root)
	for _, path := range open {
		if path == rel || in.server.language(path) == "" {
			continue
		}
		if _, err := in.show(path); err != nil {
			return nil, err
		}
	}

	in.mu.Lock()
	var closing []string
	for path := range in.shown {
		if path != rel && in.holds[path] == 0 && !slices.Contains(open, path) {
			closing = append(closing, path)
		}
	}
	in.mu.Unlock()
	for _, path := range closing {
		if err := in.hide(path); err != nil {
			return nil, err
		}
	}
	return changed, nil
}

// hide closes path, which the server was shown. The caller holds in.syncing.
func (in *instance) hide(path string) error {
	uri := fileURI(filepath.Join(in.root, path))
	var params textDocParams
	params.TextDocument.URI = uri
	if err := in.notify("textDocument/didClose", params); err != nil {
		return err
	}
	delete(in.shown, path)
	in.mu.Lock()
	delete(in.pushed, uri)
	in.mu.Unlock()
	return nil
}

// show shows the server path's text as its editors share it: whole when the
// server hasn't seen it, and as the edits since the version it saw when the
// server takes edits and they are kept.
func (in *instance) show(path string) (<-chan struct{}, error) {
	was, opened := in.shown[path]
	shared, err := in.files.Text(in.root, path, was.version)
	if err != nil {
		return nil, err
	}
	uri := fileURI(filepath.Join(in.root, path))
	now := shown{version: shared.Version, number: was.number + 1}

	switch {
	case !opened:
		type doc struct {
			URI        string `json:"uri"`
			LanguageID string `json:"languageId"`
			Version    int    `json:"version"`
			Text       string `json:"text"`
		}
		err = in.notify("textDocument/didOpen", struct {
			TextDocument doc `json:"textDocument"`
		}{TextDocument: doc{URI: uri, LanguageID: in.server.language(path), Version: now.number, Text: shared.Text}})
	case was.version != shared.Version:
		type doc struct {
			URI     string `json:"uri"`
			Version int    `json:"version"`
		}
		changes := []workspace.Edit{{Text: shared.Text}}
		if in.incremental && shared.Edits != nil {
			changes = shared.Edits
		}
		err = in.notify("textDocument/didChange", struct {
			TextDocument   doc              `json:"textDocument"`
			ContentChanges []workspace.Edit `json:"contentChanges"`
		}{TextDocument: doc{URI: uri, Version: now.number}, ContentChanges: changes})
	default:
		return shared.Changed, nil
	}
	if err == nil {
		in.shown[path] = now
	}
	return shared.Changed, err
}

// call sends a request and waits for its result. An error the server answers
// with is a bad_request *api.Error. When ctx ends first, the server is told
// to cancel the request.
func (in *instance) call(ctx context.Context, method string, params any) (jsontext.Value, error) {
	in.mu.Lock()
	in.next++
	id := in.next
	answer := make(chan message, 1)
	in.waiting[id] = answer
	in.mu.Unlock()

	defer func() {
		in.mu.Lock()
		delete(in.waiting, id)
		in.mu.Unlock()
	}()

	if err := in.send(outMessage{ID: id, Method: method, Params: params}); err != nil {
		return nil, err
	}

	select {
	case m := <-answer:
		if m.Error != nil {
			return nil, &api.Error{Code: api.CodeBadRequest, Message: fmt.Sprintf("%s: %s", in.server.name, m.Error.Message)}
		}
		return m.Result, nil
	case <-in.done:
		_, msg := in.status()
		return nil, fmt.Errorf("%s failed: %s", in.server.name, msg)
	case <-ctx.Done():
		_ = in.notify("$/cancelRequest", struct {
			ID int64 `json:"id"`
		}{ID: id})
		return nil, ctx.Err()
	}
}

func (in *instance) notify(method string, params any) error {
	return in.send(outMessage{Method: method, Params: params})
}

// send writes m to the server's stdin, framed with its length.
func (in *instance) send(m outMessage) error {
	m.JSONRPC = "2.0"
	body, err := json.Marshal(m)
	if err != nil {
		return err
	}
	in.writing.Lock()
	defer in.writing.Unlock()
	_, err = fmt.Fprintf(in.stdin, "Content-Length: %d\r\n\r\n%s", len(body), body)
	return err
}

// fail marks in failed for reason, unless it failed already.
func (in *instance) fail(reason string) {
	in.mu.Lock()
	defer in.mu.Unlock()
	if in.state != StateFailed {
		in.state, in.message = StateFailed, reason
	}
}

func (in *instance) status() (State, string) {
	in.mu.Lock()
	defer in.mu.Unlock()
	return in.state, in.message
}

// tail is an [io.Writer] that keeps the last 4 KiB written to it. It is safe
// for concurrent use.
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
	return string(t.kept)
}
