// Package lsptest is a language server for tests, installed as any server
// of the table and run from the test binary itself.
//
// The fake server speaks LSP for a language made for these tests. A file is
// lines, each one of:
//
//	import <path>     the file sees what the file at path, relative to its own, declares
//	def <name>        declares a function
//	class <name>      declares a class; the lines after it that start with two spaces and def declare its methods
//	alias <name>      exports under the same name what an imported file declares
//	use <name>        uses what the file or an imported file declares; a method is written Class.name
//	call <name>       is a use that calls it, from the def above when only calls are between, else from the file
//	is <name>         is a use that makes the class above a kind of it
//	warn <text>       is a warning, and note <text> a hint
//	bad <text>        is an error at the start of the line, with the code bad
//	unparsed <text>   is an error of the source syntax there, as gopls has one
//	                  in a file it can't parse
//
// and anything else is prose. A use of what nothing declares is an error. An
// alias of what no imported file declares is an import the server can't
// follow: it leads to itself, and hovered, the server says nothing of it. A
// call of a name that ends in ! is a call through a value: the server names
// no function for it, and says a call is being written after the !.
// Asked to rename to refused, it refuses, and to taken, it says why on a line
// of its own, as gopls does. A project is a folder's files. Like tsc --lsp,
// the server answers references from the projects that have a file open, and
// with NYTE_TEST_VIEWS, like gopls, only from the project of the file asked
// about. With NYTE_TEST_FLAT it lists a method beside its class, named
// (*Class).name as gopls names one. NYTE_TEST_LACKS names capabilities it
// leaves out, and NYTE_TEST_REGISTERS a request it registers once started. It
// refuses the outline of a file with NYTE_TEST_CLOSED's value in its name.
//
// With NYTE_TEST_LOADS it loads its root when it starts, as gopls does: it
// answers references from every file under the folder it runs in, read from
// the disk, but for two kinds it didn't load. It refuses a question about a
// file with foreign in its name, or as its first line on disk, until it is
// shown the file, and then answers from a view that has the file too. A file with late in its name it loads
// once it is asked about it. It writes the path of each file it is shown to
// the file NYTE_TEST_OPENED names. Asked which package a file is in, as
// gopls.packages asks, it names none for a file with tagged in its name, and
// none for a file with module in its name unless it is shown one of those:
// until then it answers for such a file alone, with an error it doesn't
// have. gopls.list_imports it refuses for a file it hasn't loaded.
//
// With NYTE_TEST_ACTS it offers to change code, as acts says.
//
// With NYTE_TEST_MOVES, the kinds of path it takes a move of, file and
// folder with a comma between, each with a colon and the glob of the paths
// when not all of them, it answers workspace/willRenameFiles as tsc
// does: with an edit of each import whose path the move changes, in every
// file under the folder it runs in, a file the move moves among them. It
// refuses a move of a file with the line refuse.
//
// The files with foreign in their name are the server's other build of the
// code, which it takes a second view for while it is shown one of them, and
// lists as gopls.views does. In that view every one of them is loaded, and a
// file imported as x.go is x_foreign.go where there is one: what x.go
// declares is declared there again for the other build.
//
// With NYTE_TEST_KNOWS, the path of a file, it answers workspace/symbol with
// what that file declares, named as a use writes it.
//
// With NYTE_TEST_PUBLISHES it publishes what it finds in a file once each
// time the file is opened, with the version, as clangd does, but for a file
// with silent in its name.
//
// A file with the line refuse is one it refuses to say what is wrong in. A
// request NYTE_TEST_HANGS names is never answered, while the file
// NYTE_TEST_WHILE names is there when it names one, and the server makes the
// file NYTE_TEST_HUNG names when it has one. It writes each request it gets,
// the file the request is about, the language a file is opened as, and the
// URIs before and after of each file a rename names, to the file
// NYTE_TEST_ASKED names. It exits when it gets the request NYTE_TEST_DIES
// names, about a file whose path ends in what follows it there after a colon,
// or, where NYTE_TEST_ONCE names a file, when that is there, which it removes.
//
// With NYTE_TEST_CONFIGURES it is like oxlint --lsp: it finds nothing until
// it has asked for its configuration and been answered, and then asks to be
// asked again. It appends a line to the file NYTE_TEST_STARTED names when it
// is initialized: the name NYTE_TEST_NAME gives it, the variables WRAPPED and
// FLAG as it has them, and the options it was started with. That name is the
// source of what it finds, which is fake without one. Once configured, it
// reports an error with window/showMessage, as oxlint does of a config it
// can't read, where the file NYTE_TEST_COMPLAINS names in the folder it runs
// in says broken, and goes on.
package lsptest

import (
	"bufio"
	"bytes"
	"cmp"
	"encoding/json/jsontext"
	"encoding/json/v2"
	"fmt"
	"io"
	"net/url"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"testing"
)

// fake is the server: the files it is shown, and what it has loaded since.
type fake struct {
	open map[string]string
	late map[string]bool
	// unconfigured says it finds nothing yet: it has not been answered
	// what its configuration is.
	unconfigured bool
	// other says the request being answered is about a file of the other
	// build, which is answered from that build's view.
	other bool
}

type (
	point struct {
		Line      int `json:"line"`
		Character int `json:"character"`
	}
	span struct {
		Start point `json:"start"`
		End   point `json:"end"`
	}
	spot struct {
		URI   string `json:"uri"`
		Range span   `json:"range"`
	}
	outlined struct {
		Name           string     `json:"name"`
		Kind           int        `json:"kind"`
		Range          span       `json:"range"`
		SelectionRange span       `json:"selectionRange"`
		Children       []outlined `json:"children,omitzero"`
	}
	// word is a name written in a line: what the line does with it, the class
	// it is a member of, and where it starts. A use that calls or is has how
	// say so, and of count, among its file's words, the def it calls from or
	// the class it is about; of is -1 without one.
	word struct {
		verb, how, class, name string
		line, column, of       int
	}
)

// serving is the variable that says a test binary was started as the fake.
const serving = "NYTE_TEST_LANGUAGE_SERVER"

// Install installs the fake under a command's name in the node_modules/.bin
// of dir, where the language module looks for a server first, with env in
// its environment. The fake is the test binary itself, whose TestMain asks
// Served.
func Install(tb testing.TB, dir, command string, env ...string) {
	tb.Helper()
	InstallAt(tb, filepath.Join(dir, "node_modules", ".bin", command), env...)
}

// InstallAt installs the fake as the file, such as in a folder of the PATH.
// Asked for its version it says one, as typescript-language-server does.
func InstallAt(tb testing.TB, file string, env ...string) {
	tb.Helper()
	self, err := os.Executable()
	if err != nil {
		tb.Fatal(err)
	}
	if err := os.MkdirAll(filepath.Dir(file), 0o755); err != nil {
		tb.Fatal(err)
	}
	script := fmt.Sprintf("#!/bin/sh\n[ \"$1\" = --version ] && echo 6.1.0 && exit\n%s=1 %s exec '%s'\n", serving, strings.Join(env, " "), self)
	if err := os.WriteFile(file, []byte(script), 0o755); err != nil {
		tb.Fatal(err)
	}
}

// OnPath installs the fake in a folder of its own, first on the PATH, where a
// server for a folder that isn't trusted is looked for.
func OnPath(tb testing.TB, command string, env ...string) {
	tb.Helper()
	bin := tb.TempDir()
	InstallAt(tb, filepath.Join(bin, command), env...)
	tb.Setenv("PATH", bin+string(os.PathListSeparator)+os.Getenv("PATH"))
}

// Served serves as the fake, until its client is gone, when the process
// was started as one by what Install wrote, and says whether it was. A
// TestMain returns when it was, and runs its tests when it was not.
func Served() bool {
	if os.Getenv(serving) == "" {
		return false
	}
	(&fake{open: map[string]string{}, late: map[string]bool{}, unconfigured: os.Getenv("NYTE_TEST_CONFIGURES") != ""}).serve(os.Stdin, os.Stdout)
	return true
}

func frame(reader *bufio.Reader) ([]byte, error) {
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

func (f *fake) serve(in io.Reader, out io.Writer) {
	reader := bufio.NewReader(in)
	write := func(messages ...map[string]any) {
		var buf bytes.Buffer
		for _, message := range messages {
			message["jsonrpc"] = "2.0"
			body, _ := json.Marshal(message)
			_, _ = fmt.Fprintf(&buf, "Content-Length: %d\r\n\r\n%s", len(body), body)
		}
		_, _ = out.Write(buf.Bytes())
	}
	for {
		body, err := frame(reader)
		if err != nil {
			return
		}
		var m struct {
			ID     jsontext.Value `json:"id,omitzero"`
			Method string         `json:"method"`
			Params struct {
				InitializationOptions jsontext.Value `json:"initializationOptions"`
				TextDocument          struct {
					URI        string `json:"uri"`
					LanguageID string `json:"languageId"`
					Text       string `json:"text"`
					Version    int    `json:"version"`
				} `json:"textDocument"`
				Command   string `json:"command"`
				Arguments []struct {
					Files []string
					URI   string
				} `json:"arguments"`
				ContentChanges []struct {
					Text string `json:"text"`
				} `json:"contentChanges"`
				Files []struct {
					OldURI string `json:"oldUri"`
					NewURI string `json:"newUri"`
				} `json:"files"`
				Position point  `json:"position"`
				NewName  string `json:"newName"`
				Item     named  `json:"item"`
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
		if log := os.Getenv("NYTE_TEST_ASKED"); log != "" && m.Method != "" {
			asked, _ := os.OpenFile(log, os.O_APPEND|os.O_CREATE|os.O_WRONLY, 0o644)
			line := m.Method + " " + file
			if id := m.Params.TextDocument.LanguageID; id != "" {
				line += " " + id
			}
			var renamed []string
			for _, moved := range m.Params.Files {
				renamed = append(renamed, moved.OldURI, moved.NewURI)
			}
			if len(renamed) > 0 {
				line += " " + strings.Join(renamed, " ")
			}
			_, _ = fmt.Fprintln(asked, line)
			_ = asked.Close()
		}
		if m.Method == "" {
			// The client answered what the server asked.
			if string(m.ID) == `"configuration"` {
				f.unconfigured = false
				if config, _ := os.ReadFile(cmp.Or(os.Getenv("NYTE_TEST_COMPLAINS"), os.DevNull)); strings.Contains(string(config), "broken") {
					write(map[string]any{"method": "window/showMessage", "params": map[string]any{"type": 1, "message": "Failed to parse config " + os.Getenv("NYTE_TEST_COMPLAINS")}})
				}
				write(map[string]any{"id": "refresh", "method": "workspace/diagnostic/refresh"})
			}
			continue
		}
		if method, of, _ := strings.Cut(os.Getenv("NYTE_TEST_DIES"), ":"); method == m.Method && strings.HasSuffix(file, of) {
			if once := os.Getenv("NYTE_TEST_ONCE"); once == "" || os.Remove(once) == nil {
				return
			}
		}
		if os.Getenv("NYTE_TEST_HANGS") == m.Method {
			if _, err := os.Stat(os.Getenv("NYTE_TEST_WHILE")); err == nil || os.Getenv("NYTE_TEST_WHILE") == "" {
				if hung := os.Getenv("NYTE_TEST_HUNG"); hung != "" {
					_ = os.WriteFile(hung, nil, 0o644)
				}
				continue
			}
		}
		if os.Getenv("NYTE_TEST_HOLD") == m.Method {
			if hung := os.Getenv("NYTE_TEST_HUNG"); hung != "" {
				if f, err := os.OpenFile(hung, os.O_WRONLY|os.O_CREATE, 0o644); err == nil {
					_ = f.Close()
				}
			}
			if wait := os.Getenv("NYTE_TEST_WAIT"); wait != "" {
				_, _ = os.ReadFile(wait)
			}
		}
		var result any
		_, shown := f.open[file]
		f.other = shown && unloaded(file)
		if answer, failure, handled := f.acts(body, reader, write); handled {
			switch {
			case len(m.ID) == 0 || answer == any(held):
			case failure != "":
				write(map[string]any{"id": m.ID, "error": map[string]any{"code": 0, "message": failure}})
			default:
				write(map[string]any{"id": m.ID, "result": answer})
			}
			continue
		}
		if slices.Contains([]string{"textDocument/definition", "textDocument/references", "textDocument/prepareRename", "textDocument/rename", "textDocument/implementation", "textDocument/prepareCallHierarchy", "textDocument/prepareTypeHierarchy", "textDocument/diagnostic"}, m.Method) {
			if _, shown := f.open[file]; !shown && unloaded(file) {
				write(map[string]any{"id": m.ID, "error": map[string]any{"code": 0, "message": "no package metadata for file " + file}})
				continue
			}
			f.late[file] = true
		}
		switch m.Method {
		case "exit":
			return
		case "initialize":
			if log := os.Getenv("NYTE_TEST_STARTED"); log != "" {
				started, _ := os.OpenFile(log, os.O_APPEND|os.O_CREATE|os.O_WRONLY, 0o600)
				_, _ = fmt.Fprintf(started, "%s wrapped=%s flag=%s options=%s\n", os.Getenv("NYTE_TEST_NAME"), os.Getenv("WRAPPED"), os.Getenv("FLAG"), m.Params.InitializationOptions)
				_ = started.Close()
			}
			capabilities := map[string]any{
				"textDocumentSync": 1, "documentSymbolProvider": true, "definitionProvider": true, "referencesProvider": true,
				"renameProvider": map[string]any{"prepareProvider": true}, "diagnosticProvider": map[string]any{"interFileDependencies": true},
				"implementationProvider": true, "callHierarchyProvider": true, "typeHierarchyProvider": true,
				"signatureHelpProvider": map[string]any{"triggerCharacters": []string{"!"}},
			}
			if os.Getenv("NYTE_TEST_LOADS") != "" {
				capabilities["executeCommandProvider"] = map[string]any{"commands": []string{"gopls.packages", "gopls.views"}}
			}
			if os.Getenv("NYTE_TEST_KNOWS") != "" {
				capabilities["workspaceSymbolProvider"] = true
			}
			if os.Getenv("NYTE_TEST_ACTS") != "" {
				capabilities["codeActionProvider"] = map[string]any{"resolveProvider": true, "codeActionKinds": []string{"refactor.extract.function", "refactor.extract.variable", "refactor.inline.call", "refactor.move.moveDeclaration", "refactor.rewrite.implementInterface"}}
				capabilities["executeCommandProvider"] = map[string]any{"commands": []string{"gopls.packages", "gopls.apply_fix", "gopls.move_declaration", "gopls.implement_interface"}}
				capabilities["documentFormattingProvider"] = true
				capabilities["experimental"] = map[string]any{"interactiveResolveProvider": map[string]any{"kinds": []string{"command"}}}
			}
			if kinds := os.Getenv("NYTE_TEST_MOVES"); kinds != "" {
				var filters []any
				for taken := range strings.SplitSeq(kinds, ",") {
					kind, glob, _ := strings.Cut(taken, ":")
					filters = append(filters, map[string]any{"scheme": "file", "pattern": map[string]any{"glob": cmp.Or(glob, "**"), "matches": kind}})
				}
				moves := map[string]any{"filters": filters}
				capabilities["workspace"] = map[string]any{"fileOperations": map[string]any{"willRename": moves, "didRename": moves}}
			}
			for lacked := range strings.SplitSeq(os.Getenv("NYTE_TEST_LACKS"), ",") {
				delete(capabilities, lacked)
			}
			result = map[string]any{"capabilities": capabilities}
			// What it registers is in place before it says it has started: it
			// waits for the client's answer first.
			if method := os.Getenv("NYTE_TEST_REGISTERS"); method != "" {
				write(map[string]any{"id": "registers", "method": "client/registerCapability", "params": map[string]any{"registrations": []any{map[string]any{"id": "later", "method": method}}}})
				if _, err := frame(reader); err != nil {
					return
				}
			}
		case "workspace/symbol":
			result = f.known(body)
		case "workspace/willRenameFiles":
			edits, refused := f.moved(body)
			if refused {
				write(map[string]any{"id": m.ID, "error": map[string]any{"code": 0, "message": "the project is still loading"}})
				continue
			}
			result = edits
		case "workspace/executeCommand":
			if m.Params.Command == "gopls.views" {
				result = f.views()
				break
			}
			if m.Params.Command == "gopls.list_imports" {
				if asked, _ := url.Parse(m.Params.Arguments[0].URI); strings.Contains(filepath.Base(asked.Path), "late") {
					write(map[string]any{"id": m.ID, "error": map[string]any{"code": 0, "message": "no package metadata for file " + asked.Path}})
					continue
				}
				result = map[string]any{}
				break
			}
			asked, _ := url.Parse(m.Params.Arguments[0].Files[0])
			if packages := []any{map[string]any{"Path": "example.com/fake"}}; f.placed(asked.Path) {
				result = map[string]any{"Packages": packages}
			} else {
				result = map[string]any{"Packages": nil}
			}
		case "textDocument/didOpen":
			f.open[file] = m.Params.TextDocument.Text
			if os.Getenv("NYTE_TEST_PUBLISHES") != "" && !strings.Contains(filepath.Base(file), "silent") {
				write(map[string]any{"method": "textDocument/publishDiagnostics", "params": map[string]any{"uri": m.Params.TextDocument.URI, "version": m.Params.TextDocument.Version, "diagnostics": f.diagnose(file)}})
			}
			if log := os.Getenv("NYTE_TEST_OPENED"); log != "" {
				opened, _ := os.OpenFile(log, os.O_APPEND|os.O_CREATE|os.O_WRONLY, 0o644)
				_, _ = fmt.Fprintln(opened, file)
				_ = opened.Close()
			}
		case "textDocument/didChange":
			for _, change := range m.Params.ContentChanges {
				f.open[file] = change.Text
			}
		case "textDocument/didClose":
			delete(f.open, file)
			if os.Getenv("NYTE_TEST_PUBLISHES") != "" {
				write(map[string]any{"method": "textDocument/publishDiagnostics", "params": map[string]any{"uri": m.Params.TextDocument.URI, "diagnostics": []any{}}})
			}
		case "textDocument/documentSymbol":
			if closed := os.Getenv("NYTE_TEST_CLOSED"); closed != "" && strings.Contains(filepath.Base(file), closed) {
				write(map[string]any{"id": m.ID, "error": map[string]any{"code": 0, "message": "no outline for " + file}})
				continue
			}
			result = f.outline(file)
		case "textDocument/definition":
			result = []spot{}
			if at, ok := f.at(file, m.Params.Position); at.verb == "import" {
				result = []spot{located(f.built(filepath.Join(filepath.Dir(file), at.name)), word{})}
			} else if ok {
				if to, declared, ok := f.resolve(file, at); ok {
					result = []spot{located(to, declared)}
				} else if at.verb == "alias" {
					result = []spot{located(file, at)}
				}
			}
		case "textDocument/hover":
			if at, ok := f.at(file, m.Params.Position); ok {
				if _, declared, ok := f.resolve(file, at); ok {
					result = map[string]any{"contents": declared.verb + " " + declared.name}
				}
			}
		case "textDocument/references":
			result = f.references(file, m.Params.Position, m.Params.Context.IncludeDeclaration)
		case "textDocument/implementation", "textDocument/signatureHelp", "textDocument/prepareCallHierarchy", "callHierarchy/incomingCalls", "callHierarchy/outgoingCalls", "textDocument/prepareTypeHierarchy", "typeHierarchy/supertypes", "typeHierarchy/subtypes":
			result = f.hierarchy(m.Method, file, m.Params.Position, m.Params.Item)
		case "initialized":
			if f.unconfigured {
				write(map[string]any{"id": "configuration", "method": "workspace/configuration", "params": map[string]any{"items": []any{map[string]any{"section": "fake"}}}})
			}
		case "textDocument/diagnostic":
			if slices.Contains(strings.Split(f.text(file), "\n"), "refuse") {
				write(map[string]any{"id": m.ID, "error": map[string]any{"code": 0, "message": "this file is not to be read"}})
				continue
			}
			result = map[string]any{"kind": "full", "items": f.diagnose(file)}
		case "textDocument/prepareRename":
			if at, ok := f.at(file, m.Params.Position); ok {
				result = map[string]any{"range": located(file, at).Range, "placeholder": at.name}
			}
		case "textDocument/rename":
			if m.Params.NewName == "refused" {
				write(map[string]any{"id": m.ID, "error": map[string]any{"code": -32803, "message": "nothing may be named refused"}})
				continue
			}
			if m.Params.NewName == "taken" {
				write(map[string]any{"id": m.ID, "error": map[string]any{"code": 0, "message": "host.ts:1:5: renaming this def to \"taken\"\n\thost.ts:4:5:\tconflicts with def in same block\n"}})
				continue
			}
			// It answers edits file by file as gopls does when it loads its
			// root, and as a map of them, as tsc does, when it doesn't.
			var (
				byFile  = map[string][]any{}
				ordered []any
			)
			for _, use := range f.references(file, m.Params.Position, true) {
				if byFile[use.URI] == nil {
					ordered = append(ordered, use.URI)
				}
				byFile[use.URI] = append(byFile[use.URI], map[string]any{"range": use.Range, "newText": m.Params.NewName})
			}
			if os.Getenv("NYTE_TEST_LOADS") == "" {
				result = map[string]any{"changes": byFile}
				break
			}
			for i, uri := range ordered {
				ordered[i] = map[string]any{"textDocument": map[string]any{"uri": uri, "version": nil}, "edits": byFile[uri.(string)]}
			}
			result = map[string]any{"documentChanges": ordered}
		}
		if len(m.ID) == 0 {
			continue
		}
		write(map[string]any{"id": m.ID, "result": result})
	}
}

func (f *fake) diagnose(file string) []any {
	found := []any{}
	if f.unconfigured {
		return found
	}
	finding := func(line, from, to, severity int, code, message string) {
		found = append(found, map[string]any{"range": span{Start: point{line, from}, End: point{line, to}}, "severity": severity, "code": code, "source": cmp.Or(os.Getenv("NYTE_TEST_NAME"), "fake"), "message": message})
	}
	if !f.placed(file) {
		finding(0, 0, 1, 1, "alone", "an error the file has only when it is loaded alone")
	}
	for n, line := range strings.Split(f.text(file), "\n") {
		if text, ok := strings.CutPrefix(line, "warn "); ok {
			finding(n, 0, len(line), 2, "warned", text)
		}
		if text, ok := strings.CutPrefix(line, "note "); ok {
			finding(n, 0, len(line), 4, "noted", text)
		}
		if text, ok := strings.CutPrefix(line, "bad "); ok {
			finding(n, 0, 0, 1, "bad", text)
		}
		if text, ok := strings.CutPrefix(line, "unparsed "); ok {
			at := point{n, 0}
			found = append(found, map[string]any{"range": span{Start: at, End: at}, "severity": 1, "source": "syntax", "message": text})
		}
	}
	for _, w := range f.words(file) {
		if _, _, ok := f.resolve(file, w); !ok && w.verb == "use" {
			finding(w.line, w.column, w.column+len(w.name), 1, "undefined", "undefined: "+w.name)
		}
	}
	return append(found, f.lacking(file)...)
}

// placed says the file is in a package the server loaded.
func (f *fake) placed(file string) bool {
	base := filepath.Base(file)
	if os.Getenv("NYTE_TEST_LOADS") == "" || !strings.Contains(base, "module") {
		return os.Getenv("NYTE_TEST_LOADS") == "" || !strings.Contains(base, "tagged")
	}
	for open := range f.open {
		if strings.Contains(filepath.Base(open), "module") {
			return true
		}
	}
	return false
}

func unloaded(file string) bool {
	text, _ := os.ReadFile(file)
	return os.Getenv("NYTE_TEST_LOADS") != "" && (strings.Contains(filepath.Base(file), "foreign") || strings.HasPrefix(string(text), "foreign\n"))
}

func (f *fake) text(file string) string {
	if text, ok := f.open[file]; ok {
		return text
	}
	data, _ := os.ReadFile(file)
	return string(data)
}

func (f *fake) words(file string) []word {
	var (
		found []word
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
		if !ok || !slices.Contains([]string{"import", "def", "class", "alias", "use"}, verb) {
			class, body, kind = "", -1, -1
			continue
		}
		w := word{verb: verb, how: how, name: name, line: n, column: len(line) - len(name), of: -1}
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

func (f *fake) at(file string, at point) (word, bool) {
	for _, w := range f.words(file) {
		if w.line == at.Line && at.Character >= w.column && at.Character <= w.column+len(w.name) {
			return w, w.verb != "import"
		}
	}
	return word{}, false
}

// resolve finds the declaration a word names: itself, one in its file, or
// one in a file its file imports, through that file's aliases.
func (f *fake) resolve(file string, w word) (string, word, bool) {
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
		imported := f.built(filepath.Join(filepath.Dir(file), each.name))
		for _, other := range f.words(imported) {
			if (other.verb == "def" || other.verb == "class") && other.name == w.name && other.class == w.class {
				return imported, other, true
			}
			if other.verb == "alias" && other.name == w.name && w.class == "" {
				return f.resolve(imported, other)
			}
		}
	}
	return "", word{}, false
}

func located(file string, w word) spot {
	return spot{URI: (&url.URL{Scheme: "file", Path: file}).String(), Range: span{Start: point{w.line, w.column}, End: point{w.line, w.column + len(w.name)}}}
}

func (f *fake) references(file string, at point, declaration bool) []spot {
	found := []spot{}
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
				found = append(found, located(each, w))
			}
		}
	}
	return found
}

// loaded lists the files the server answers a question about a file from,
// in path order.
func (f *fake) loaded(file string) []string {
	projects := map[string]bool{filepath.Dir(file): true}
	if os.Getenv("NYTE_TEST_VIEWS") == "" {
		for open := range f.open {
			projects[filepath.Dir(open)] = true
		}
	}
	var files []string
	if os.Getenv("NYTE_TEST_LOADS") != "" {
		root, _ := os.Getwd()
		projects = nil
		_ = filepath.WalkDir(root, func(path string, entry os.DirEntry, _ error) error {
			if !entry.IsDir() && filepath.Ext(path) == filepath.Ext(file) && (path == file || !unloaded(path) || f.other && strings.Contains(filepath.Base(path), "foreign")) && (f.late[path] || !strings.Contains(filepath.Base(path), "late")) {
				files = append(files, path)
			}
			return nil
		})
	}
	for dir := range projects {
		entries, _ := os.ReadDir(dir)
		for _, entry := range entries {
			if filepath.Ext(entry.Name()) == filepath.Ext(file) {
				files = append(files, filepath.Join(dir, entry.Name()))
			}
		}
	}
	slices.Sort(files)
	return files
}

// moved is the edit a move of files and folders makes: each import written
// in a file under the folder the server runs in whose path from the file
// the move changes, given the path from where the file is after the move. It
// says the move is refused when a file it moves has the line refuse.
func (f *fake) moved(body []byte) (edit map[string]any, refused bool) {
	var m struct {
		Params struct {
			Files []struct {
				OldURI string `json:"oldUri"`
				NewURI string `json:"newUri"`
			} `json:"files"`
		} `json:"params"`
	}
	_ = json.Unmarshal(body, &m)
	after := func(path string) string {
		for _, moved := range m.Params.Files {
			from, _ := url.Parse(moved.OldURI)
			to, _ := url.Parse(moved.NewURI)
			if path == from.Path {
				return to.Path
			}
			if rest, ok := strings.CutPrefix(path, from.Path+"/"); ok {
				return filepath.Join(to.Path, rest)
			}
		}
		return path
	}
	root, _ := os.Getwd()
	edits := map[string][]any{}
	_ = filepath.WalkDir(root, func(path string, entry os.DirEntry, err error) error {
		switch {
		case err != nil:
			return err
		case entry.IsDir() && slices.Contains([]string{".git", "node_modules"}, entry.Name()):
			return filepath.SkipDir
		case entry.IsDir():
			return nil
		}
		refused = refused || after(path) != path && slices.Contains(strings.Split(f.text(path), "\n"), "refuse")
		for _, w := range f.words(path) {
			if w.verb != "import" {
				continue
			}
			written, err := filepath.Rel(filepath.Dir(after(path)), after(filepath.Join(filepath.Dir(path), w.name)))
			if err == nil && written != w.name {
				at := located(path, w)
				edits[at.URI] = append(edits[at.URI], map[string]any{"range": at.Range, "newText": written})
			}
		}
		return nil
	})
	return map[string]any{"changes": edits}, refused
}

func (f *fake) outline(file string) []outlined {
	found := []outlined{}
	words := f.words(file)
	for i, w := range words {
		at := located(file, w).Range
		s := outlined{Name: w.name, Kind: 12, Range: span{Start: at.Start, End: extent(words, i)}, SelectionRange: at}
		switch {
		case w.verb == "class":
			s.Kind = 5
		case w.verb == "alias":
			s.Kind = 13
		case w.verb != "def":
			continue
		case w.class != "" && os.Getenv("NYTE_TEST_FLAT") != "":
			s.Name, s.Kind = "(*"+w.class+")."+w.name, 6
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
