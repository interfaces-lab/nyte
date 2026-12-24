package code

import (
	"cmp"
	"context"
	"encoding/json/jsontext"
	"encoding/json/v2"
	"errors"
	"fmt"
	"maps"
	"path/filepath"
	"slices"
	"strings"
	"unicode/utf8"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/modules/language"
	"github.com/interfaces-lab/nyte/server/workspace"
)

const (
	// showLimit is how many files one question shows a server, or reads the
	// outline of. A server takes each as an editor opening it.
	showLimit = 200
	textLimit = 400
	listLimit = 20
)

// operation is one thing the engine asks a provider for, with the LSP request
// that asks it and the capability a server offers the request with.
type operation struct{ name, method, capability string }

var (
	outlines   = operation{"symbols", "textDocument/documentSymbol", "documentSymbolProvider"}
	defines    = operation{"definition", "textDocument/definition", "definitionProvider"}
	refers     = operation{"references", "textDocument/references", "referencesProvider"}
	operations = []operation{defines, refers, outlines}
)

// query is one call's work: the servers it holds, the text it read, and what
// it found it could not check.
type query struct {
	ctx     context.Context
	code    *Code
	folder  string
	roots   []string
	servers []*language.Server
	texts   map[string][]string
	gaps    []Unchecked
}

type (
	place struct {
		file string
		at   position
	}
	symbol struct {
		place
		path []string
		raw  string
		kind int
	}
	target struct {
		place
		server *language.Server
		// name is the word uses of the symbol are written with, and label is
		// what an answer calls it.
		name, label string
		// declared says the place is the symbol's declaration, as it is when a
		// name path found it.
		declared bool
	}
)

func (c *Code) ask(ctx context.Context, folder string) *query {
	q := &query{ctx: ctx, code: c, folder: folder, roots: []string{folder}, texts: map[string][]string{}}
	if resolved, err := filepath.EvalSymlinks(folder); err == nil && resolved != folder {
		q.roots = append(q.roots, resolved)
	}
	return q
}

func (q *query) done() {
	for _, server := range q.servers {
		server.Release()
	}
}

func (q *query) serve(file string) (*language.Server, error) {
	rel, err := filepath.Rel(q.folder, file)
	if err != nil {
		return nil, err
	}
	server, err := q.code.language.Serve(q.ctx, q.folder, rel)
	if err != nil {
		return nil, err
	}
	q.servers = append(q.servers, server)
	return server, nil
}

// unavailable is the answer for a file no server answers for.
func unavailable(err error) (Answer, bool) {
	unserved, ok := errors.AsType[*language.UnservedError](err)
	if !ok {
		return Answer{}, false
	}
	return Answer{State: Unavailable, Provider: unserved.Server, Reason: unserved.Error()}, true
}

// lacks is the answer for an operation a file's server doesn't offer.
func lacks(server *language.Server, op operation) Answer {
	return Answer{State: Unavailable, Provider: server.Name(), Reason: fmt.Sprintf("%s does not offer %s: it has no %s", server.Name(), op.method, op.capability)}
}

// answer ends a result: complete when nothing was left unchecked.
func (q *query) answer(provider, checked string) Answer {
	if len(q.gaps) == 0 {
		return Answer{State: Complete, Provider: provider, Checked: checked}
	}
	slices.SortFunc(q.gaps, func(a, b Unchecked) int { return cmp.Or(cmp.Compare(a.What, b.What), cmp.Compare(a.Why, b.Why)) })
	return Answer{State: Partial, Provider: provider, Checked: checked, Unchecked: slices.Compact(q.gaps)}
}

func (q *query) gap(what, why string) { q.gaps = append(q.gaps, Unchecked{What: what, Why: why}) }

// shown is a file's path as an answer gives it: relative to the folder, with
// slashes, or absolute when it is outside.
func (q *query) shown(file string) string {
	for _, root := range q.roots {
		if rel, err := filepath.Rel(root, file); err == nil && filepath.IsLocal(rel) {
			return filepath.ToSlash(rel)
		}
	}
	return file
}

func (q *query) list(files []string) string {
	names := make([]string, 0, listLimit+1)
	for _, file := range files[:min(len(files), listLimit)] {
		names = append(names, q.shown(file))
	}
	if more := len(files) - listLimit; more > 0 {
		names = append(names, fmt.Sprintf("%d more", more))
	}
	return strings.Join(names, ", ")
}

func (q *query) lines(server *language.Server, file string) ([]string, error) {
	if lines, ok := q.texts[file]; ok {
		return lines, nil
	}
	text, err := server.Text(file)
	if err != nil {
		return nil, err
	}
	lines := strings.Split(text, "\n")
	q.texts[file] = lines
	return lines, nil
}

func (q *query) location(server *language.Server, at place) Location {
	row := Location{Path: q.shown(at.file), Line: at.at.Line + 1, Column: at.at.Character + 1}
	if lines, err := q.lines(server, at.file); err == nil && at.at.Line < len(lines) {
		row.Text = strings.TrimSpace(lines[at.at.Line])
		if cut := textLimit; len(row.Text) > cut {
			for cut > 0 && !utf8.RuneStart(row.Text[cut]) {
				cut--
			}
			row.Text = row.Text[:cut]
		}
	}
	return row
}

func comparePlaces(a, b place) int {
	return cmp.Or(cmp.Compare(a.file, b.file), cmp.Compare(a.at.Line, b.at.Line), cmp.Compare(a.at.Character, b.at.Character))
}

// places asks a server a request that answers with locations, as
// textDocument/definition and textDocument/references do.
func (q *query) places(server *language.Server, method string, at place, more map[string]any) ([]place, error) {
	params := map[string]any{"textDocument": map[string]string{"uri": language.URI(at.file)}, "position": at.at}
	maps.Copy(params, more)
	answer, err := server.Request(q.ctx, method, params)
	if err != nil {
		return nil, err
	}
	type span struct {
		Start position `json:"start"`
	}
	type location struct {
		URI                  string `json:"uri"`
		Range                *span  `json:"range"`
		TargetURI            string `json:"targetUri"`
		TargetRange          *span  `json:"targetRange"`
		TargetSelectionRange *span  `json:"targetSelectionRange"`
	}
	var found []location
	switch answer.Kind() {
	case 'n', 0:
	case '[':
		err = json.Unmarshal(answer, &found)
	default:
		found = make([]location, 1)
		err = json.Unmarshal(answer, &found[0])
	}
	if err != nil {
		return nil, fmt.Errorf("%s answered %s with what isn't a location: %w", server.Name(), method, err)
	}
	var places []place
	for _, each := range found {
		uri, span := each.URI, each.Range
		if uri == "" {
			uri, span = each.TargetURI, cmp.Or(each.TargetSelectionRange, each.TargetRange)
		}
		file, ok := language.Path(uri)
		if !ok || span == nil {
			continue
		}
		// A server may name a file by where the folder's links lead.
		for _, root := range q.roots[1:] {
			if rel, err := filepath.Rel(root, file); err == nil && filepath.IsLocal(rel) {
				file = filepath.Join(q.folder, rel)
			}
		}
		places = append(places, place{file: file, at: span.Start})
	}
	return places, nil
}

// outline asks a server for the symbols of a file it was shown, each with the
// names that lead to it.
func (q *query) outline(server *language.Server, file string) ([]symbol, error) {
	answer, err := server.Request(q.ctx, outlines.method, map[string]any{"textDocument": map[string]string{"uri": language.URI(file)}})
	if err != nil {
		return nil, err
	}
	type span struct {
		Start position `json:"start"`
	}
	// A server answers with symbols that hold their children, or with a flat
	// list where each names its container.
	type documentSymbol struct {
		Name           string `json:"name"`
		Kind           int    `json:"kind"`
		ContainerName  string `json:"containerName"`
		Range          *span  `json:"range"`
		SelectionRange *span  `json:"selectionRange"`
		Location       *struct {
			Range span `json:"range"`
		} `json:"location"`
		Children []jsontext.Value `json:"children"`
	}
	var (
		found []symbol
		walk  func(raw jsontext.Value, container []string) error
	)
	walk = func(raw jsontext.Value, container []string) error {
		var s documentSymbol
		if err := json.Unmarshal(raw, &s); err != nil {
			return err
		}
		at := cmp.Or(s.SelectionRange, s.Range)
		if s.Location != nil {
			at = &s.Location.Range
		}
		if at == nil {
			return fmt.Errorf("the symbol %q has no range", s.Name)
		}
		path := slices.Concat(container, parts(s.ContainerName), parts(s.Name))
		found = append(found, symbol{file: file, at: at.Start, path: path, raw: s.Name, kind: s.Kind})
		for _, child := range s.Children {
			if err := walk(child, path); err != nil {
				return err
			}
		}
		return nil
	}
	var top []jsontext.Value
	if answer.Kind() == '[' {
		err = json.Unmarshal(answer, &top)
	}
	for _, raw := range top {
		if err == nil {
			err = walk(raw, nil)
		}
	}
	if err != nil {
		return nil, fmt.Errorf("%s answered %s with what isn't a list of symbols: %w", server.Name(), outlines.method, err)
	}
	slices.SortStableFunc(found, func(a, b symbol) int { return comparePlaces(a.place, b.place) })
	return found, nil
}

func (q *query) symbolRow(server *language.Server, s symbol) Symbol {
	row := Symbol{Location: q.location(server, s.place), Name: s.raw, Kind: kindName(s.kind)}
	if n := len(s.path); n > 0 && len(parts(s.raw)) > 0 {
		row.Name, row.Container = s.path[n-1], strings.Join(s.path[:n-1], ".")
	} else {
		row.Container = strings.Join(s.path, ".")
	}
	return row
}

// scanned is what reading the outlines of many files found.
type scanned struct {
	symbols []symbol
	// by is the server that read each file a symbol is in.
	by map[string]*language.Server
	// files is how many files had their outline read.
	files int
	// none is the answer when no file could be read, all for one reason.
	none *Answer
}

// scan reads the outline of every file under the folder whose text has
// all that is looked for, each with the server that serves it, and answers
// with the symbols keep takes. A document an editor has open is read whatever
// its file has. What could not be read is left in the query's gaps.
func (q *query) scan(looked []workspace.Mention, keep func(symbol) bool) (scanned, error) {
	var files []string
	for i, each := range looked {
		found, err := workspace.Mentioning(q.ctx, q.folder, each)
		if err != nil {
			return scanned{}, err
		}
		if i > 0 {
			found = slices.DeleteFunc(found, func(file string) bool { _, has := slices.BinarySearch(files, file); return !has })
		}
		files = found
	}
	files = append(files, q.code.files.Open(q.folder)...)
	slices.Sort(files)
	files = slices.DeleteFunc(slices.Compact(files), func(file string) bool { return language.Named(file) == "" })
	for i := range files {
		files[i] = filepath.Join(q.folder, files[i])
	}
	if len(files) > showLimit {
		q.gap(fmt.Sprintf("%s from %s on, in path order", count(len(files)-showLimit, "file"), q.shown(files[showLimit])), fmt.Sprintf("%d files have the names looked for in their text, and one call reads the first %d", len(files), showLimit))
		files = files[:showLimit]
	}

	var (
		result  = scanned{by: map[string]*language.Server{}}
		readers []*language.Server
		unread  = map[string][]string{}
		reasons = map[string]Answer{}
	)
	for _, file := range files {
		row := language.Named(file)
		if _, ok := reasons[row]; ok {
			unread[row] = append(unread[row], file)
			continue
		}
		at := slices.IndexFunc(readers, func(s *language.Server) bool { return s.Language(file) != "" && s.Within(file) })
		var (
			server *language.Server
			err    error
		)
		if at >= 0 {
			server = readers[at]
			err = server.Show(file)
		} else if server, err = q.serve(file); err == nil {
			readers = append(readers, server)
		}
		if because, ok := unavailable(err); ok {
			reasons[row], unread[row] = because, append(unread[row], file)
			continue
		}
		if err != nil {
			return scanned{}, err
		}
		if !server.Offers(outlines.method, outlines.capability) {
			reasons[row], unread[row] = lacks(server, outlines), append(unread[row], file)
			continue
		}
		outline, err := q.outline(server, file)
		if err != nil {
			return scanned{}, err
		}
		result.files++
		for _, s := range outline {
			if keep(s) {
				result.symbols = append(result.symbols, s)
				result.by[file] = server
			}
		}
	}
	for row, files := range unread {
		q.gap(fmt.Sprintf("%s that %s serves: %s", count(len(files), "file"), row, q.list(files)), reasons[row].Reason)
	}
	if result.files == 0 && len(reasons) == 1 && len(q.gaps) == 1 {
		for _, because := range reasons {
			result.none = &because
		}
	}
	return result, nil
}

// describe lists symbols as an error does: where each is, what kind it is,
// and its name path.
func (q *query) describe(symbols []symbol) string {
	lines := make([]string, 0, listLimit+1)
	for _, s := range symbols[:min(len(symbols), listLimit)] {
		lines = append(lines, fmt.Sprintf("%s:%d:%d %s %s", q.shown(s.file), s.at.Line+1, s.at.Character+1, kindName(s.kind), strings.Join(s.path, ".")))
	}
	if more := len(symbols) - listLimit; more > 0 {
		lines = append(lines, fmt.Sprintf("and %d more", more))
	}
	return strings.Join(lines, "\n")
}

func (q *query) unread() string {
	if len(q.gaps) == 0 {
		return ""
	}
	notes := make([]string, len(q.gaps))
	for i, gap := range q.gaps {
		notes[i] = gap.What + " (" + gap.Why + ")"
	}
	slices.Sort(notes)
	return "\nNot read: " + strings.Join(notes, "; ")
}

// target finds the one symbol a call addresses. It answers with an Answer in
// place of a target when no provider can find it.
func (q *query) target(p symbolParams) (*target, *Answer, error) {
	cursor := p.Path != "" || p.Line != 0 || p.Column != 0
	switch {
	case p.Symbol == "" && !cursor, p.Symbol != "" && cursor:
		return nil, nil, &api.Error{Code: api.CodeBadRequest, Message: "address the symbol by symbol, a name path, or by path, line and column, and not by both"}
	case cursor && (!filepath.IsLocal(p.Path) || p.Line < 1 || p.Column < 1):
		return nil, nil, &api.Error{Code: api.CodeBadRequest, Message: "give a path inside the folder, and a line and a column counted from 1"}
	case cursor:
		file, at := filepath.Join(q.folder, p.Path), position{Line: p.Line - 1, Character: p.Column - 1}
		server, err := q.serve(file)
		if because, ok := unavailable(err); ok {
			return nil, &because, nil
		}
		if err != nil {
			return nil, nil, err
		}
		lines, err := q.lines(server, file)
		if err != nil {
			return nil, nil, err
		}
		where := fmt.Sprintf("%s:%d:%d", q.shown(file), p.Line, p.Column)
		if at.Line >= len(lines) {
			return nil, nil, &api.Error{Code: api.CodeBadRequest, Message: fmt.Sprintf("%s has %s, so nothing is at %s", q.shown(file), count(len(lines), "line"), where)}
		}
		name := wordAt(lines[at.Line], at.Character)
		if name == "" {
			return nil, nil, &api.Error{Code: api.CodeBadRequest, Message: "no name is at " + where}
		}
		return &target{file: file, at: at, server: server, name: name, label: name + " at " + where}, nil, nil
	}

	path, name := "", p.Symbol
	if at := strings.LastIndexByte(p.Symbol, ':'); at >= 0 {
		path, name = p.Symbol[:at], p.Symbol[at+1:]
	}
	want := strings.Split(name, ".")
	if slices.Contains(want, "") || path != "" && !filepath.IsLocal(path) || path == "" && strings.Contains(p.Symbol, ":") {
		return nil, nil, &api.Error{Code: api.CodeBadRequest, Message: fmt.Sprintf("%q is not a name path: write [path:]Name.Name, with a path inside the folder", p.Symbol)}
	}
	last := want[len(want)-1]
	matches := func(s symbol) bool { return slices.Equal(s.path, want) }
	near := func(s symbol) bool { return len(s.path) > 0 && s.path[len(s.path)-1] == last }

	var (
		found  []symbol
		by     = map[string]*language.Server{}
		within string
	)
	if path != "" {
		file := filepath.Join(q.folder, path)
		server, err := q.serve(file)
		if because, ok := unavailable(err); ok {
			return nil, &because, nil
		}
		if err != nil {
			return nil, nil, err
		}
		if !server.Offers(outlines.method, outlines.capability) {
			because := lacks(server, outlines)
			because.Reason += ", which finds a symbol by its name; address it by path, line and column"
			return nil, &because, nil
		}
		if found, err = q.outline(server, file); err != nil {
			return nil, nil, err
		}
		by[file], within = server, filepath.ToSlash(path)
	} else {
		looked := make([]workspace.Mention, len(want))
		for i, word := range want {
			looked[i] = workspace.Mention{Text: word, CaseSensitive: true, WholeWord: true}
		}
		read, err := q.scan(looked, near)
		if err != nil {
			return nil, nil, err
		}
		if read.none != nil {
			return nil, read.none, nil
		}
		found, by = read.symbols, read.by
		within = fmt.Sprintf("the outline of any file under the folder with its names in its text (%s)", count(read.files, "file"))
	}

	exact := slices.DeleteFunc(slices.Clone(found), func(s symbol) bool { return !matches(s) })
	if len(exact) > 1 {
		var err error
		if exact, err = q.distinct(exact, by); err != nil {
			return nil, nil, err
		}
	}
	switch len(exact) {
	case 0:
		message := fmt.Sprintf("no symbol is named %s in %s", name, within)
		if inside := slices.DeleteFunc(found, func(s symbol) bool { return !near(s) }); len(inside) > 0 {
			message += fmt.Sprintf(". Named %s inside something else:\n%s", last, q.describe(inside))
		}
		return nil, nil, &api.Error{Code: api.CodeNotFound, Message: message + q.unread()}
	case 1:
	default:
		return nil, nil, &api.Error{Code: api.CodeBadRequest, Message: fmt.Sprintf("%s names %d symbols; address one with its file before the name, as path:%s, or by path, line and column:\n%s%s", name, len(exact), name, q.describe(exact), q.unread())}
	}

	one := exact[0]
	server := by[one.file]
	// A scan reads a file with whichever server of its kind is at hand. The
	// symbol is then asked about as if it had been addressed with its file.
	if path == "" {
		var err error
		if server, err = q.serve(one.file); err != nil {
			return nil, nil, err
		}
	}
	return &target{place: one.place, server: server, name: last, label: name, declared: true}, nil, nil
}

// distinct drops, from symbols with one name path, those their provider says
// are another of them under the same name: where the definition of one leads
// to another, as from a re-export to what it exports or between the
// signatures of an overloaded function, they are one symbol, and the one led
// to stands for it.
func (q *query) distinct(symbols []symbol, by map[string]*language.Server) ([]symbol, error) {
	same := make([]int, len(symbols))
	led := make([]bool, len(symbols))
	for i := range symbols {
		same[i] = i
	}
	for i, s := range symbols {
		server := by[s.file]
		if !server.Offers(defines.method, defines.capability) {
			continue
		}
		leads, err := q.places(server, defines.method, s.place, nil)
		if err != nil {
			return nil, err
		}
		for j, other := range symbols {
			if j == i || !slices.Contains(leads, other.place) {
				continue
			}
			led[j] = true
			from, to := same[i], same[j]
			for k := range same {
				if same[k] == from {
					same[k] = to
				}
			}
		}
	}
	var distinct []symbol
	for group := range symbols {
		first := -1
		for k := range symbols {
			if same[k] == group && (first < 0 || led[k] && !led[first]) {
				first = k
			}
		}
		if first >= 0 {
			distinct = append(distinct, symbols[first])
		}
	}
	slices.SortFunc(distinct, func(a, b symbol) int { return comparePlaces(a.place, b.place) })
	return distinct, nil
}

// loaded is what a server was shown so that it answers for every project a
// symbol could be used in: the files, in path order, where the symbol's name
// is written in each, and how many packages they are in.
type loaded struct {
	files    []string
	mentions map[string][]position
	packages int
}

// load shows a symbol's server every file under its root that has the
// symbol's name in its text as a whole word, on disk or in an open document,
// among the files it serves. A server that answers only for the projects it
// has loaded then answers for each one that could use the symbol. What it
// could not be shown is left in the query's gaps.
func (q *query) load(t *target) (loaded, error) {
	server := t.server
	found, err := workspace.Mentioning(q.ctx, q.folder, workspace.Mention{Text: t.name, CaseSensitive: true, WholeWord: true})
	if err != nil {
		return loaded{}, err
	}
	files := slices.Concat(found, q.code.files.Open(q.folder))
	slices.Sort(files)
	var (
		shown    = loaded{mentions: map[string][]position{}}
		outside  = map[string][]string{}
		packages = map[string]bool{}
	)
	for _, rel := range slices.Compact(files) {
		file := filepath.Join(q.folder, rel)
		if server.Language(file) == "" {
			continue
		}
		if !server.Within(file) {
			if _, onDisk := slices.BinarySearch(found, rel); onDisk {
				outside[server.Package(file)] = append(outside[server.Package(file)], file)
			}
			continue
		}
		lines, err := q.lines(server, file)
		if err != nil {
			return loaded{}, err
		}
		if at := occurrences(lines, t.name); len(at) > 0 {
			shown.mentions[file], shown.files = at, append(shown.files, file)
		}
	}
	for dir, files := range outside {
		q.gap(fmt.Sprintf("%s, with %s in the text of %s: %s", q.shown(dir), t.name, count(len(files), "file"), q.list(files)), fmt.Sprintf("it is outside %s, the root %s runs for, so %s can't be shown it", q.shown(server.Root()), server.Name(), server.Name()))
	}
	if len(shown.files) > showLimit {
		q.gap(fmt.Sprintf("%s from %s on, in path order", count(len(shown.files)-showLimit, "file"), q.shown(shown.files[showLimit])), fmt.Sprintf("%d files have %s in their text, and one call shows %s the first %d", len(shown.files), t.name, server.Name(), showLimit))
		shown.files = shown.files[:showLimit]
	}
	if err := server.Show(shown.files...); err != nil {
		return loaded{}, err
	}
	for _, file := range shown.files {
		packages[server.Package(file)] = true
	}
	shown.packages = len(packages)
	return shown, nil
}
