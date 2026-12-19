package language_test

import (
	"bufio"
	"encoding/json/jsontext"
	"encoding/json/v2"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"sync"
	"testing"
	"unicode/utf16"
)

// A scripted server is a language server a test drives through
// workspace/executeCommand, to make it ask the client what a real server
// asks. Its commands:
//
//   - started answers, once the client answered workspace/configuration,
//     with the initialize params it was sent, the settings it was answered
//     for the sections it asked for, and those pushed to it with
//     workspace/didChangeConfiguration.
//   - apply sends workspace/applyEdit with its argument as the edit, and
//     answers with what the client answered, before its own answer, and the
//     text it holds for each file once the client answered, by file name.
//   - progress sends its arguments as $/progress notifications, after
//     window/workDoneProgress/create for each token.
//   - watch registers its argument as the options of a
//     workspace/didChangeWatchedFiles registration.
//   - watched waits until the client sent a workspace/didChangeWatchedFiles
//     change like its argument, and answers with every change sent so far.
//   - text answers with the text and version the server holds for the URI
//     its argument names, null when it holds none.
//   - moving sets the edit it answers workspace/willRenameFiles with; moved
//     answers with the params of each workspace/didRenameFiles.
//   - refuse sets the message of the error it answers
//     workspace/willRenameFiles with instead.
//   - diagnose sets the message of the one diagnostic it answers
//     textDocument/diagnostic with for every file, which has none before,
//     and sends workspace/diagnostic/refresh.
type scripted struct {
	out     io.Writer
	writing sync.Mutex

	mu         sync.Mutex
	next       int
	waiting    map[string]chan jsontext.Value
	texts      map[string]heldText
	started    jsontext.Value
	asked      jsontext.Value
	pushed     jsontext.Value
	changes    []fileEvent
	arrived    chan struct{}
	moving     jsontext.Value
	refusal    string
	moved      []jsontext.Value
	sections   []string
	willRename jsontext.Value
	diagnosis  string
	// configured is closed once the client answered workspace/configuration.
	configured chan struct{}
}

type (
	heldText struct {
		Text    string `json:"text"`
		Version int    `json:"version"`
	}
	fileEvent struct {
		URI  string `json:"uri"`
		Type int    `json:"type"`
	}
	rpc struct {
		ID     jsontext.Value `json:"id,omitzero"`
		Method string         `json:"method,omitzero"`
		Params jsontext.Value `json:"params,omitzero"`
		Result jsontext.Value `json:"result,omitzero"`
	}
)

// scriptedServer writes a scripted server to path in dir as an executable,
// asking for sections at initialized and saying it wants to be asked about
// moves of files that match willRename.
func scriptedServer(t *testing.T, dir, path string, sections []string, willRename string) {
	t.Helper()
	self, err := os.Executable()
	if err != nil {
		t.Fatal(err)
	}
	file := filepath.Join(dir, path)
	if err := os.MkdirAll(filepath.Dir(file), 0o755); err != nil {
		t.Fatal(err)
	}
	script := fmt.Sprintf("#!/bin/sh\nNYTE_TEST_LANGUAGE_SERVER=scripted NYTE_TEST_SECTIONS='%s' NYTE_TEST_WILL_RENAME='%s' exec '%s'\n", strings.Join(sections, ","), willRename, self)
	if err := os.WriteFile(file, []byte(script), 0o755); err != nil {
		t.Fatal(err)
	}
}

func serveScripted(in io.Reader, out io.Writer) {
	s := &scripted{out: out, waiting: map[string]chan jsontext.Value{}, texts: map[string]heldText{}, arrived: make(chan struct{}), configured: make(chan struct{})}
	if sections := os.Getenv("NYTE_TEST_SECTIONS"); sections != "" {
		s.sections = strings.Split(sections, ",")
	}
	if glob := os.Getenv("NYTE_TEST_WILL_RENAME"); glob != "" {
		s.willRename, _ = json.Marshal(map[string]any{"filters": []any{map[string]any{"scheme": "file", "pattern": map[string]any{"glob": glob}}}})
	}
	reader := bufio.NewReader(in)
	for {
		body, err := readFrame(reader)
		if err != nil {
			return
		}
		var m rpc
		if json.Unmarshal(body, &m) != nil {
			return
		}
		switch {
		case m.Method == "":
			s.mu.Lock()
			answer := s.waiting[string(m.ID)]
			delete(s.waiting, string(m.ID))
			s.mu.Unlock()
			if answer != nil {
				answer <- m.Result
			}
		case m.Method == "exit":
			return
		case len(m.ID) == 0:
			s.notified(m)
		default:
			go s.request(m)
		}
	}
}

func readFrame(r *bufio.Reader) ([]byte, error) {
	length := 0
	for {
		header, err := r.ReadString('\n')
		if err != nil {
			return nil, err
		}
		if header == "\r\n" {
			break
		}
		if value, ok := strings.CutPrefix(header, "Content-Length: "); ok {
			length, _ = strconv.Atoi(strings.TrimSpace(value))
		}
	}
	body := make([]byte, length)
	_, err := io.ReadFull(r, body)
	return body, err
}

func (s *scripted) write(m map[string]any) {
	m["jsonrpc"] = "2.0"
	body, _ := json.Marshal(m)
	s.writing.Lock()
	defer s.writing.Unlock()
	_, _ = fmt.Fprintf(s.out, "Content-Length: %d\r\n\r\n%s", len(body), body)
}

// ask sends the client a request and waits for its answer.
func (s *scripted) ask(method string, params any) jsontext.Value {
	s.mu.Lock()
	s.next++
	id := fmt.Sprintf(`"scripted-%d"`, s.next)
	answer := make(chan jsontext.Value, 1)
	s.waiting[id] = answer
	s.mu.Unlock()
	s.write(map[string]any{"id": jsontext.Value(id), "method": method, "params": params})
	return <-answer
}

func (s *scripted) notified(m rpc) {
	var p struct {
		TextDocument struct {
			URI     string `json:"uri"`
			Text    string `json:"text"`
			Version int    `json:"version"`
		} `json:"textDocument"`
		ContentChanges []struct {
			Range *struct {
				Start position `json:"start"`
				End   position `json:"end"`
			} `json:"range"`
			Text string `json:"text"`
		} `json:"contentChanges"`
		Settings jsontext.Value `json:"settings"`
		Changes  []fileEvent    `json:"changes"`
	}
	_ = json.Unmarshal(m.Params, &p)
	uri := p.TextDocument.URI
	s.mu.Lock()
	defer s.mu.Unlock()
	switch m.Method {
	case "initialized":
		go func() {
			items := make([]any, len(s.sections))
			for i, section := range s.sections {
				items[i] = map[string]string{"section": section}
			}
			asked := s.ask("workspace/configuration", map[string]any{"items": items})
			s.mu.Lock()
			s.asked = asked
			s.mu.Unlock()
			close(s.configured)
		}()
	case "workspace/didChangeConfiguration":
		s.pushed = p.Settings
	case "textDocument/didOpen":
		s.texts[uri] = heldText{Text: p.TextDocument.Text, Version: p.TextDocument.Version}
	case "textDocument/didChange":
		held := s.texts[uri]
		for _, change := range p.ContentChanges {
			if change.Range == nil {
				held.Text = change.Text
				continue
			}
			held.Text = held.Text[:utf16Offset(held.Text, change.Range.Start)] + change.Text + held.Text[utf16Offset(held.Text, change.Range.End):]
		}
		held.Version = p.TextDocument.Version
		s.texts[uri] = held
	case "textDocument/didClose":
		delete(s.texts, uri)
	case "workspace/didChangeWatchedFiles":
		s.changes = append(s.changes, p.Changes...)
		close(s.arrived)
		s.arrived = make(chan struct{})
	case "workspace/didRenameFiles":
		s.moved = append(s.moved, m.Params)
	}
}

func (s *scripted) request(m rpc) {
	var result any
	switch m.Method {
	case "initialize":
		s.mu.Lock()
		s.started = m.Params
		s.mu.Unlock()
		capabilities := map[string]any{"textDocumentSync": map[string]any{"openClose": true, "change": 2}, "executeCommandProvider": map[string]any{}, "diagnosticProvider": map[string]any{}}
		if s.willRename != nil {
			capabilities["workspace"] = map[string]any{"fileOperations": map[string]any{"willRename": s.willRename, "didRename": s.willRename}}
		}
		result = map[string]any{"capabilities": capabilities}
	case "workspace/willRenameFiles":
		s.mu.Lock()
		result = s.moving
		refusal := s.refusal
		s.mu.Unlock()
		if refusal != "" {
			s.write(map[string]any{"id": m.ID, "error": map[string]any{"code": -32603, "message": refusal}})
			return
		}
	case "textDocument/diagnostic":
		s.mu.Lock()
		items := []any{}
		if s.diagnosis != "" {
			items = append(items, map[string]any{"range": span(0, 0, 0, 0), "message": s.diagnosis})
		}
		s.mu.Unlock()
		result = map[string]any{"kind": "full", "items": items}
	case "workspace/executeCommand":
		var p struct {
			Command   string           `json:"command"`
			Arguments []jsontext.Value `json:"arguments"`
		}
		_ = json.Unmarshal(m.Params, &p)
		result = s.command(p.Command, p.Arguments)
	}
	s.write(map[string]any{"id": m.ID, "result": result})
}

func (s *scripted) command(name string, arguments []jsontext.Value) any {
	argument := jsontext.Value("null")
	if len(arguments) > 0 {
		argument = arguments[0]
	}
	switch name {
	case "started":
		<-s.configured
		s.mu.Lock()
		defer s.mu.Unlock()
		return map[string]any{"initialize": s.started, "asked": s.asked, "pushed": s.pushed}
	case "apply":
		answer := s.ask("workspace/applyEdit", map[string]any{"edit": argument})
		s.mu.Lock()
		defer s.mu.Unlock()
		held := map[string]heldText{}
		for uri, text := range s.texts {
			held[filepath.Base(uri)] = text
		}
		return map[string]any{"answer": answer, "held": held}
	case "progress":
		for _, raw := range arguments {
			var p struct {
				Token jsontext.Value `json:"token"`
				Value struct {
					Kind string `json:"kind"`
				} `json:"value"`
			}
			_ = json.Unmarshal(raw, &p)
			if p.Value.Kind == "begin" {
				s.ask("window/workDoneProgress/create", map[string]any{"token": p.Token})
			}
			s.write(map[string]any{"method": "$/progress", "params": raw})
		}
		return nil
	case "watch":
		return s.ask("client/registerCapability", map[string]any{"registrations": []any{map[string]any{"id": "watching", "method": "workspace/didChangeWatchedFiles", "registerOptions": argument}}})
	case "watched":
		var want fileEvent
		_ = json.Unmarshal(argument, &want)
		for {
			s.mu.Lock()
			changes, arrived := slices.Clone(s.changes), s.arrived
			s.mu.Unlock()
			if slices.Contains(changes, want) {
				return changes
			}
			<-arrived
		}
	case "text":
		var uri string
		_ = json.Unmarshal(argument, &uri)
		s.mu.Lock()
		defer s.mu.Unlock()
		if held, ok := s.texts[uri]; ok {
			return held
		}
		return nil
	case "moving":
		s.mu.Lock()
		defer s.mu.Unlock()
		s.moving = argument
		return nil
	case "refuse":
		s.mu.Lock()
		defer s.mu.Unlock()
		_ = json.Unmarshal(argument, &s.refusal)
		return nil
	case "moved":
		s.mu.Lock()
		defer s.mu.Unlock()
		return s.moved
	case "diagnose":
		s.mu.Lock()
		_ = json.Unmarshal(argument, &s.diagnosis)
		s.mu.Unlock()
		return s.ask("workspace/diagnostic/refresh", nil)
	}
	return nil
}

// utf16Offset is where a position, whose character counts UTF-16 units,
// falls in text.
func utf16Offset(text string, at position) int {
	lines := strings.SplitAfter(text, "\n")
	start := len(strings.Join(lines[:min(at.Line, len(lines))], ""))
	return start + len(string(utf16.Decode(utf16.Encode([]rune(text[start:]))[:at.Character])))
}
