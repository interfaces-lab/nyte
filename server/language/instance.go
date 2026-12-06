package language

import (
	"bufio"
	"context"
	"encoding/json/jsontext"
	"encoding/json/v2"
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
	starting = "starting"
	ready    = "ready"
	failed   = "failed"

	// saidLimit is how much of what a server writes to stderr is kept for
	// the message when it fails. The end is where the reason is.
	saidLimit = 4 << 10

	// methodNotFound is the JSON-RPC code for a request nobody here answers.
	methodNotFound = -32601
)

// capabilities are what the server says it can do as a client of a
// language server: enough for the features an editor or an agent asks for,
// with nothing it would have to answer itself. Text is always sent whole,
// which a server that syncs by increments takes too.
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
		"formatting": {}
	}
}`)

// instance is one running language server: a process for one server and
// one project root.
type instance struct {
	server *server
	root   string
	cmd    *exec.Cmd

	// ready closes when the server has answered initialize or failed to;
	// done closes when its process has exited.
	ready, done chan struct{}

	// writing lets one message onto stdin at a time.
	writing sync.Mutex
	stdin   io.WriteCloser

	// syncing lets one file be shown at a time, from reading its text to
	// sending it, so an older text never follows a newer one. shown has the
	// workspace's version of each file the server was last sent, and the
	// LSP version it was sent as.
	syncing sync.Mutex
	shown   map[string]shown

	said tail

	mu      sync.Mutex
	state   string
	message string
	pulling bool
	next    int64
	waiting map[int64]chan message
	pushed  map[string]*pushed
}

type shown struct {
	version string
	number  int

	// unsaved says the text came from an open document, so it is looked at
	// again even when nobody asks about the file.
	unsaved bool
}

// pushed is what the server last published for one file. woken closes at
// the next publish.
type pushed struct {
	diagnostics []api.JSONObject
	woken       chan struct{}
}

// message is any JSON-RPC message, in either direction.
type message struct {
	JSONRPC string         `json:"jsonrpc"`
	ID      jsontext.Value `json:"id,omitzero"`
	Method  string         `json:"method,omitzero"`
	Params  jsontext.Value `json:"params,omitzero"`
	Result  jsontext.Value `json:"result,omitzero"`
	Error   *rpcError      `json:"error,omitzero"`
}

type rpcError struct {
	Code    int    `json:"code"`
	Message string `json:"message"`
}

type folder struct {
	URI  string `json:"uri"`
	Name string `json:"name"`
}

// launch starts a server for a root and introduces the server to it. The
// process lives until ctx ends, or until it exits on its own.
func launch(ctx context.Context, s *server, argv []string, root string) *instance {
	in := &instance{
		server:  s,
		root:    root,
		ready:   make(chan struct{}),
		done:    make(chan struct{}),
		shown:   map[string]shown{},
		state:   starting,
		waiting: map[int64]chan message{},
		pushed:  map[string]*pushed{},
	}

	in.cmd = exec.CommandContext(ctx, argv[0], argv[1:]...) //nolint:gosec // G204: the command is one from the table, found on the owner's machine.
	in.cmd.Dir = root
	in.cmd.Stderr = &in.said

	stdout, err := in.spawn()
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

func (in *instance) spawn() (io.Reader, error) {
	stdin, err := in.cmd.StdinPipe()
	if err != nil {
		return nil, err
	}

	stdout, err := in.cmd.StdoutPipe()
	if err != nil {
		return nil, err
	}

	in.stdin = stdin

	return stdout, in.cmd.Start()
}

func (in *instance) initialize(ctx context.Context) {
	defer close(in.ready)

	uri := fileURI(in.root)

	result, err := in.call(ctx, "initialize", map[string]any{
		"processId":        os.Getpid(),
		"clientInfo":       map[string]string{"name": "nyte"},
		"rootUri":          uri,
		"workspaceFolders": []folder{{URI: uri, Name: filepath.Base(in.root)}},
		"capabilities":     capabilities,
	})
	if err != nil {
		in.fail(err.Error())
		_ = in.cmd.Process.Kill()

		return
	}

	var answer struct {
		Capabilities struct {
			DiagnosticProvider jsontext.Value `json:"diagnosticProvider"`
		} `json:"capabilities"`
	}

	if err := json.Unmarshal(result, &answer); err != nil {
		in.fail(fmt.Sprintf("initialize answered %s", err))
		_ = in.cmd.Process.Kill()

		return
	}

	if err := in.notify("initialized", struct{}{}); err != nil {
		in.fail(err.Error())

		return
	}

	in.mu.Lock()
	defer in.mu.Unlock()

	if in.state == starting {
		in.state = ready
	}

	in.pulling = answer.Capabilities.DiagnosticProvider != nil && string(answer.Capabilities.DiagnosticProvider) != "null"
}

// shutdown asks the server to stop, and waits until it has or ctx ends.
func (in *instance) shutdown(ctx context.Context) {
	if _, err := in.call(ctx, "shutdown", nil); err == nil {
		_ = in.notify("exit", nil)
	}

	select {
	case <-in.done:
	case <-ctx.Done():
	}
}

// read takes every message the server sends until it exits, and then
// fails it.
func (in *instance) read(stdout io.Reader) {
	err := in.receive(bufio.NewReader(stdout))
	exited := in.cmd.Wait()

	reason := fmt.Sprintf("%s exited: %v", in.server.name, exited)
	if exited == nil {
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

		switch {
		case m.Method == "":
			in.answered(m)
		case m.ID != nil:
			// Answered aside, so a server that writes while it waits to be
			// read can't stop the reading.
			go in.answer(m)
		case m.Method == "textDocument/publishDiagnostics":
			in.publish(m.Params)
		}
	}
}

// frame reads one message's body, framed by its Content-Length header.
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

// answer replies to a request the server makes of the client, the smallest
// way the server takes.
func (in *instance) answer(request message) {
	reply := message{ID: request.ID, Result: jsontext.Value("null")}

	switch request.Method {
	case "workspace/configuration":
		var p struct {
			Items []jsontext.Value `json:"items"`
		}

		_ = json.Unmarshal(request.Params, &p)
		reply.Result, _ = json.Marshal(make([]any, len(p.Items)))
	case "workspace/workspaceFolders":
		reply.Result, _ = json.Marshal([]folder{{URI: fileURI(in.root), Name: filepath.Base(in.root)}})
	case "client/registerCapability", "client/unregisterCapability", "window/workDoneProgress/create":
	default:
		reply.Result, reply.Error = nil, &rpcError{Code: methodNotFound, Message: request.Method + " is not supported"}
	}

	// A server that can't be written to has exited, and read says so.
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

	was := in.pushedFor(p.URI)
	in.pushed[p.URI] = &pushed{diagnostics: p.Diagnostics, woken: make(chan struct{})}
	close(was.woken)
}

// published is what the server last published for a file, and a channel
// that closes when it publishes again.
func (in *instance) published(uri string) ([]api.JSONObject, <-chan struct{}) {
	in.mu.Lock()
	defer in.mu.Unlock()

	p := in.pushedFor(uri)

	return p.diagnostics, p.woken
}

// pushedFor finds what was published for a file. The caller holds in.mu.
func (in *instance) pushedFor(uri string) *pushed {
	p, ok := in.pushed[uri]
	if !ok {
		p = &pushed{woken: make(chan struct{})}
		in.pushed[uri] = p
	}

	return p
}

// pull asks a server that has diagnostics to give for them.
func (in *instance) pull(ctx context.Context, uri string) ([]api.JSONObject, error) {
	result, err := in.call(ctx, "textDocument/diagnostic", map[string]any{"textDocument": map[string]string{"uri": uri}})
	if err != nil {
		return nil, err
	}

	var report struct {
		Items []api.JSONObject `json:"items"`
	}

	err = json.Unmarshal(result, &report)

	return report.Items, err
}

// sync shows the server a file's text as its editors share it, and with it
// every other file of its project that has a document open or had one when
// it was last shown: a request about one file is answered from the others
// too, and their unsaved text is part of the answer. A file shown already
// as it is now is not sent again. The channel closes when the file's text
// may be another.
func (in *instance) sync(files *workspace.Workspace, t target) (<-chan struct{}, error) {
	in.syncing.Lock()
	defer in.syncing.Unlock()

	// The root is the file's folder or one above it.
	asked, _ := filepath.Rel(in.root, t.file())

	changed, err := in.show(files, asked)
	if err != nil {
		return nil, err
	}

	others := files.Open(in.root)

	for path, was := range in.shown {
		if was.unsaved {
			others = append(others, path)
		}
	}

	for _, path := range others {
		if path == asked || in.server.language(path) == "" {
			continue
		}

		if _, err := in.show(files, path); err != nil {
			return nil, err
		}
	}

	return changed, nil
}

// show sends the server one file's text unless it has that text. path is
// in the server's root. The caller holds syncing.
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
		err = in.notify("textDocument/didOpen", map[string]any{
			"textDocument": map[string]any{"uri": uri, "languageId": in.server.language(path), "version": now.number, "text": text},
		})
	case was.version != version:
		err = in.notify("textDocument/didChange", map[string]any{
			"textDocument":   map[string]any{"uri": uri, "version": now.number},
			"contentChanges": []map[string]string{{"text": text}},
		})
	default:
		return changed, nil
	}

	if err == nil {
		in.shown[path] = now
	}

	return changed, err
}

// call sends a request and waits for its answer. A canceled call cancels
// the request.
func (in *instance) call(ctx context.Context, method string, params any) (jsontext.Value, error) {
	in.mu.Lock()
	in.next++
	id := in.next
	answer := make(chan message, 1)
	in.waiting[id] = answer
	in.mu.Unlock()

	request := message{ID: jsontext.Value(strconv.FormatInt(id, 10)), Method: method}

	if params != nil {
		encoded, err := json.Marshal(params)
		if err != nil {
			in.mu.Lock()
			delete(in.waiting, id)
			in.mu.Unlock()

			return nil, err
		}

		request.Params = encoded
	}

	if err := in.send(request); err != nil {
		in.mu.Lock()
		delete(in.waiting, id)
		in.mu.Unlock()

		return nil, err
	}

	select {
	case m := <-answer:
		if m.Error != nil {
			return nil, &api.Error{Code: api.CodeBadRequest, Message: fmt.Sprintf("%s: %s", in.server.name, m.Error.Message)}
		}

		return m.Result, nil
	case <-in.done:
		_, message := in.status()

		return nil, fmt.Errorf("%s failed: %s", in.server.name, message)
	case <-ctx.Done():
		in.mu.Lock()
		delete(in.waiting, id)
		in.mu.Unlock()

		_ = in.notify("$/cancelRequest", map[string]int64{"id": id})

		return nil, ctx.Err()
	}
}

func (in *instance) notify(method string, params any) error {
	m := message{Method: method}

	if params != nil {
		encoded, err := json.Marshal(params)
		if err != nil {
			return err
		}

		m.Params = encoded
	}

	return in.send(m)
}

// send writes one message, framed.
func (in *instance) send(m message) error {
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

// fail marks the server failed, keeping the first reason it was given.
func (in *instance) fail(reason string) {
	in.mu.Lock()
	defer in.mu.Unlock()

	if in.state != failed {
		in.state, in.message = failed, reason
	}
}

func (in *instance) status() (state, message string) {
	in.mu.Lock()
	defer in.mu.Unlock()

	return in.state, in.message
}

// tail keeps the last bytes a server wrote to stderr.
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
