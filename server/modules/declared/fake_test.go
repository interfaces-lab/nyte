package declared_test

import (
	"bufio"
	"encoding/json/jsontext"
	"encoding/json/v2"
	"fmt"
	"io"
	"net/url"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
)

// The fake server speaks enough LSP to be asked what it finds in a file: a
// line that starts with bad is an error, and one that starts with warn a
// warning, in the text it is shown or, for a file it is not shown, on disk.
//
// With NYTE_TEST_LOADS it is like oxlint --lsp: it finds nothing until it has
// asked for its configuration and been answered, and then asks to be asked
// again. It appends a line to the file NYTE_TEST_STARTED names when it is
// initialized: the name NYTE_TEST_NAME gives it, the variables WRAPPED and
// FLAG as it has them, and the options it was started with.
func serveFake(in io.Reader, out io.Writer) {
	reader := bufio.NewReader(in)
	send := func(message any) {
		body, _ := json.Marshal(message)
		_, _ = fmt.Fprintf(out, "Content-Length: %d\r\n\r\n%s", len(body), body)
	}
	open := map[string]string{}
	loaded := os.Getenv("NYTE_TEST_LOADS") == ""
	for {
		length := 0
		for {
			header, err := reader.ReadString('\n')
			if err != nil {
				return
			}
			if header == "\r\n" {
				break
			}
			if value, ok := strings.CutPrefix(header, "Content-Length: "); ok {
				length, _ = strconv.Atoi(strings.TrimSpace(value))
			}
		}
		body := make([]byte, length)
		if _, err := io.ReadFull(reader, body); err != nil {
			return
		}
		var m struct {
			ID     jsontext.Value `json:"id"`
			Method string         `json:"method"`
			Params struct {
				InitializationOptions jsontext.Value `json:"initializationOptions"`
				TextDocument          struct {
					URI  string `json:"uri"`
					Text string `json:"text"`
				} `json:"textDocument"`
				ContentChanges []struct {
					Text string `json:"text"`
				} `json:"contentChanges"`
			} `json:"params"`
		}
		if json.Unmarshal(body, &m) != nil {
			return
		}
		reply := func(result any) {
			send(map[string]any{"jsonrpc": "2.0", "id": m.ID, "result": result})
		}
		switch m.Method {
		case "initialize":
			if log := os.Getenv("NYTE_TEST_STARTED"); log != "" {
				file, _ := os.OpenFile(log, os.O_APPEND|os.O_CREATE|os.O_WRONLY, 0o600)
				_, _ = fmt.Fprintf(file, "%s wrapped=%s flag=%s options=%s\n", os.Getenv("NYTE_TEST_NAME"), os.Getenv("WRAPPED"), os.Getenv("FLAG"), m.Params.InitializationOptions)
				_ = file.Close()
			}
			reply(map[string]any{"capabilities": map[string]any{"textDocumentSync": 1, "diagnosticProvider": map[string]any{}}})
		case "initialized":
			if !loaded {
				send(map[string]any{"jsonrpc": "2.0", "id": "configuration", "method": "workspace/configuration", "params": map[string]any{"items": []any{map[string]any{"section": "fake"}}}})
			}
		case "":
			if string(m.ID) == `"configuration"` {
				loaded = true
				send(map[string]any{"jsonrpc": "2.0", "id": "refresh", "method": "workspace/diagnostic/refresh"})
			}
		case "textDocument/didOpen":
			open[m.Params.TextDocument.URI] = m.Params.TextDocument.Text
		case "textDocument/didChange":
			open[m.Params.TextDocument.URI] = m.Params.ContentChanges[len(m.Params.ContentChanges)-1].Text
		case "textDocument/didClose":
			delete(open, m.Params.TextDocument.URI)
		case "textDocument/diagnostic":
			text, shown := open[m.Params.TextDocument.URI]
			if at, err := url.Parse(m.Params.TextDocument.URI); !shown && err == nil {
				disk, _ := os.ReadFile(at.Path)
				text = string(disk)
			}
			items := []any{}
			for i, line := range strings.Split(text, "\n") {
				for word, severity := range map[string]int{"bad ": 1, "warn ": 2} {
					if said, ok := strings.CutPrefix(line, word); ok && loaded {
						start := map[string]int{"line": i, "character": 0}
						items = append(items, map[string]any{"range": map[string]any{"start": start, "end": start}, "severity": severity, "code": strings.TrimSpace(word), "source": "fake", "message": said})
					}
				}
			}
			reply(map[string]any{"kind": "full", "items": items})
		case "exit":
			return
		default:
			if len(m.ID) > 0 {
				reply(nil)
			}
		}
	}
}

func TestMain(m *testing.M) {
	if os.Getenv("NYTE_TEST_DECLARED_SERVER") != "" {
		serveFake(os.Stdin, os.Stdout)
		return
	}
	os.Exit(m.Run())
}

// fakeServer installs the fake under a command's name in the node_modules
// of dir, where the language module looks for a server first.
func fakeServer(t *testing.T, dir, command string, env ...string) {
	t.Helper()
	self, err := os.Executable()
	if err != nil {
		t.Fatal(err)
	}
	script := fmt.Sprintf("#!/bin/sh\nNYTE_TEST_DECLARED_SERVER=1 NYTE_TEST_NAME=%s %s exec '%s'\n", command, strings.Join(env, " "), self)
	write(t, dir, map[string]string{"node_modules/.bin/" + command: script})
	if err := os.Chmod(filepath.Join(dir, "node_modules", ".bin", command), 0o755); err != nil {
		t.Fatal(err)
	}
}

// tree makes a folder with files in it, by their paths.
func tree(t *testing.T, files map[string]string) string {
	t.Helper()
	dir, err := filepath.EvalSymlinks(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	write(t, dir, files)
	return dir
}

func write(t *testing.T, dir string, files map[string]string) {
	t.Helper()
	for name, text := range files {
		file := filepath.Join(dir, name)
		if err := os.MkdirAll(filepath.Dir(file), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(file, []byte(text), 0o644); err != nil {
			t.Fatal(err)
		}
	}
}

// testdata is a file of this package's testdata.
func testdata(t *testing.T, name string) string {
	t.Helper()
	text, err := os.ReadFile(filepath.Join("testdata", name))
	if err != nil {
		t.Fatal(err)
	}
	return string(text)
}
