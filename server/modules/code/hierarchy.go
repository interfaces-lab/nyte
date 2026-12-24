package code

import (
	"cmp"
	"context"
	"encoding/json/jsontext"
	"encoding/json/v2"
	"fmt"
	"path/filepath"
	"slices"
	"strings"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/modules/language"
)

// A hierarchy is asked in two steps: the request an operation names here
// prepares the items the symbol at a place is, and a second request lists
// what an item leads to.
var (
	implements = operation{"implementations", "textDocument/implementation", "implementationProvider"}
	calledBy   = operation{"callers", "textDocument/prepareCallHierarchy", "callHierarchyProvider"}
	calls      = operation{"callees", "textDocument/prepareCallHierarchy", "callHierarchyProvider"}
	above      = operation{"supertypes", "textDocument/prepareTypeHierarchy", "typeHierarchyProvider"}
	below      = operation{"subtypes", "textDocument/prepareTypeHierarchy", "typeHierarchyProvider"}
)

// What the descriptions of the methods here share.
const (
	// related says what complete means for a question about what a symbol's
	// type is to other types.
	related = " What was checked depends on how the provider loads code. One that loads its root when it starts, as gopls does, compares the symbol with every type in the packages it has loaded, whether they name the symbol or not. It has loaded more once it was asked about a file it had left out and could load, so it is first asked about every file in the symbol's language under its root, up to 1000, and its answer is then the same whatever it was asked before. It stays known to have loaded a file it answered about until the file, or one that marks a project, changes on disk. checked says how many of those files it has loaded, and complete means all of them. The files it refuses, such as a Go file built for another system, are named in unchecked: a type declared only there is not listed. So is a file an editor has open that the provider was not known to have loaded before, since a file it is shown is one it may load another way. A provider that answers for the projects of the files it is shown, as the TypeScript servers do, is brought to load the files that have the symbol's name as code.references brings it to, and checked and unchecked say what they say there. It is asked from the symbol, and from the first use in each file it knows from another view of the code. Such a provider finds what is written with the name: a class or an interface that extends or implements it, and an object, a class or a function written where the type is declared to be expected. Where its language lets a value fit a type without naming it, the answer is never complete, and unchecked says what the provider does not list: for the TypeScript servers, what fits the type without naming it."
	// local and wide say which rows a method lists, by one rule for the five:
	// what rests on the symbol is listed in the folder's own files, and what
	// the symbol rests on is listed wherever it is.
	local = " Which rows are listed is one rule for the hierarchy methods. What rests on a symbol, its implementations, its subtypes and its callers, is listed in the folder's own files: those under folder that git does not ignore. A row in any other file, outside folder as in a standard library or the module cache, or in a file git ignores in it as under node_modules, is counted in outside and not listed: such rows can be hundreds, and are not the folder's to change. With the param outside they are listed too, after the folder's own, each group sorted as rows are. outside is the same count with the param and without. What a symbol rests on, its supertypes and its callees, is listed wherever it is declared."
	wide  = " Which rows are listed is one rule for the hierarchy methods. What a symbol rests on, its supertypes and its callees, is listed wherever it is declared, since that is often outside folder, as io.Closer is for a type that closes, and is what was asked. The rows in the folder's own files, those under folder that git does not ignore, come first, then the others, each group sorted as rows are, and outside counts the others. What rests on a symbol, its implementations, its subtypes and its callers, is listed in the folder's own files and counted in outside elsewhere."
	// titles says how a row that is a symbol is named.
	titles = " A row is a symbol as code.symbols lists one: name, kind and container are read from the outline of the row's file, where a symbol's name is written at the row's place. Where none is, as at an object written where a type is expected, name and kind are what the provider gave, kind symbol when it gave none, and container is the name path of the symbol the place is inside."
)

const (
	incoming = "callHierarchy/incomingCalls"
	outgoing = "callHierarchy/outgoingCalls"
	// signed asks what call is being written at a place. A provider answers
	// it after the characters it says begin one.
	signed = "textDocument/signatureHelp"
)

// Call is a place a symbol is called from, with the function the call is in.
type Call struct {
	Location
	Name      string `json:"name" jsonschema:"the function the call is in, as its file's outline names it; where the call is in none, what the provider names instead, such as the file or the package"`
	Kind      string `json:"kind" jsonschema:"that function's kind, as a symbol's"`
	Container string `json:"container,omitzero" jsonschema:"the names of what that function is inside, outermost first, joined by dots; with name it is the name path that addresses the function in path"`
}

type (
	// restingParams address a symbol for a question about what rests on it.
	restingParams struct {
		symbolParams
		Outside bool `json:"outside,omitzero" jsonschema:"list the rows in files that are not the folder's own too, after the folder's own"`
	}
	implementationsResult struct {
		api.Object
		Implementations []Symbol `json:"implementations"`
		Outside         int      `json:"outside,omitzero" jsonschema:"how many implementations are in files that are not the folder's own: outside folder, or ignored by git in it. They are listed, last, only when the param outside is set"`
		Answer          Answer   `json:"answer"`
	}
	callersResult struct {
		api.Object
		Callers []Call `json:"callers" jsonschema:"one for each call, sorted by where the call is written"`
		Outside int    `json:"outside,omitzero" jsonschema:"how many calls are in files that are not the folder's own: outside folder, or ignored by git in it. They are listed, last, only when the param outside is set"`
		Answer  Answer `json:"answer"`
	}
	calleesResult struct {
		api.Object
		Callees []Symbol `json:"callees" jsonschema:"one for each function called, where it is declared"`
		Outside int      `json:"outside,omitzero" jsonschema:"how many of the callees are in files that are not the folder's own: outside folder, or ignored by git in it. They are the last rows"`
		Answer  Answer   `json:"answer"`
	}
	supertypesResult struct {
		api.Object
		Supertypes []Symbol `json:"supertypes"`
		Outside    int      `json:"outside,omitzero" jsonschema:"how many of the supertypes are in files that are not the folder's own: outside folder, or ignored by git in it. They are the last rows"`
		Answer     Answer   `json:"answer"`
	}
	subtypesResult struct {
		api.Object
		Subtypes []Symbol `json:"subtypes"`
		Outside  int      `json:"outside,omitzero" jsonschema:"how many subtypes are in files that are not the folder's own: outside folder, or ignored by git in it. They are listed, last, only when the param outside is set"`
		Answer   Answer   `json:"answer"`
	}
)

// item is a symbol as a provider's hierarchy names it: where its name is
// written, what the provider calls it, and the item as the provider wrote it,
// which a request about it sends back. sites is where the calls between it
// and the symbol asked about are written.
type item struct {
	place
	name  string
	kind  int
	raw   jsontext.Value
	sites []position
}

// items asks a server a request of a hierarchy. It answers with items, or
// with calls that each hold an item under from or to beside the places of
// the calls.
func (q *query) items(server *language.Server, method string, params any) ([]item, error) {
	answer, err := server.Request(q.ctx, method, params)
	if err != nil {
		return nil, err
	}
	type span struct {
		Start position `json:"start"`
	}
	var (
		rows  []jsontext.Value
		found []item
	)
	if answer.Kind() == '[' {
		err = json.Unmarshal(answer, &rows)
	}
	for _, raw := range rows {
		var (
			call struct {
				From       jsontext.Value `json:"from"`
				To         jsontext.Value `json:"to"`
				FromRanges []span         `json:"fromRanges"`
			}
			named struct {
				Name           string `json:"name"`
				Kind           int    `json:"kind"`
				URI            string `json:"uri"`
				SelectionRange *span  `json:"selectionRange"`
			}
		)
		if err == nil {
			err = json.Unmarshal(raw, &call)
		}
		for _, held := range []jsontext.Value{call.From, call.To} {
			if len(held) > 0 {
				raw = held
			}
		}
		if err == nil {
			err = json.Unmarshal(raw, &named)
		}
		file, ok := q.file(named.URI)
		if err != nil || !ok || named.SelectionRange == nil {
			continue
		}
		each := item{file: file, at: named.SelectionRange.Start, name: named.Name, kind: named.Kind, raw: raw}
		for _, site := range call.FromRanges {
			each.sites = append(each.sites, site.Start)
		}
		found = append(found, each)
	}
	if err != nil {
		return nil, fmt.Errorf("%s answered %s with what isn't a list of items: %w", server.Name(), method, err)
	}
	return found, nil
}

// prepared asks a server for the items of a hierarchy that the symbol at a
// place is. An Answer in their place says the server has none there, in its
// words when it gave any.
func (q *query) prepared(server *language.Server, op operation, at place) ([]item, *Answer, error) {
	var found []item
	err := q.askShowingOnRefusal(server, at.file, func() (err error) {
		found, err = q.items(server, op.method, map[string]any{"textDocument": map[string]string{"uri": language.URI(at.file)}, "position": at.at})
		return err
	})
	switch {
	case refused(err):
		return nil, new(q.unavailable(server.Name(), firstLine(err.Error()))), nil
	case err == nil && len(found) == 0:
		return nil, new(q.unavailable(server.Name(), fmt.Sprintf("%s answers %s with nothing at %s:%d:%d", server.Name(), op.method, q.rel(at.file), at.at.Line+1, at.at.Character+1))), nil
	}
	return found, nil, err
}

// byPath orders places as an answer's rows are: by the path a row gives,
// which is absolute for a file outside the folder, then by line and column.
func (q *query) byPath(a, b place) int {
	return cmp.Or(cmp.Compare(q.rel(a.file), q.rel(b.file)), comparePlaces(place{at: a.at}, place{at: b.at}))
}

// folded puts what a hierarchy found in the order an answer lists it in, each
// place once: what is in the folder's own files, by path, line and column,
// and then the rest, in that order too. It answers with how many are of the
// rest.
func folded[T any](q *query, found []T, at func(T) place) ([]T, int, error) {
	slices.SortStableFunc(found, func(a, b T) int { return q.byPath(at(a), at(b)) })
	found = slices.CompactFunc(found, func(a, b T) bool { return at(a) == at(b) })
	var files []string
	for _, each := range found {
		if file := at(each).file; len(files) == 0 || files[len(files)-1] != file {
			files = append(files, file)
		}
	}
	// A file the workspace lists under the folder is one git does not
	// ignore. Git is asked about the others the folder has, one at a time.
	listed, _, err := q.code.files.Listed(q.ctx, q.folder)
	if err != nil {
		return nil, 0, err
	}
	own := make([]bool, len(files))
	err = each(len(files), func(i int) (err error) {
		if _, own[i] = slices.BinarySearch(listed, q.rel(files[i])); !own[i] {
			own[i], err = q.ours(files[i])
		}
		return err
	})
	var ours, rest []T
	for i := range found {
		if own[slices.Index(files, at(found[i]).file)] {
			ours = append(ours, found[i])
		} else {
			rest = append(rest, found[i])
		}
	}
	return append(ours, rest...), len(rest), err
}

// holds says a symbol's text, its body included, has a position in it.
func (s symbol) holds(at position) bool {
	return comparePlaces(place{at: s.start}, place{at: at}) <= 0 && comparePlaces(place{at: at}, place{at: s.end}) <= 0
}

// outlined reads the outline of each file a row is in, to name the row as
// code.symbols does. A file its server gives no outline for has none: one
// outside the root of a server that reads only what it is shown, or one the
// server refuses.
func (q *query) outlined(server *language.Server, files []string) (map[string][]symbol, error) {
	files = slices.Clone(files)
	slices.Sort(files)
	files = slices.DeleteFunc(slices.Compact(files), func(file string) bool {
		return !server.Offers(outlines.method, outlines.capability) || !server.Within(file) && !server.LoadsRoot()
	})
	if !server.LoadsRoot() {
		if err := server.Show(files...); err != nil {
			return nil, err
		}
	}
	read := make([][]symbol, len(files))
	err := each(len(files), func(i int) error {
		ask := func() (err error) {
			read[i], err = q.outline(server, files[i])
			return err
		}
		// A file outside the root can't be shown when the server refuses.
		var err error
		if server.Within(files[i]) {
			err = q.askShowingOnRefusal(server, files[i], ask)
		} else {
			err = ask()
		}
		if refused(err) {
			return nil
		}
		return err
	})
	found := map[string][]symbol{}
	for i, file := range files {
		found[file] = read[i]
	}
	return found, err
}

// titled is the row for what a provider lists at a place: the symbol whose
// name its file's outline has there. Where the outline has none, as at an
// object written where a type is expected, or at the start of a file that
// calls from outside any function, the row keeps what the provider called
// it, inside the innermost symbol that holds the place.
func (q *query) titled(server *language.Server, outlines map[string][]symbol, at item) Symbol {
	var inside *symbol
	for i, s := range outlines[at.file] {
		if s.place == at.place {
			return q.symbolRow(server, s)
		}
		if s.holds(at.at) && (inside == nil || comparePlaces(place{at: inside.start}, place{at: s.start}) <= 0) {
			inside = &outlines[at.file][i]
		}
	}
	row := Symbol{Location: q.location(server, at.place), Name: at.name, Kind: kindName(at.kind)}
	if inside != nil {
		row.Container = strings.Join(inside.path, ".")
	}
	return row
}

// reach brings a symbol's server to load the code that can hold an answer
// about what the symbol's type is to other types, and answers with the
// places to ask from and a count of what was loaded.
//
// A server that answers for the projects of the files it is shown is shown
// the files that have the symbol's name, as for its uses: it finds what
// implements a type where the type is named. It is asked from the symbol,
// and from the first use in each file it knows from another view of the code.
//
// A server that loads its root answers from all it has loaded, which is more
// after it was asked about a file it had left out and could load. So it is
// asked about every file in the symbol's language under its root first:
// what it has loaded is then the same whatever it was asked before. The
// files it refuses are ones it has not loaded, and are left in the gaps.
func (q *query) reach(t *target) ([]place, string, error) {
	server := t.server
	if !server.LoadsRoot() {
		found, err := q.uses(t)
		from := []place{t.place}
		for _, use := range found.apart {
			if use.file != from[len(from)-1].file {
				from = append(from, use)
			}
		}
		return from, found.checked, err
	}

	listed, truncated, err := q.code.files.Listed(q.ctx, q.folder)
	if err != nil {
		return nil, "", err
	}
	if truncated {
		q.gap(fmt.Sprintf("files past the first %d paths", len(listed)), "more than one listing reads")
	}
	listed = slices.Concat(listed, q.code.files.Open(q.folder))
	slices.Sort(listed)
	var (
		files   []string
		outside = map[string][]string{}
	)
	for _, rel := range slices.Compact(listed) {
		file := filepath.Join(q.folder, rel)
		switch {
		case server.Language(file) != server.Language(t.file):
		case !server.Within(file):
			outside[server.Package(file)] = append(outside[server.Package(file)], file)
		default:
			files = append(files, file)
		}
	}
	q.skipOutsideRoot(server, outside)
	if len(files) > askLimit {
		q.skipFiles("", files[askLimit:], fmt.Sprintf("over the %d files a call takes up with %s", askLimit, server.Name()))
		files = files[:askLimit]
	}
	if !server.Offers(defines.method, defines.capability) {
		q.gap("files "+server.Name()+" has not loaded", fmt.Sprintf("%s has no %s to ask with", server.Name(), defines.capability), files...)
		return []place{t.place}, count(len(files), "file"), nil
	}
	// A file it is shown, by an editor, is one it may have loaded another
	// way: its answer about the file doesn't say the code it loaded at the
	// start has it.
	refuses, shown := make([]bool, len(files)), make([]bool, len(files))
	err = each(len(files), func(i int) error {
		if server.Loaded(files[i]) {
			return nil
		}
		if shown[i] = server.Shows(files[i]); shown[i] {
			return nil
		}
		_, err := q.places(server, defines.method, place{file: files[i]}, nil)
		switch {
		case refused(err):
			refuses[i] = true
			return nil
		case err == nil:
			server.Answered(files[i])
		}
		return err
	})
	var unloaded, unsure []string
	for i, file := range files {
		switch {
		case refuses[i]:
			unloaded = append(unloaded, file)
		case shown[i]:
			unsure = append(unsure, file)
		}
	}
	if len(unloaded) > 0 {
		q.skipFiles("", unloaded, "not loaded by "+server.Name())
	}
	if len(unsure) > 0 {
		q.skipFiles("", unsure, fmt.Sprintf("shown to %s, which may then load code another way", server.Name()))
	}
	return []place{t.place}, fmt.Sprintf("%s has loaded %d of %s", server.Name(), len(files)-len(unloaded)-len(unsure), count(len(files), "file")), err
}

func (c *Code) implementations(ctx context.Context, _ api.Owner, p restingParams) (implementationsResult, error) {
	q := c.ask(ctx, string(p.Folder))
	defer q.done()
	t, err := q.target(p.symbolParams)
	if because, ok := unavailableAnswer(err); ok {
		return implementationsResult{Answer: because}, nil
	}
	switch {
	case err != nil:
		return implementationsResult{}, err
	case !t.server.Offers(implements.method, implements.capability):
		return implementationsResult{Answer: q.lacks(t.server, implements)}, nil
	case !t.server.LoadsRoot() && !t.server.Offers(refers.method, refers.capability):
		return implementationsResult{Answer: q.lacks(t.server, refers)}, nil
	}
	server := t.server
	from, checked, err := q.reach(t)
	if err != nil {
		return implementationsResult{}, err
	}
	var found []item
	for i, at := range from {
		var places []place
		err := q.askShowingOnRefusal(server, at.file, func() (err error) {
			places, err = q.places(server, implements.method, at, nil)
			return err
		})
		switch {
		case refused(err) && i == 0:
			return implementationsResult{Answer: q.unavailable(server.Name(), firstLine(err.Error()))}, nil
		case refused(err):
			q.gap("what "+q.rel(at.file)+" is loaded with", firstLine(err.Error()))
		case err != nil:
			return implementationsResult{}, err
		}
		for _, at := range places {
			found = append(found, item{place: at})
		}
	}
	if left := server.Misses(implements.method); left != "" {
		q.gap(left, server.Name()+" does not list it")
	}
	rows, outside, err := q.symbols(server, found, p)
	if err != nil {
		return implementationsResult{}, err
	}
	return implementationsResult{Implementations: rows, Outside: outside, Answer: q.answer(server.Name(), checked)}, nil
}

// symbols is the rows for the items a hierarchy listed, in the order folded
// puts them in, each named as its file's outline names it, with how many are
// outside the folder's own files. Those are among the rows when the call
// asks for them, and are not read otherwise.
func (q *query) symbols(server *language.Server, found []item, p restingParams) ([]Symbol, int, error) {
	found, outside, err := folded(q, found, func(i item) place { return i.place })
	if err != nil {
		return nil, 0, err
	}
	if !p.Outside {
		found = found[:len(found)-outside]
	}
	files := make([]string, len(found))
	for i, each := range found {
		files[i] = each.file
	}
	outlines, err := q.outlined(server, files)
	if err != nil {
		return nil, 0, err
	}
	rows := make([]Symbol, len(found))
	for i, each := range found {
		rows[i] = q.titled(server, outlines, each)
	}
	return rows, outside, nil
}

// everywhere is a call that lists what a symbol rests on: every row,
// wherever it is declared.
func everywhere(p symbolParams) restingParams {
	return restingParams{symbolParams: p, Outside: true}
}

func (c *Code) supertypes(ctx context.Context, _ api.Owner, p symbolParams) (supertypesResult, error) {
	rows, outside, answer, err := c.related(ctx, everywhere(p), above)
	return supertypesResult{Supertypes: rows, Outside: outside, Answer: answer}, err
}

func (c *Code) subtypes(ctx context.Context, _ api.Owner, p restingParams) (subtypesResult, error) {
	rows, outside, answer, err := c.related(ctx, p, below)
	return subtypesResult{Subtypes: rows, Outside: outside, Answer: answer}, err
}

// related lists the types above or below a type, as a provider's type
// hierarchy has them, with how many are outside the folder's own files.
func (c *Code) related(ctx context.Context, p restingParams, op operation) ([]Symbol, int, Answer, error) {
	q := c.ask(ctx, string(p.Folder))
	defer q.done()
	t, err := q.target(p.symbolParams)
	if because, ok := unavailableAnswer(err); ok {
		return nil, 0, because, nil
	}
	switch {
	case err != nil:
		return nil, 0, Answer{}, err
	case !t.server.Offers(op.method, op.capability):
		return nil, 0, q.lacks(t.server, op), nil
	case !t.server.LoadsRoot() && !t.server.Offers(refers.method, refers.capability):
		return nil, 0, q.lacks(t.server, refers), nil
	}
	server := t.server
	from, checked, err := q.reach(t)
	if err != nil {
		return nil, 0, Answer{}, err
	}
	var found []item
	for i, at := range from {
		types, because, err := q.prepared(server, op, at)
		switch {
		case err != nil:
			return nil, 0, Answer{}, err
		case because != nil && i == 0:
			return nil, 0, *because, nil
		case because != nil:
			q.gap("what "+q.rel(at.file)+" is loaded with", because.Reason)
		}
		for _, each := range types {
			related, err := q.items(server, "typeHierarchy/"+op.name, map[string]any{"item": each.raw})
			if err != nil {
				return nil, 0, Answer{}, err
			}
			found = append(found, related...)
		}
	}
	rows, outside, err := q.symbols(server, found, p)
	return rows, outside, q.answer(server.Name(), checked), err
}

func (c *Code) callers(ctx context.Context, _ api.Owner, p restingParams) (callersResult, error) {
	q := c.ask(ctx, string(p.Folder))
	defer q.done()
	t, err := q.target(p.symbolParams)
	if because, ok := unavailableAnswer(err); ok {
		return callersResult{Answer: because}, nil
	}
	switch {
	case err != nil:
		return callersResult{}, err
	case !t.server.Offers(calledBy.method, calledBy.capability):
		return callersResult{Answer: q.lacks(t.server, calledBy)}, nil
	case !t.server.Offers(refers.method, refers.capability):
		return callersResult{Answer: q.lacks(t.server, refers)}, nil
	}
	server := t.server
	// A call names the symbol, so the provider is brought to load every file
	// that could call it, as for its uses.
	found, err := q.uses(t)
	if err != nil {
		return callersResult{}, err
	}
	type call struct {
		place
		by item
	}
	var made []call
	// A twin is the same function declared for another build of the code:
	// what calls it there calls the one API, so its callers are asked for
	// too, from the twin, where the provider answers for its build.
	for _, from := range append([]place{t.place}, found.twins...) {
		functions, because, err := q.prepared(server, calledBy, from)
		switch {
		case err != nil:
			return callersResult{}, err
		case because != nil && from == t.place:
			return callersResult{Answer: *because}, nil
		case because != nil:
			q.gap(fmt.Sprintf("callers of the twin at %s:%d", q.rel(from.file), from.at.Line+1), because.Reason)
		}
		for _, function := range functions {
			callers, err := q.items(server, incoming, map[string]any{"item": function.raw})
			if err != nil {
				return callersResult{}, err
			}
			for _, by := range callers {
				for _, at := range by.sites {
					made = append(made, call{place{file: by.file, at: at}, by})
				}
			}
		}
	}

	// A use the provider knows from another view of the code is not among
	// the calls it lists for the symbol, since it lists them from the view of
	// the symbol's file. Asked what the function around such a use calls, it
	// answers from the view of that file: the use is a call when the symbol,
	// or its twin, is among them, called there.
	apart := slices.DeleteFunc(slices.Clone(found.apart), func(use place) bool {
		return slices.ContainsFunc(made, func(c call) bool { return c.place == use })
	})
	files := make([]string, len(apart))
	for i, use := range apart {
		files[i] = use.file
	}
	around, err := q.outlined(server, files)
	if err != nil {
		return callersResult{}, err
	}
	var (
		called  = map[place][]item{}
		unknown []string
	)
	for _, use := range apart {
		var by *symbol
		for i, s := range around[use.file] {
			if s.holds(use.at) && (by == nil || comparePlaces(place{at: by.start}, place{at: s.start}) <= 0) {
				by = &around[use.file][i]
			}
		}
		if by == nil {
			unknown = append(unknown, use.file)
			continue
		}
		if _, asked := called[by.place]; !asked {
			functions, because, err := q.prepared(server, calls, by.place)
			if err != nil {
				return callersResult{}, err
			}
			if because != nil {
				unknown = append(unknown, use.file)
				continue
			}
			called[by.place] = []item{}
			for _, function := range functions {
				callees, err := q.items(server, outgoing, map[string]any{"item": function.raw})
				if err != nil {
					return callersResult{}, err
				}
				called[by.place] = append(called[by.place], callees...)
			}
		}
		if slices.ContainsFunc(called[by.place], func(callee item) bool {
			return (slices.Contains(found.declared, callee.place) || slices.Contains(found.twins, callee.place)) && slices.Contains(callee.sites, use.at)
		}) {
			made = append(made, call{use, item{place: by.place, kind: by.kind}})
		}
	}
	if len(unknown) > 0 {
		q.skipFiles("uses in ", slices.Compact(unknown), server.Name()+" answers for them from another view of the code, outside any function it lists calls for")
	}

	made, outside, err := folded(q, made, func(c call) place { return c.place })
	if err != nil {
		return callersResult{}, err
	}
	if !p.Outside {
		made = made[:len(made)-outside]
	}
	files = make([]string, len(made))
	for i, each := range made {
		files[i] = each.by.file
	}
	outlines, err := q.outlined(server, files)
	if err != nil {
		return callersResult{}, err
	}
	result := callersResult{Callers: make([]Call, len(made)), Outside: outside}
	for i, each := range made {
		by := q.titled(server, outlines, each.by)
		result.Callers[i] = Call{Location: q.location(server, each.place), Name: by.Name, Kind: by.Kind, Container: by.Container}
	}
	result.Answer = q.answer(server.Name(), found.checked)
	return result, nil
}

func (c *Code) callees(ctx context.Context, _ api.Owner, p symbolParams) (calleesResult, error) {
	q := c.ask(ctx, string(p.Folder))
	defer q.done()
	t, err := q.target(p)
	if because, ok := unavailableAnswer(err); ok {
		return calleesResult{Answer: because}, nil
	}
	switch {
	case err != nil:
		return calleesResult{}, err
	case !t.server.Offers(calls.method, calls.capability):
		return calleesResult{Answer: q.lacks(t.server, calls)}, nil
	}
	server := t.server
	functions, because, err := q.prepared(server, calls, t.place)
	switch {
	case err != nil:
		return calleesResult{}, err
	case because != nil:
		return calleesResult{Answer: *because}, nil
	}
	var (
		found []item
		made  int
	)
	for _, function := range functions {
		callees, err := q.items(server, outgoing, map[string]any{"item": function.raw})
		if err != nil {
			return calleesResult{}, err
		}
		// A provider may list one call twice, and two that begin at one place.
		for _, callee := range callees {
			slices.SortFunc(callee.sites, func(a, b position) int { return comparePlaces(place{at: a}, place{at: b}) })
			made += len(slices.Compact(callee.sites))
		}
		found = append(found, callees...)
	}
	checked := fmt.Sprintf("%s in %s that %s names a function for", count(made, "call"), t.name, server.Name())

	// A provider names a function only for a call to one that is declared,
	// and none for a call through a value. That it lists no call is not that
	// none is written. So it is then asked what call is being written after
	// each character it says begins one, through the function's text as its
	// file's outline bounds it, until it says one is.
	if len(found) == 0 {
		var triggers []string
		_ = json.Unmarshal(server.Capability("signatureHelpProvider.triggerCharacters"), &triggers)
		file := functions[0].file
		bodies, err := q.outlined(server, []string{file})
		if err != nil {
			return calleesResult{}, err
		}
		lines, err := q.lines(server, file)
		if err != nil {
			return calleesResult{}, err
		}
		at := slices.IndexFunc(bodies[file], func(s symbol) bool { return s.place == functions[0].place })
		var unread, why string
		switch {
		case len(triggers) == 0:
			unread, why = "calls through a value in "+t.name, server.Name()+" lists no call, and has no signatureHelpProvider to find one with"
		case at < 0:
			unread, why = "calls through a value in "+t.name, server.Name()+" lists no call, and its outline does not say where "+t.name+" ends"
		default:
			body, asked := bodies[file][at], 0
		reading:
			for n := body.start.Line; n <= body.end.Line && n < len(lines); n++ {
				for i := range lines[n] {
					begins := slices.IndexFunc(triggers, func(trigger string) bool { return trigger != "" && strings.HasPrefix(lines[n][i:], trigger) })
					if begins < 0 {
						continue
					}
					after := position{Line: n, Character: units(lines[n][:i+len(triggers[begins])])}
					if !body.holds(after) {
						continue
					}
					where := fmt.Sprintf("%s:%d:%d", q.rel(file), n+1, units(lines[n][:i])+1)
					if asked++; asked > askLimit {
						unread, why = "calls from "+where, fmt.Sprintf("over the %d places a call asks %s about", askLimit, server.Name())
						break reading
					}
					answer, err := server.Request(q.ctx, signed, map[string]any{
						"textDocument": map[string]string{"uri": language.URI(file)}, "position": after,
						"context": map[string]any{"triggerKind": 2, "triggerCharacter": triggers[begins], "isRetrigger": false},
					})
					if err != nil && !refused(err) {
						return calleesResult{}, err
					}
					var help struct {
						Signatures []jsontext.Value `json:"signatures"`
					}
					if err == nil && answer.Kind() == '{' && json.Unmarshal(answer, &help) == nil && len(help.Signatures) > 0 {
						unread, why = "a call at "+where, server.Name()+" names no function for it"
						break reading
					}
				}
			}
		}
		if unread == "" {
			checked = "no call is written in " + t.name
		} else {
			q.gap(unread, why)
		}
	}

	rows, outside, err := q.symbols(server, found, everywhere(p))
	if err != nil {
		return calleesResult{}, err
	}
	return calleesResult{Callees: rows, Outside: outside, Answer: q.answer(server.Name(), checked)}, nil
}
