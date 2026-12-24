package cli_test

import (
	"bufio"
	"encoding/json/jsontext"
	"encoding/json/v2"
	"fmt"
	"io"
	"maps"
	"net/url"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"testing"
)

const servingLanguage = "NYTE_TEST_LANGUAGE"

// The fake language server speaks LSP for a language made for these tests. A
// line of a file is one of:
//
//	import <path>   the file sees what the file at path, relative to its own, declares
//	def <name>      declares a function, or after a class and two spaces, a method of it
//	class <name>    declares a class
//	use <name>      uses what the file or a file it imports declares; a method is written Class.name
//
// and anything else is prose. It answers for the folders of the files it has
// open. NYTE_TEST_LACKS names capabilities it leaves out.
type fakeLanguage struct {
	open map[string]string
}

type (
	fakePoint struct {
		Line      int `json:"line"`
		Character int `json:"character"`
	}
	fakeSpan struct {
		Start fakePoint `json:"start"`
		End   fakePoint `json:"end"`
	}
	fakeSpot struct {
		URI   string   `json:"uri"`
		Range fakeSpan `json:"range"`
	}
	fakeSymbol struct {
		Name           string       `json:"name"`
		Kind           int          `json:"kind"`
		Range          fakeSpan     `json:"range"`
		SelectionRange fakeSpan     `json:"selectionRange"`
		Children       []fakeSymbol `json:"children,omitzero"`
	}
	// fakeWord is a name a line writes: what the line does with it, the class
	// it is a member of, and where it starts.
	fakeWord struct {
		verb, class, name string
		line, column      int
	}
)

// languageServer installs the fake as a folder's TypeScript server.
func languageServer(t *testing.T, dir string, env ...string) {
	t.Helper()

	self, err := os.Executable()
	if err != nil {
		t.Fatal(err)
	}
	file := filepath.Join(dir, "node_modules", ".bin", "typescript-language-server")
	if err := os.MkdirAll(filepath.Dir(file), 0o755); err != nil {
		t.Fatal(err)
	}
	script := fmt.Sprintf("#!/bin/sh\n%s=1 %s exec '%s'\n", servingLanguage, strings.Join(env, " "), self)
	if err := os.WriteFile(file, []byte(script), 0o755); err != nil {
		t.Fatal(err)
	}
}

func (f *fakeLanguage) serve(in io.Reader, out io.Writer) {
	reader := bufio.NewReader(in)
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
			ID     jsontext.Value `json:"id,omitzero"`
			Method string         `json:"method"`
			Params struct {
				TextDocument struct {
					URI  string `json:"uri"`
					Text string `json:"text"`
				} `json:"textDocument"`
				ContentChanges []struct {
					Text string `json:"text"`
				} `json:"contentChanges"`
				Position fakePoint `json:"position"`
			} `json:"params"`
		}
		if json.Unmarshal(body, &m) != nil {
			return
		}
		file := m.Params.TextDocument.URI
		if parsed, err := url.Parse(file); err == nil {
			file = parsed.Path
		}
		var result any
		switch m.Method {
		case "exit":
			return
		case "initialize":
			capabilities := map[string]any{"textDocumentSync": 1, "documentSymbolProvider": true, "definitionProvider": true, "referencesProvider": true}
			for lacked := range strings.SplitSeq(os.Getenv("NYTE_TEST_LACKS"), ",") {
				delete(capabilities, lacked)
			}
			result = map[string]any{"capabilities": capabilities}
		case "textDocument/didOpen":
			f.open[file] = m.Params.TextDocument.Text
		case "textDocument/didChange":
			for _, change := range m.Params.ContentChanges {
				f.open[file] = change.Text
			}
		case "textDocument/didClose":
			delete(f.open, file)
		case "textDocument/documentSymbol":
			result = f.outline(file)
		case "textDocument/definition":
			found := []fakeSpot{}
			if to, declared, ok := f.at(file, m.Params.Position); ok {
				found = append(found, fakeSpotAt(to, declared))
			}
			result = found
		case "textDocument/references":
			result = f.references(file, m.Params.Position)
		}
		if len(m.ID) == 0 {
			continue
		}
		answer, _ := json.Marshal(map[string]any{"jsonrpc": "2.0", "id": m.ID, "result": result})
		_, _ = fmt.Fprintf(out, "Content-Length: %d\r\n\r\n%s", len(answer), answer)
	}
}

func (f *fakeLanguage) words(file string) []fakeWord {
	text, ok := f.open[file]
	if !ok {
		data, _ := os.ReadFile(file)
		text = string(data)
	}
	var (
		found []fakeWord
		class string
	)
	for n, line := range strings.Split(text, "\n") {
		verb, name, ok := strings.Cut(strings.TrimPrefix(line, "  "), " ")
		if !ok || !slices.Contains([]string{"import", "def", "class", "use"}, verb) {
			class = ""
			continue
		}
		w := fakeWord{verb: verb, name: name, line: n, column: len(line) - len(name)}
		switch {
		case verb == "class":
			class = name
		case verb == "def" && strings.HasPrefix(line, "  "):
			w.class = class
		case verb == "use" && strings.Contains(name, "."):
			w.class, w.name, _ = strings.Cut(name, ".")
			w.column += len(w.class) + 1
			class = ""
		default:
			class = ""
		}
		found = append(found, w)
	}
	return found
}

// resolve finds the declaration a word names: itself, one in its file, or one
// in a file its file imports.
func (f *fakeLanguage) resolve(file string, w fakeWord) (string, fakeWord, bool) {
	if w.verb == "def" || w.verb == "class" {
		return file, w, true
	}
	files := []string{file}
	for _, each := range f.words(file) {
		if each.verb == "import" {
			files = append(files, filepath.Join(filepath.Dir(file), each.name))
		}
	}
	for _, in := range files {
		for _, other := range f.words(in) {
			if w.verb == "use" && (other.verb == "def" || other.verb == "class") && other.name == w.name && other.class == w.class {
				return in, other, true
			}
		}
	}
	return "", fakeWord{}, false
}

// at finds the declaration of the name written at a place.
func (f *fakeLanguage) at(file string, at fakePoint) (string, fakeWord, bool) {
	for _, w := range f.words(file) {
		if w.line == at.Line && at.Character >= w.column && at.Character <= w.column+len(w.name) {
			return f.resolve(file, w)
		}
	}
	return "", fakeWord{}, false
}

func fakeSpotAt(file string, w fakeWord) fakeSpot {
	return fakeSpot{URI: (&url.URL{Scheme: "file", Path: file}).String(), Range: fakeSpan{Start: fakePoint{w.line, w.column}, End: fakePoint{w.line, w.column + len(w.name)}}}
}

func (f *fakeLanguage) references(file string, at fakePoint) []fakeSpot {
	found := []fakeSpot{}
	target, declared, ok := f.at(file, at)
	if !ok {
		return found
	}
	var files []string
	folders := map[string]bool{}
	for _, open := range append(slices.Collect(maps.Keys(f.open)), file) {
		if dir := filepath.Dir(open); !folders[dir] {
			folders[dir] = true
			entries, _ := os.ReadDir(dir)
			for _, entry := range entries {
				if filepath.Ext(entry.Name()) == filepath.Ext(file) {
					files = append(files, filepath.Join(dir, entry.Name()))
				}
			}
		}
	}
	slices.Sort(files)
	for _, each := range files {
		for _, w := range f.words(each) {
			if to, what, ok := f.resolve(each, w); ok && to == target && what == declared {
				found = append(found, fakeSpotAt(each, w))
			}
		}
	}
	return found
}

func (f *fakeLanguage) outline(file string) []fakeSymbol {
	found := []fakeSymbol{}
	for _, w := range f.words(file) {
		at := fakeSpotAt(file, w).Range
		s := fakeSymbol{Name: w.name, Kind: 12, Range: at, SelectionRange: at}
		switch {
		case w.verb == "class":
			s.Kind = 5
		case w.verb != "def":
			continue
		case w.class != "":
			s.Kind = 6
			parent := &found[len(found)-1]
			parent.Children = append(parent.Children, s)
			continue
		}
		found = append(found, s)
	}
	return found
}
