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

// The fake language server speaks LSP for a language made for these tests,
// the one the tests of server/modules/code have. A file is lines, each one of:
//
//	import <path>     the file sees what the file at path, relative to its own, declares
//	def <name>        declares a function
//	class <name>      declares a class; the lines after it that start with two spaces and def declare its methods
//	use <name>        uses what the file or an imported file declares; a method is written Class.name
//	call <name>       is a use that calls it, from the def above when only calls are between, else from the file
//	is <name>         is a use that makes the class above a kind of it
//	warn <text>       is a warning, and note <text> a hint
//
// and anything else is prose. A use of what nothing declares is an error. A
// call of a name that ends in ! is a call through a value: the server names
// no function for it, and says a call is being written after the !. Asked to
// rename to refused, it refuses. It answers from the folders of the files it
// has open. NYTE_TEST_LACKS names capabilities it leaves out. A request
// NYTE_TEST_HANGS names is never answered: the server makes the file
// NYTE_TEST_HUNG names when it has one.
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
	// fakeWord is a name written in a line: what the line does with it, the class
	// it is a member of, and where it starts. A use that calls or is has how
	// say so, and of count, among its file's words, the def it calls from or
	// the class it is about; of is -1 without one.
	fakeWord struct {
		verb, how, class, name string
		line, column, of       int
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

func fakeFrame(reader *bufio.Reader) ([]byte, error) {
	length := 0
	for {
		header, err := reader.ReadString('\n')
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
	_, err := io.ReadFull(reader, body)
	return body, err
}

func (f *fakeLanguage) serve(in io.Reader, out io.Writer) {
	reader := bufio.NewReader(in)
	write := func(message map[string]any) {
		message["jsonrpc"] = "2.0"
		body, _ := json.Marshal(message)
		_, _ = fmt.Fprintf(out, "Content-Length: %d\r\n\r\n%s", len(body), body)
	}
	for {
		body, err := fakeFrame(reader)
		if err != nil {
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
				NewName  string    `json:"newName"`
				Item     fakeItem  `json:"item"`
				Context  struct {
					IncludeDeclaration bool `json:"includeDeclaration"`
				} `json:"context"`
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
		if os.Getenv("NYTE_TEST_HANGS") == m.Method {
			_ = os.WriteFile(os.Getenv("NYTE_TEST_HUNG"), nil, 0o644)
			continue
		}
		switch m.Method {
		case "exit":
			return
		case "initialize":
			capabilities := map[string]any{
				"textDocumentSync": 1, "documentSymbolProvider": true, "definitionProvider": true, "referencesProvider": true,
				"renameProvider": map[string]any{"prepareProvider": true}, "diagnosticProvider": map[string]any{"interFileDependencies": true},
				"implementationProvider": true, "callHierarchyProvider": true, "typeHierarchyProvider": true,
				"signatureHelpProvider": map[string]any{"triggerCharacters": []string{"!"}},
			}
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
			result = []fakeSpot{}
			if at, ok := f.at(file, m.Params.Position); ok {
				if to, declared, ok := f.resolve(file, at); ok {
					result = []fakeSpot{fakeSpotAt(to, declared)}
				}
			}
		case "textDocument/references":
			result = f.references(file, m.Params.Position, m.Params.Context.IncludeDeclaration)
		case "textDocument/implementation", "textDocument/signatureHelp", "textDocument/prepareCallHierarchy", "callHierarchy/incomingCalls", "callHierarchy/outgoingCalls", "textDocument/prepareTypeHierarchy", "typeHierarchy/supertypes", "typeHierarchy/subtypes":
			result = f.hierarchy(m.Method, file, m.Params.Position, m.Params.Item)
		case "textDocument/diagnostic":
			result = map[string]any{"kind": "full", "items": f.diagnose(file)}
		case "textDocument/prepareRename":
			if at, ok := f.at(file, m.Params.Position); ok {
				result = map[string]any{"range": fakeSpotAt(file, at).Range, "placeholder": at.name}
			}
		case "textDocument/rename":
			if m.Params.NewName == "refused" {
				write(map[string]any{"id": m.ID, "error": map[string]any{"code": -32803, "message": "nothing may be named refused"}})
				continue
			}
			changes := map[string][]any{}
			for _, use := range f.references(file, m.Params.Position, true) {
				changes[use.URI] = append(changes[use.URI], map[string]any{"range": use.Range, "newText": m.Params.NewName})
			}
			result = map[string]any{"changes": changes}
		}
		if len(m.ID) == 0 {
			continue
		}
		write(map[string]any{"id": m.ID, "result": result})
	}
}

func (f *fakeLanguage) diagnose(file string) []any {
	found := []any{}
	finding := func(line, from, to, severity int, code, message string) {
		found = append(found, map[string]any{"range": fakeSpan{Start: fakePoint{line, from}, End: fakePoint{line, to}}, "severity": severity, "code": code, "source": "fake", "message": message})
	}
	for n, line := range strings.Split(f.text(file), "\n") {
		if text, ok := strings.CutPrefix(line, "warn "); ok {
			finding(n, 0, len(line), 2, "warned", text)
		}
		if text, ok := strings.CutPrefix(line, "note "); ok {
			finding(n, 0, len(line), 4, "noted", text)
		}
	}
	for _, w := range f.words(file) {
		if _, _, ok := f.resolve(file, w); !ok && w.verb == "use" {
			finding(w.line, w.column, w.column+len(w.name), 1, "undefined", "undefined: "+w.name)
		}
	}
	return found
}

func (f *fakeLanguage) text(file string) string {
	if text, ok := f.open[file]; ok {
		return text
	}
	data, _ := os.ReadFile(file)
	return string(data)
}

func (f *fakeLanguage) words(file string) []fakeWord {
	var (
		found []fakeWord
		class string
		// The words of the def calls are made from, and of the class.
		body, kind = -1, -1
	)
	for n, line := range strings.Split(f.text(file), "\n") {
		verb, name, ok := strings.Cut(strings.TrimPrefix(line, "  "), " ")
		how := ""
		if verb == "call" || verb == "is" {
			how, verb = verb, "use"
		}
		if !ok || !slices.Contains([]string{"import", "def", "class", "use"}, verb) {
			class, body, kind = "", -1, -1
			continue
		}
		w := fakeWord{verb: verb, how: how, name: name, line: n, column: len(line) - len(name), of: -1}
		if how != "call" {
			body = -1
		}
		switch {
		case how == "call":
			w.of = body
			if inside, member, dotted := strings.Cut(name, "."); dotted {
				w.class, w.name, w.column = inside, member, w.column+len(inside)+1
			}
		case how == "is":
			w.of = kind
		case verb == "class":
			class, kind = name, len(found)
		case verb == "def" && strings.HasPrefix(line, "  "):
			w.class, body = class, len(found)
		case verb == "use" && strings.Contains(name, "."):
			w.class, w.name, _ = strings.Cut(name, ".")
			w.column += len(w.class) + 1
		default:
			class, kind = "", -1
			if verb == "def" {
				body = len(found)
			}
		}
		found = append(found, w)
	}
	return found
}

func (f *fakeLanguage) at(file string, at fakePoint) (fakeWord, bool) {
	for _, w := range f.words(file) {
		if w.line == at.Line && at.Character >= w.column && at.Character <= w.column+len(w.name) {
			return w, w.verb != "import"
		}
	}
	return fakeWord{}, false
}

// resolve finds the declaration a word names: itself, one in its file, or
// one in a file its file imports.
func (f *fakeLanguage) resolve(file string, w fakeWord) (string, fakeWord, bool) {
	if w.verb == "def" || w.verb == "class" {
		return file, w, true
	}
	words := f.words(file)
	if w.verb == "use" {
		for _, each := range words {
			if (each.verb == "def" || each.verb == "class") && each.name == w.name && each.class == w.class {
				return file, each, true
			}
		}
	}
	for _, each := range words {
		if each.verb != "import" {
			continue
		}
		imported := filepath.Join(filepath.Dir(file), each.name)
		for _, other := range f.words(imported) {
			if (other.verb == "def" || other.verb == "class") && other.name == w.name && other.class == w.class {
				return imported, other, true
			}
		}
	}
	return "", fakeWord{}, false
}

func fakeSpotAt(file string, w fakeWord) fakeSpot {
	return fakeSpot{URI: (&url.URL{Scheme: "file", Path: file}).String(), Range: fakeSpan{Start: fakePoint{w.line, w.column}, End: fakePoint{w.line, w.column + len(w.name)}}}
}

func (f *fakeLanguage) references(file string, at fakePoint, declaration bool) []fakeSpot {
	found := []fakeSpot{}
	asked, ok := f.at(file, at)
	if !ok {
		return found
	}
	target, declared, ok := f.resolve(file, asked)
	if !ok {
		return found
	}
	for _, each := range f.loaded(file) {
		for _, w := range f.words(each) {
			to, what, ok := f.resolve(each, w)
			if w.verb == "import" || !ok || to != target || what != declared {
				continue
			}
			if each != target || w != declared || declaration {
				found = append(found, fakeSpotAt(each, w))
			}
		}
	}
	return found
}

// loaded lists the files the server answers a question about a file from,
// in path order: those of the folders that have a file open, and the file's.
func (f *fakeLanguage) loaded(file string) []string {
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
	return files
}

func (f *fakeLanguage) outline(file string) []fakeSymbol {
	found := []fakeSymbol{}
	words := f.words(file)
	for i, w := range words {
		at := fakeSpotAt(file, w).Range
		s := fakeSymbol{Name: w.name, Kind: 12, Range: fakeSpan{Start: at.Start, End: fakeExtent(words, i)}, SelectionRange: at}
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

// fakeItem is an item of a hierarchy, as the fake server answers one and reads
// one back.
type fakeItem struct {
	Name           string   `json:"name"`
	Kind           int      `json:"kind"`
	URI            string   `json:"uri"`
	Range          fakeSpan `json:"range"`
	SelectionRange fakeSpan `json:"selectionRange"`
}

// fakeExtent is where the text of a word's declaration ends: after the last call
// a def makes, and after the last line of a class, which are its is lines,
// its methods and their calls.
func fakeExtent(words []fakeWord, i int) fakePoint {
	last := i
	for j := i + 1; j < len(words); j++ {
		w := words[j]
		inside := w.of == i
		if words[i].verb == "class" {
			inside = inside || w.class == words[i].name && w.verb == "def" || w.how == "call" && w.of > i
		}
		if !inside {
			break
		}
		last = j
	}
	return fakePoint{words[last].line, words[last].column + len(words[last].name)}
}

func (f *fakeLanguage) item(file string, w fakeWord) fakeItem {
	words := f.words(file)
	at := fakeSpotAt(file, w)
	found := fakeItem{Name: w.name, Kind: 12, URI: at.URI, Range: fakeSpan{Start: at.Range.Start, End: fakeExtent(words, slices.Index(words, w))}, SelectionRange: at.Range}
	switch {
	case w.verb == "class":
		found.Kind = 5
	case w.class != "":
		found.Kind = 6
	}
	return found
}

// hierarchy answers the requests about what calls what and what is a kind of
// what, for the symbol at a place or the one an item names.
func (f *fakeLanguage) hierarchy(method, file string, at fakePoint, held fakeItem) any {
	if method == "textDocument/signatureHelp" {
		for _, w := range f.words(file) {
			if w.how == "call" && strings.HasSuffix(w.name, "!") && w.line == at.Line && w.column+len(w.name) == at.Character {
				return map[string]any{"signatures": []any{map[string]string{"label": w.name}}}
			}
		}
		return nil
	}
	if parsed, err := url.Parse(held.URI); err == nil && held.URI != "" {
		file, at = parsed.Path, held.SelectionRange.Start
	}
	asked, ok := f.at(file, at)
	if !ok {
		return nil
	}
	target, declared, ok := f.resolve(file, asked)
	if !ok {
		return nil
	}
	// Each use of the symbol in the files the server answers from, with the
	// file it is in and that file's words.
	type use struct {
		file  string
		words []fakeWord
		fakeWord
	}
	var uses []use
	for _, each := range f.loaded(target) {
		words := f.words(each)
		for _, w := range words {
			if to, what, ok := f.resolve(each, w); ok && to == target && what == declared && w.verb == "use" {
				uses = append(uses, use{each, words, w})
			}
		}
	}
	// The classes that are a kind of a class.
	kinds := func(of fakeWord) []use {
		var found []use
		for _, each := range f.loaded(target) {
			words := f.words(each)
			for _, w := range words {
				if to, what, ok := f.resolve(each, w); ok && to == target && what == of && w.how == "is" && w.of >= 0 {
					found = append(found, use{each, words, words[w.of]})
				}
			}
		}
		return found
	}

	switch method {
	case "textDocument/prepareCallHierarchy":
		if declared.verb != "def" {
			return nil
		}
		return []fakeItem{f.item(target, declared)}
	case "textDocument/prepareTypeHierarchy":
		if declared.verb != "class" {
			return nil
		}
		return []fakeItem{f.item(target, declared)}
	case "textDocument/implementation":
		found := []fakeSpot{}
		if declared.verb == "class" {
			for _, kind := range kinds(declared) {
				found = append(found, fakeSpotAt(kind.file, kind.fakeWord))
			}
			return found
		}
		// A method is implemented by the methods of its name in the classes
		// that are a kind of its class.
		for _, class := range f.words(target) {
			if class.verb != "class" || class.name != declared.class {
				continue
			}
			for _, kind := range kinds(class) {
				for _, w := range kind.words {
					if w.verb == "def" && w.class == kind.name && w.name == declared.name {
						found = append(found, fakeSpotAt(kind.file, w))
					}
				}
			}
		}
		return found
	case "typeHierarchy/subtypes":
		found := []fakeItem{}
		for _, kind := range kinds(declared) {
			found = append(found, f.item(kind.file, kind.fakeWord))
		}
		return found
	case "typeHierarchy/supertypes":
		found := []fakeItem{}
		words := f.words(target)
		for _, w := range words {
			if w.how != "is" || w.of < 0 || words[w.of] != declared {
				continue
			}
			if to, what, ok := f.resolve(target, w); ok {
				found = append(found, f.item(to, what))
			}
		}
		return found
	case "callHierarchy/incomingCalls":
		type calling struct {
			From       fakeItem   `json:"from"`
			FromRanges []fakeSpan `json:"fromRanges"`
		}
		found := []calling{}
		for _, call := range uses {
			if call.how != "call" {
				continue
			}
			// A call outside any def is the file's.
			from := fakeItem{Name: filepath.Base(call.file), Kind: 2, URI: fakeSpotAt(call.file, call.fakeWord).URI}
			if call.of >= 0 {
				from = f.item(call.file, call.words[call.of])
			}
			at := slices.IndexFunc(found, func(c calling) bool { return c.From == from })
			if at < 0 {
				at, found = len(found), append(found, calling{From: from})
			}
			found[at].FromRanges = append(found[at].FromRanges, fakeSpotAt(call.file, call.fakeWord).Range)
		}
		return found
	case "callHierarchy/outgoingCalls":
		type called struct {
			To         fakeItem   `json:"to"`
			FromRanges []fakeSpan `json:"fromRanges"`
		}
		found := []called{}
		words := f.words(target)
		for _, w := range words {
			if w.how != "call" || w.of < 0 || words[w.of] != declared {
				continue
			}
			file, what, ok := f.resolve(target, w)
			if !ok || what.verb != "def" {
				continue
			}
			to := f.item(file, what)
			at := slices.IndexFunc(found, func(c called) bool { return c.To == to })
			if at < 0 {
				at, found = len(found), append(found, called{To: to})
			}
			found[at].FromRanges = append(found[at].FromRanges, fakeSpotAt(target, w).Range)
		}
		return found
	}
	return nil
}
