// Package code answers questions about code for agents, the CLI and the
// editor alike: where a symbol is, what refers to it, what a file holds. It
// asks the language servers, and has no code for any one language. Every
// answer ends by saying how much of the question was checked.
package code

import (
	"context"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"strings"

	"github.com/google/jsonschema-go/jsonschema"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/internal/abs"
	"github.com/interfaces-lab/nyte/server/modules/language"
	"github.com/interfaces-lab/nyte/server/workspace"
)

type Code struct {
	files    *workspace.Workspace
	language *language.Language
}

func New(files *workspace.Workspace, servers *language.Language) *Code {
	return &Code{files: files, language: servers}
}

type State string

const (
	Complete    State = "complete"
	Partial     State = "partial"
	Unavailable State = "unavailable"
)

func (State) JSONSchema() *jsonschema.Schema {
	return &jsonschema.Schema{Type: "string", Enum: []any{Complete, Partial, Unavailable}}
}

// Answer ends every result of the engine. It says how much of the question
// was checked, so that an empty list never stands for checked and clean.
type Answer struct {
	State     State       `json:"state" jsonschema:"complete: everything checked says was checked. partial: so was it, except for what unchecked lists. unavailable: nothing was, for the reason given"`
	Provider  string      `json:"provider,omitzero" jsonschema:"the language server that answered, or that serves the file and could not; absent when none serves it or several answered"`
	Checked   string      `json:"checked,omitzero" jsonschema:"what was checked to give this answer, and so what complete means for it"`
	Unchecked []Unchecked `json:"unchecked,omitzero" jsonschema:"what a partial answer did not check, sorted"`
	Reason    string      `json:"reason,omitzero" jsonschema:"why an answer is unavailable: the provider does not offer the operation, or it is not installed, with what to install, or it failed"`
}

type Unchecked struct {
	What string `json:"what" jsonschema:"what was not checked: files, a package, or a kind of use"`
	Why  string `json:"why"`
}

type Location struct {
	Path   string `json:"path" jsonschema:"relative to folder, with slashes; absolute when the file is outside it"`
	Line   int    `json:"line" jsonschema:"counted from 1"`
	Column int    `json:"column" jsonschema:"counted from 1, in UTF-16 units as LSP counts characters"`
	Text   string `json:"text" jsonschema:"that line, without the space around it, cut at 400 bytes; empty when the file can't be read"`
}

type Reference struct {
	Location
	Declaration bool `json:"declaration,omitzero" jsonschema:"this is where the symbol is declared"`
}

type Symbol struct {
	Location
	Name      string `json:"name" jsonschema:"the symbol's own name; with container before it and a dot, its name path"`
	Kind      string `json:"kind" jsonschema:"what LSP calls its kind, in lower case, such as function, method, class, struct, interface, field, variable or constant"`
	Container string `json:"container,omitzero" jsonschema:"the names of what it is inside, outermost first, joined by dots; absent at the top of a file"`
}

type Provider struct {
	Name    string         `json:"name"`
	State   language.State `json:"state" jsonschema:"ready, failed or missing; never starting, since the call waits"`
	Root    string         `json:"root,omitzero" jsonschema:"the absolute folder it runs for; absent when it isn't running"`
	Message string         `json:"message,omitzero" jsonschema:"why it failed, or what to install"`
	Files   int            `json:"files,omitzero" jsonschema:"how many files it serves under the folder asked about; absent when one file was"`
	Offers  []string       `json:"offers,omitzero" jsonschema:"the engine's operations it offers: definition, references, symbols"`
	Lacks   []string       `json:"lacks,omitzero" jsonschema:"the engine's operations it does not offer"`
}

type (
	symbolParams struct {
		api.Object
		Folder abs.Path `json:"folder"`
		Symbol string   `json:"symbol,omitzero" jsonschema:"a name path, [path:]Name.Name"`
		Path   string   `json:"path,omitzero" jsonschema:"with line and column, the file a name is written in"`
		Line   int      `json:"line,omitzero" jsonschema:"counted from 1"`
		Column int      `json:"column,omitzero" jsonschema:"counted from 1, in UTF-16 units; anywhere in the name, or just after it"`
	}
	symbolsParams struct {
		api.Object
		Folder abs.Path `json:"folder"`
		Path   string   `json:"path,omitzero" jsonschema:"the file to outline"`
		Query  string   `json:"query,omitzero" jsonschema:"text a symbol's name path has in it, in any case"`
	}
	statusParams struct {
		api.Object
		Folder abs.Path `json:"folder"`
		Path   string   `json:"path,omitzero" jsonschema:"a file, or a folder; the whole folder when absent"`
	}
	definitionResult struct {
		api.Object
		Definitions []Location `json:"definitions"`
		Answer      Answer     `json:"answer"`
	}
	referencesResult struct {
		api.Object
		References []Reference `json:"references"`
		Answer     Answer      `json:"answer"`
	}
	symbolsResult struct {
		api.Object
		Symbols []Symbol `json:"symbols"`
		Answer  Answer   `json:"answer"`
	}
	statusResult struct {
		api.Object
		Providers []Provider `json:"providers"`
		Answer    Answer     `json:"answer"`
	}
)

func (c *Code) Methods() []api.Method {
	const (
		answered  = " answer ends the result and says how much of the question was checked. Its state is complete when everything its checked sentence names was done; partial when unchecked lists what was not, each with why; and unavailable, with no rows, when reason says the file's provider does not offer the operation, is not installed, with what to install, or failed to start. Partial and unavailable are results, not errors. provider is the language server that answered. The same call on the same files, open documents included, gives the same answer."
		addressed = " The symbol is addressed by symbol, a name path, or by path, line and column, a place its name is written; not by both. A name path is [path:]Name.Name: the symbol's name after the names of what it is inside, outermost first, joined by dots, such as Language.Request for a method, whether its server nests it under Language or names it (*Language).Request or Language::Request. With a path before the colon, relative to folder, the symbol is looked for in that file's outline. Without one, it is looked for in the outline of every file under folder that has each of its names in its text as a whole word, among everything git doesn't ignore and the open documents, up to 200 files in path order, each read by its own provider. Files past those, and files whose provider can't outline them, are named in unchecked; when that is every file, for one reason, the answer is unavailable. Names match in full and in their case. Symbols with one name path that their provider says are one, where the definition of one leads to another as from a re-export to what it exports, count once. No match is not_found, and lists the symbols that have the name inside something else. Several are a bad_request that lists each as path:line:column, kind and name path, one to a line, and none is picked: address one with its path, or by line and column."
		rows      = " A path is relative to folder, with slashes, or absolute for a file outside it. line and column count from 1, column in UTF-16 units as LSP counts characters. text is the line, without the space around it. Text an editor has not saved counts: a provider is shown each file as its documents hold it, and the line is read from there. Rows are sorted by path, line and column, each once."
		within    = " folder is an absolute path. The provider for a file is the language server language.request finds for it, running for the same root."
	)
	return []api.Method{
		api.Define("code.status", "Say which language servers serve a file or a folder, and what the engine can ask each. With a path to a file, providers has the one that serves it: its name, its state, the root it runs for, and which of the engine's operations it offers and lacks, definition, references and symbols, read from the capabilities it answered initialize with and the requests it registered since. With a path to a folder, or none, providers has one for each language server that serves a file there, among the files git doesn't ignore, sorted by name, with how many it serves; it is started for the first of them in path order, and root is the root for that file. The call starts a provider that isn't running and waits until it is ready or has failed. One that isn't installed is missing, with what to install in message. providers is empty when no language server serves the file, or any file in the folder. answer is partial when the folder holds more files than one listing reads."+answered+within, c.status, api.Repeatable),
		api.Define("code.symbols", "List symbols. With path, the outline of that file: every symbol its provider reports for it, at any depth. With query, the symbols under folder whose name path has query in it, in any case, reaching into the symbol's own name: request and Language.Req both find Language.Request, and Language alone finds the type and not its members. For a query, the outline is read of every file that has each name in query in its text, among everything git doesn't ignore and the open documents, up to 200 files in path order, each by its own provider. Files past those, and files whose provider can't outline them, are named in unchecked. Give one of path and query. Each symbol has its name, its kind, the container it is inside, and where its name is written. container, a dot and name make the name path that code.definition and code.references take. A symbol a server names without an identifier, such as a callback, keeps the server's name and can't be addressed by a name path."+rows+answered+within, c.symbols, api.Repeatable),
		api.Define("code.definition", "Say where a symbol is defined. definitions has each place the provider answers textDocument/definition with for the addressed name, and is empty when the provider knows none. For a symbol addressed by a name path that is where the name path was found, or, for a re-export, what it exports."+addressed+rows+answered+within, c.definition, api.Repeatable),
		api.Define("code.references", "List every place a symbol is used, with its declaration, which is marked. A language server answers for the code it has loaded, and may load a project only once it is shown one of its files. So before the provider is asked, it is shown every file under its root that has the symbol's name in its text as a whole word: the files it serves among everything git doesn't ignore, and the open documents. Then it is asked textDocument/references. For each shown file the answer has no row in, it is asked with textDocument/definition what the name is at each place it is written there. Where that is the symbol, the server answered from a view that leaves the file out, as gopls does for a module outside the workspace or a file built for another system, and the place and the references asked from it are added. complete means all of this was done, and checked counts the files shown, the packages they are in, and the places asked about. A package is the nearest folder holding a file that marks a project for the provider, such as go.mod or package.json. unchecked names the files past the first 200 in path order that have the name; each package that has it outside the provider's root, where the provider can't be shown a file; and, when the provider offers no textDocument/definition, the files the answer has no row in. Complete is about the name. A use written under another name, in a file that never has the symbol's name, as after importing a renaming re-export or a default export, is listed only when the provider had that file's project loaded anyway, and the answer doesn't say whether it had. A use no provider resolves, such as a name built from strings, is never listed."+addressed+rows+answered+within, c.references, api.Repeatable),
	}
}

func (c *Code) definition(ctx context.Context, _ api.Owner, p symbolParams) (definitionResult, error) {
	q := c.ask(ctx, string(p.Folder))
	defer q.done()
	t, because, err := q.target(p)
	switch {
	case err != nil:
		return definitionResult{}, err
	case because != nil:
		return definitionResult{Answer: *because}, nil
	case !t.server.Offers(defines.method, defines.capability):
		return definitionResult{Answer: lacks(t.server, defines)}, nil
	}
	found, err := q.places(t.server, defines.method, t.place, nil)
	if err != nil {
		return definitionResult{}, err
	}
	if t.declared && len(found) == 0 {
		found = []place{t.place}
	}
	slices.SortFunc(found, comparePlaces)
	found = slices.Compact(found)
	result := definitionResult{Definitions: make([]Location, len(found))}
	for i, at := range found {
		result.Definitions[i] = q.location(t.server, at)
	}
	result.Answer = q.answer(t.server.Name(), fmt.Sprintf("%s answered textDocument/definition for %s", t.server.Name(), t.label))
	return result, nil
}

func (c *Code) references(ctx context.Context, _ api.Owner, p symbolParams) (referencesResult, error) {
	q := c.ask(ctx, string(p.Folder))
	defer q.done()
	t, because, err := q.target(p)
	switch {
	case err != nil:
		return referencesResult{}, err
	case because != nil:
		return referencesResult{Answer: *because}, nil
	case !t.server.Offers(refers.method, refers.capability):
		return referencesResult{Answer: lacks(t.server, refers)}, nil
	}
	server := t.server

	// Every file that has the name is one a use can be in.
	found, err := workspace.Mentioning(ctx, q.folder, workspace.Mention{Text: t.name, CaseSensitive: true, WholeWord: true})
	if err != nil {
		return referencesResult{}, err
	}
	files := slices.Concat(found, c.files.Open(q.folder))
	slices.Sort(files)
	var (
		mentions = map[string][]position{}
		inside   []string
		outside  = map[string][]string{}
		packages = map[string]bool{}
	)
	for _, rel := range slices.Compact(files) {
		file := filepath.Join(q.folder, rel)
		if server.Language(file) == "" {
			continue
		}
		if !server.Within(file) {
			if slices.Contains(found, rel) {
				outside[server.Package(file)] = append(outside[server.Package(file)], file)
			}
			continue
		}
		lines, err := q.lines(server, file)
		if err != nil {
			return referencesResult{}, err
		}
		if at := occurrences(lines, t.name); len(at) > 0 {
			mentions[file], inside = at, append(inside, file)
		}
	}
	for dir, files := range outside {
		q.gap(fmt.Sprintf("%s, with %s in the text of %s: %s", q.shown(dir), t.name, count(len(files), "file"), q.list(files)), fmt.Sprintf("it is outside %s, the root %s runs for, so %s can't be shown it", q.shown(server.Root()), server.Name(), server.Name()))
	}
	if len(inside) > showLimit {
		q.gap(fmt.Sprintf("%s from %s on, in path order", count(len(inside)-showLimit, "file"), q.shown(inside[showLimit])), fmt.Sprintf("%d files have %s in their text, and one call shows %s the first %d", len(inside), t.name, server.Name(), showLimit))
		inside = inside[:showLimit]
	}
	if err := server.Show(inside...); err != nil {
		return referencesResult{}, err
	}
	for _, file := range inside {
		packages[server.Package(file)] = true
	}

	including := map[string]any{"context": map[string]bool{"includeDeclaration": true}}
	uses, err := q.places(server, refers.method, t.place, including)
	if err != nil {
		return referencesResult{}, err
	}
	var declared []place
	confirmed := server.Offers(defines.method, defines.capability)
	if confirmed {
		if declared, err = q.places(server, defines.method, t.place, nil); err != nil {
			return referencesResult{}, err
		}
	}
	if t.declared && len(declared) == 0 {
		declared = []place{t.place}
	}

	// A file that has the name and no row is one the answer didn't reach, or
	// one where the name is something else. The provider says which.
	listed := map[string]bool{}
	for _, use := range uses {
		listed[use.file] = true
	}
	asked, quiet, added := 0, 0, 0
	for _, file := range inside {
		if listed[file] || !confirmed {
			continue
		}
		quiet++
		for _, at := range mentions[file] {
			here := place{file: file, at: at}
			if slices.Contains(declared, here) {
				continue
			}
			asked++
			leads, err := q.places(server, defines.method, here, nil)
			if err != nil {
				return referencesResult{}, err
			}
			if !slices.ContainsFunc(leads, func(to place) bool { return slices.Contains(declared, to) }) {
				continue
			}
			from, err := q.places(server, refers.method, here, including)
			if err != nil {
				return referencesResult{}, err
			}
			before := len(uses)
			uses = slices.Concat(uses, []place{here}, from)
			slices.SortFunc(uses, comparePlaces)
			uses = slices.Compact(uses)
			added += len(uses) - before
			break
		}
	}
	if !confirmed {
		for _, file := range inside {
			if !listed[file] {
				quiet++
			}
		}
		if quiet > 0 {
			q.gap(fmt.Sprintf("the places %s is written in the files the answer has no row in (%s)", t.name, count(quiet, "file")), fmt.Sprintf("%s does not offer %s, so it can't say whether they name this symbol", server.Name(), defines.method))
		}
	}

	uses = append(uses, declared...)
	slices.SortFunc(uses, comparePlaces)
	uses = slices.Compact(uses)
	result := referencesResult{References: make([]Reference, len(uses))}
	for i, use := range uses {
		result.References[i] = Reference{Location: q.location(server, use), Declaration: slices.Contains(declared, use)}
	}
	where := "under " + q.shown(server.Root())
	if server.Root() == q.folder {
		where = "in the folder"
	}
	checked := fmt.Sprintf("%s was shown every file %s with %s in its text (%s in %s) before it answered textDocument/references for %s", server.Name(), where, t.name, count(len(inside), "file"), count(len(packages), "package"), t.label)
	if confirmed && quiet > 0 {
		checked += fmt.Sprintf("; where it listed nothing (%s), it was asked with textDocument/definition what the name is at each place it is written (%s), which added %s", count(quiet, "file"), count(asked, "place"), count(added, "row"))
	}
	result.Answer = q.answer(server.Name(), checked)
	return result, nil
}

func (c *Code) symbols(ctx context.Context, _ api.Owner, p symbolsParams) (symbolsResult, error) {
	if (p.Path == "") == (p.Query == "") || p.Path != "" && !filepath.IsLocal(p.Path) {
		return symbolsResult{}, &api.Error{Code: api.CodeBadRequest, Message: "give a path inside the folder to outline a file, or a query to find symbols by name, and not both"}
	}
	q := c.ask(ctx, string(p.Folder))
	defer q.done()

	if p.Path != "" {
		file := filepath.Join(q.folder, p.Path)
		server, err := q.serve(file)
		if because, ok := unavailable(err); ok {
			return symbolsResult{Answer: because}, nil
		}
		if err != nil {
			return symbolsResult{}, err
		}
		if !server.Offers(outlines.method, outlines.capability) {
			return symbolsResult{Answer: lacks(server, outlines)}, nil
		}
		found, err := q.outline(server, file)
		if err != nil {
			return symbolsResult{}, err
		}
		result := symbolsResult{Symbols: make([]Symbol, len(found))}
		for i, s := range found {
			result.Symbols[i] = q.symbolRow(server, s)
		}
		result.Answer = q.answer(server.Name(), fmt.Sprintf("%s listed every symbol it reports in %s (%s)", server.Name(), q.shown(file), count(len(found), "symbol")))
		return result, nil
	}

	query := strings.ToLower(p.Query)
	var looked []workspace.Mention
	for word := range strings.SplitSeq(query, ".") {
		if word == "" {
			return symbolsResult{}, &api.Error{Code: api.CodeBadRequest, Message: fmt.Sprintf("the query %q has a dot with no name beside it; write part of a name path", p.Query)}
		}
		looked = append(looked, workspace.Mention{Text: word})
	}
	// A symbol is found by its own name, not by what it is inside: the query
	// has to reach into the last name of its path.
	read, err := q.scan(looked, func(s symbol) bool {
		if len(s.path) == 0 {
			return false
		}
		full := strings.ToLower(strings.Join(s.path, "."))
		at := strings.LastIndex(full, query)
		return at >= 0 && at+len(query) > len(full)-len(s.path[len(s.path)-1])
	})
	if err != nil {
		return symbolsResult{}, err
	}
	if read.none != nil {
		return symbolsResult{Answer: *read.none}, nil
	}
	result := symbolsResult{Symbols: make([]Symbol, len(read.symbols))}
	for i, s := range read.symbols {
		result.Symbols[i] = q.symbolRow(read.by[s.file], s)
	}
	result.Answer = q.answer("", fmt.Sprintf("the outline was read of every file under the folder with the names in %q in its text, in any case (%s): %d of their symbols have it in their name path", p.Query, count(read.files, "file"), len(read.symbols)))
	return result, nil
}

func (c *Code) status(ctx context.Context, _ api.Owner, p statusParams) (statusResult, error) {
	if p.Path != "" && !filepath.IsLocal(p.Path) {
		return statusResult{}, &api.Error{Code: api.CodeBadRequest, Message: fmt.Sprintf("path is %q; give a path inside the folder", p.Path)}
	}
	q := c.ask(ctx, string(p.Folder))
	defer q.done()
	asked := filepath.Join(q.folder, p.Path)

	provider := func(file string) (Provider, error) {
		server, err := q.serve(file)
		if because, ok := unavailable(err); ok {
			state := language.StateMissing
			if unserved, _ := errors.AsType[*language.UnservedError](err); unserved.State == language.StateFailed {
				state = language.StateFailed
			}
			return Provider{Name: because.Provider, State: state, Message: because.Reason}, nil
		}
		if err != nil {
			return Provider{}, err
		}
		found := Provider{Name: server.Name(), State: language.StateReady, Root: server.Root()}
		for _, op := range operations {
			if server.Offers(op.method, op.capability) {
				found.Offers = append(found.Offers, op.name)
			} else {
				found.Lacks = append(found.Lacks, op.name)
			}
		}
		return found, nil
	}

	result := statusResult{Providers: []Provider{}}
	if info, err := os.Stat(asked); p.Path != "" && (err != nil || !info.IsDir()) {
		if language.Named(asked) == "" {
			result.Answer = q.answer("", "no language server Nyte knows serves "+q.shown(asked))
			return result, nil
		}
		found, err := provider(asked)
		if err != nil {
			return statusResult{}, err
		}
		result.Providers = append(result.Providers, found)
		result.Answer = q.answer(found.Name, fmt.Sprintf("%s serves %s", found.Name, q.shown(asked)))
		return result, nil
	}

	listed, truncated, err := c.files.Listed(ctx, asked)
	if err != nil {
		return statusResult{}, err
	}
	var (
		names  []string
		first  = map[string]string{}
		serves = map[string]int{}
		files  int
	)
	for _, rel := range listed {
		name := language.Named(rel)
		if strings.HasSuffix(rel, "/") {
			continue
		}
		files++
		if name == "" {
			continue
		}
		if serves[name]++; serves[name] == 1 {
			names, first[name] = append(names, name), filepath.Join(asked, rel)
		}
	}
	slices.Sort(names)
	for _, name := range names {
		found, err := provider(first[name])
		if err != nil {
			return statusResult{}, err
		}
		found.Files = serves[name]
		result.Providers = append(result.Providers, found)
	}
	if truncated {
		q.gap(fmt.Sprintf("the files past the first %d paths", len(listed)), "the folder holds more than one listing reads")
	}
	where := "the folder"
	if p.Path != "" {
		where = q.shown(asked)
	}
	result.Answer = q.answer("", fmt.Sprintf("every file in %s that git doesn't ignore (%s) was matched against the language servers Nyte knows: %d serve some", where, count(files, "file"), len(names)))
	return result, nil
}
