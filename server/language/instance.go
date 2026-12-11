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
	"strconv"
	"strings"
	"sync"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/workspace"
)

const (
	saidLimit      = 4 << 10
	methodNotFound = -32601
)

var capabilities = jsontext.Value(`{
	"workspace": {"configuration": true, "workspaceFolders": true},
	"textDocument": {
		"synchronization": {},
		"publishDiagnostics": {"relatedInformation": true},
		"diagnostic": {},
		"hover": {"contentFormat": ["markdown", "plaintext"]},
		"completion": {"completionItem": {"snippetSupport": false, "documentationFormat": ["markdown", "plaintext"]}},
		"definition": {},
		"typeDefinition": {},
		"references": {},
		"documentSymbol": {"hierarchicalDocumentSymbolSupport": true},
		"rename": {"prepareSupport": true},
		"codeAction": {"codeActionLiteralSupport": {"codeActionKind": {"valueSet": ["", "quickfix", "refactor", "refactor.extract", "refactor.inline", "refactor.rewrite", "source", "source.organizeImports", "source.fixAll"]}}},
		"formatting": {},
		"semanticTokens": {
			"requests": {"full": true},
			"tokenTypes": ["namespace", "type", "class", "enum", "interface", "struct", "typeParameter", "parameter", "variable", "property", "enumMember", "event", "function", "method", "macro", "keyword", "modifier", "comment", "string", "number", "regexp", "operator", "decorator", "label"],
			"tokenModifiers": ["declaration", "definition", "readonly", "static", "deprecated", "abstract", "async", "modification", "documentation", "defaultLibrary"],
			"formats": ["relative"]
		}
	}
}`)

type instance struct {
	server *server
	root   string
	cmd    *exec.Cmd

	ready, done chan struct{}
	// pulling and legend are written once by initialize before ready closes.
	pulling bool
	legend  legend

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
}

type (
	legend struct {
		Types     []string `json:"tokenTypes"`
		Modifiers []string `json:"tokenModifiers"`
	}
	shown struct {
		version string
		number  int
		unsaved bool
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

func launch(ctx context.Context, s *server, argv []string, root string) *instance {
	in := &instance{
		server:  s,
		root:    root,
		ready:   make(chan struct{}),
		done:    make(chan struct{}),
		shown:   map[string]shown{},
		state:   StateStarting,
		waiting: map[int64]chan message{},
		pushed:  map[string]*pushed{},
	}
	in.cmd = exec.CommandContext(ctx, argv[0], argv[1:]...) //nolint:gosec // G204: the command is one from the table, found on the owner's machine.
	in.cmd.Dir = root
	in.cmd.Stderr = &in.said

	stdin, err := in.cmd.StdinPipe()
	var stdout io.ReadCloser
	if err == nil {
		stdout, err = in.cmd.StdoutPipe()
	}
	if err == nil {
		in.stdin = stdin
		err = in.cmd.Start()
	}
	if err != nil {
		in.fail(err.Error())
		close(in.ready)
		close(in.done)
		return in
	}

	go in.read(stdout)
	go in.initialize(ctx)
	return in
}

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
		InitializationOptions: in.server.settings,
	})
	var answer struct {
		Capabilities struct {
			DiagnosticProvider     jsontext.Value `json:"diagnosticProvider"`
			SemanticTokensProvider struct {
				Legend legend `json:"legend"`
			} `json:"semanticTokensProvider"`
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
	if err != nil {
		in.fail(err.Error())
		_ = in.cmd.Process.Kill()
		return
	}

	in.pulling = len(answer.Capabilities.DiagnosticProvider) > 0 && !bytes.Equal(answer.Capabilities.DiagnosticProvider, []byte("null"))
	in.legend = answer.Capabilities.SemanticTokensProvider.Legend

	in.mu.Lock()
	if in.state == StateStarting {
		in.state = StateReady
	}
	in.mu.Unlock()
}

func (in *instance) shutdown(ctx context.Context) {
	if _, err := in.call(ctx, "shutdown", nil); err == nil {
		_ = in.notify("exit", nil)
	}
	in.closeStdin()
	select {
	case <-in.done:
	case <-ctx.Done():
	}
}

func (in *instance) closeStdin() {
	in.writing.Lock()
	defer in.writing.Unlock()
	if in.stdin != nil {
		_ = in.stdin.Close()
	}
}

func (in *instance) read(stdout io.Reader) {
	err := in.receive(bufio.NewReader(stdout))
	in.closeStdin()
	protocolErr := !errors.Is(err, io.EOF)
	if protocolErr {
		// Kill a live server whose stdout broke framing so cmd.Wait cannot deadlock.
		_ = in.cmd.Process.Kill()
	}
	exited := in.cmd.Wait()

	reason := fmt.Sprintf("%s exited: %v", in.server.name, exited)
	switch {
	case protocolErr:
		reason = fmt.Sprintf("%s: %v", in.server.name, err)
	case exited == nil:
		reason = fmt.Sprintf("%s stopped: %v", in.server.name, err)
	}
	if said := strings.TrimSpace(in.said.String()); said != "" {
		reason += "; it said: " + said
	}
	in.fail(reason)
	close(in.done)
}

func (in *instance) receive(r *bufio.Reader) error {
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
			go in.answer(m)
		case m.Method == "textDocument/publishDiagnostics":
			in.publish(m.Params)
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

func (in *instance) answer(request message) {
	reply := outMessage{ID: request.ID, Result: jsontext.Value("null")}
	switch request.Method {
	case "workspace/configuration":
		var p struct {
			Items []jsontext.Value `json:"items"`
		}
		_ = json.Unmarshal(request.Params, &p)
		reply.Result = make([]any, len(p.Items))
	case "workspace/workspaceFolders":
		reply.Result = []folder{{URI: fileURI(in.root), Name: filepath.Base(in.root)}}
	case "client/registerCapability", "client/unregisterCapability", "window/workDoneProgress/create":
	default:
		reply.Result, reply.Error = nil, &rpcError{Code: methodNotFound, Message: request.Method + " is not supported"}
	}
	_ = in.send(reply)
}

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
	if pushed.woken != nil {
		close(pushed.woken)
		pushed.woken = nil
	}
}

func (in *instance) published(uri string) ([]api.JSONObject, <-chan struct{}) {
	in.mu.Lock()
	defer in.mu.Unlock()
	p := in.pushedFor(uri)
	if p.woken == nil {
		p.woken = make(chan struct{})
	}
	return p.diagnostics, p.woken
}

func (in *instance) pushedFor(uri string) *pushed {
	p, ok := in.pushed[uri]
	if !ok {
		p = &pushed{}
		in.pushed[uri] = p
	}
	return p
}

func (in *instance) sync(files *workspace.Workspace, t target) (<-chan struct{}, error) {
	in.syncing.Lock()
	defer in.syncing.Unlock()

	asked, _ := filepath.Rel(in.root, t.file())
	changed, err := in.show(files, asked)
	if err != nil {
		return nil, err
	}

	synced := map[string]bool{asked: true}
	syncOther := func(path string) error {
		if synced[path] || in.server.language(path) == "" {
			return nil
		}
		synced[path] = true
		_, err := in.show(files, path)
		return err
	}
	for _, path := range files.Open(in.root) {
		if err := syncOther(path); err != nil {
			return nil, err
		}
	}
	for path, was := range in.shown {
		if was.unsaved {
			if err := syncOther(path); err != nil {
				return nil, err
			}
		}
	}
	return changed, nil
}

func (in *instance) show(files *workspace.Workspace, path string) (<-chan struct{}, error) {
	text, version, changed, err := files.Text(in.root, path)
	if err != nil {
		return nil, err
	}
	uri := fileURI(filepath.Join(in.root, path))
	was, opened := in.shown[path]
	now := shown{version: version, number: was.number + 1, unsaved: strings.HasPrefix(version, "document ")}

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
		}{TextDocument: doc{URI: uri, LanguageID: in.server.language(path), Version: now.number, Text: text}})
	case was.version != version:
		type doc struct {
			URI     string `json:"uri"`
			Version int    `json:"version"`
		}
		type change struct {
			Text string `json:"text"`
		}
		err = in.notify("textDocument/didChange", struct {
			TextDocument   doc      `json:"textDocument"`
			ContentChanges []change `json:"contentChanges"`
		}{TextDocument: doc{URI: uri, Version: now.number}, ContentChanges: []change{{Text: text}}})
	default:
		return changed, nil
	}
	if err == nil {
		in.shown[path] = now
	}
	return changed, err
}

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
