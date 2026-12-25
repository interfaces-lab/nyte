package code

import (
	"cmp"
	"context"
	"encoding/json/jsontext"
	"encoding/json/v2"
	"errors"
	"fmt"
	"path/filepath"
	"slices"
	"strings"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/modules/language"
)

var (
	implements = operation{"implementations", "textDocument/implementation", "implementationProvider"}
	opCallers  = operation{"callers", "textDocument/prepareCallHierarchy", "callHierarchyProvider"}
	opCallees  = operation{"callees", "textDocument/prepareCallHierarchy", "callHierarchyProvider"}
	above      = operation{"supertypes", "textDocument/prepareTypeHierarchy", "typeHierarchyProvider"}
	below      = operation{"subtypes", "textDocument/prepareTypeHierarchy", "typeHierarchyProvider"}
)

const (
	related = " What was checked depends on how the provider loads code. One that loads its root when it starts, as gopls does, compares the symbol with every type in the packages it has loaded, whether they name the symbol or not. It has loaded more once it was asked about a file it had left out and could load, so it is first asked about every file in the symbol's language under its root, up to 1000, and its answer is then the same whatever it was asked before. It stays known to have loaded a file it answered about until the file, or one that marks a project, changes on disk. checked says how many of those files it has loaded, and complete means all of them. The files it refuses, such as a Go file built for another system, are named in unchecked: a type declared only there is not listed. So is a file an editor has open that the provider was not known to have loaded before, since a file it is shown is one it may load another way. A provider that answers for the projects of the files it is shown, as the TypeScript servers do, is brought to load the files that have the symbol's name as code.references brings it to, and checked and unchecked say what they say there. It is asked from the symbol, and from the first use in each file it knows from another view of the code. Such a provider finds what is written with the name: a class or an interface that extends or implements it, and an object, a class or a function written where the type is declared to be expected. Where its language lets a value fit a type without naming it, the answer is never complete, and unchecked says what the provider does not list: for the TypeScript servers, what fits the type without naming it."
	local   = " Which rows are listed is one rule for the hierarchy methods. What rests on a symbol, its implementations, its subtypes and its callers, is listed in the folder's own files: those under folder that git does not ignore. A row in any other file, outside folder as in a standard library or the module cache, or in a file git ignores in it as under node_modules, is counted in outside and not listed: such rows can be hundreds, and are not the folder's to change. With the param outside they are listed too, after the folder's own, each group sorted as rows are. outside is the same count with the param and without. What a symbol rests on, its supertypes and its callees, is listed wherever it is declared."
	wide    = " Which rows are listed is one rule for the hierarchy methods. What a symbol rests on, its supertypes and its callees, is listed wherever it is declared, since that is often outside folder, as io.Closer is for a type that closes, and is what was asked. The rows in the folder's own files, those under folder that git does not ignore, come first, then the others, each group sorted as rows are, and outside counts the others. What rests on a symbol, its implementations, its subtypes and its callers, is listed in the folder's own files and counted in outside elsewhere."
	titles  = " A row is a symbol as code.symbols lists one: name, kind and container are read from the outline of the row's file, where a symbol's name is written at the row's place. Where none is, as at an object written where a type is expected, name and kind are what the provider gave, kind symbol when it gave none, and container is the name path of the symbol the place is inside."
)

const (
	incoming = "callHierarchy/incomingCalls"
	outgoing = "callHierarchy/outgoingCalls"
	signed   = "textDocument/signatureHelp"
)

// Call is a place a symbol is called from, with the function the call is in.
type Call struct {
	Location
	Name      string `json:"name" jsonschema:"the function the call is in, as its file's outline names it; where the call is in none, what the provider names instead, such as the file or the package"`
	Kind      string `json:"kind" jsonschema:"that function's kind, as a symbol's"`
	Container string `json:"container,omitzero" jsonschema:"the names of what that function is inside, outermost first, joined by dots; with name it is the name path that addresses the function in path"`
}

type (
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

type item struct {
	place
	name  string
	kind  int
	raw   jsontext.Value
	sites []position
}

func (q *query) items(server *language.Server, method string, params any) ([]item, error) {
	answer, err := server.Request(q.ctx, method, params)
	if err != nil {
		return nil, err
	}
	var rows []jsontext.Value
	if answer.Kind() == '[' {
		if err := json.Unmarshal(answer, &rows); err != nil {
			return nil, fmt.Errorf("%s answered %s with what isn't a list of items: %w", server.Name(), method, err)
		}
	}
	var found []item
	for _, raw := range rows {
		each, ok, err := q.parseHierarchyItem(raw)
		if err != nil {
			return nil, fmt.Errorf("%s answered %s with what isn't a list of items: %w", server.Name(), method, err)
		}
		if ok {
			found = append(found, each)
		}
	}
	return found, nil
}

func (q *query) parseHierarchyItem(raw jsontext.Value) (item, bool, error) {
	type span struct {
		Start position `json:"start"`
	}
	var call struct {
		From       jsontext.Value `json:"from"`
		To         jsontext.Value `json:"to"`
		FromRanges []span         `json:"fromRanges"`
	}
	if err := json.Unmarshal(raw, &call); err != nil {
		return item{}, false, err
	}
	node := raw
	for _, held := range []jsontext.Value{call.From, call.To} {
		if len(held) > 0 {
			node = held
		}
	}
	var named struct {
		Name           string `json:"name"`
		Kind           int    `json:"kind"`
		URI            string `json:"uri"`
		SelectionRange *span  `json:"selectionRange"`
	}
	if err := json.Unmarshal(node, &named); err != nil {
		return item{}, false, err
	}
	file, ok := q.file(named.URI)
	if !ok || named.SelectionRange == nil {
		return item{}, false, nil
	}
	each := item{file: file, at: named.SelectionRange.Start, name: named.Name, kind: named.Kind, raw: node}
	for _, site := range call.FromRanges {
		each.sites = append(each.sites, site.Start)
	}
	return each, true, nil
}

// An Answer in place of items says the server has none at the place; callers
// decide whether that ends the call or is a gap.
func (q *query) prepared(server *language.Server, op operation, at place) ([]item, *Answer, error) {
	var found []item
	err := q.askShowingOnRefusal(server, at.file, func() (err error) {
		found, err = q.items(server, op.method, textDocPos(at))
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

func (q *query) byPath(a, b place) int {
	return cmp.Or(cmp.Compare(q.rel(a.file), q.rel(b.file)), comparePlaces(place{at: a.at}, place{at: b.at}))
}

func ownFirst[T any](q *query, found []T, at func(T) place) ([]T, int, error) {
	slices.SortStableFunc(found, func(a, b T) int { return q.byPath(at(a), at(b)) })
	found = slices.CompactFunc(found, func(a, b T) bool { return at(a) == at(b) })
	var files []string
	for _, each := range found {
		if file := at(each).file; len(files) == 0 || files[len(files)-1] != file {
			files = append(files, file)
		}
	}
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
	if err != nil {
		return nil, 0, err
	}
	var ours, rest []T
	for i := range found {
		if own[slices.Index(files, at(found[i]).file)] {
			ours = append(ours, found[i])
		} else {
			rest = append(rest, found[i])
		}
	}
	return append(ours, rest...), len(rest), nil
}

func (s symbol) holds(at position) bool {
	return comparePlaces(place{at: s.start}, place{at: at}) <= 0 && comparePlaces(place{at: at}, place{at: s.end}) <= 0
}

func (q *query) outlined(server *language.Server, files []string) (map[string][]symbol, error) {
	files = slices.Clone(files)
	slices.Sort(files)
	files = slices.DeleteFunc(slices.Compact(files), func(file string) bool {
		return !outlines.offeredBy(server) || !server.Within(file) && !server.LoadsRoot()
	})
	read := make([][]symbol, len(files))
	readIndices := func(indices []int) error {
		return each(len(indices), func(n int) error {
			i := indices[n]
			err := q.askShowingOnRefusal(server, files[i], func() (err error) {
				read[i], err = q.outline(server, files[i])
				return err
			})
			if refused(err) {
				return nil
			}
			return err
		})
	}
	var err error
	if server.LoadsRoot() {
		indices := make([]int, len(files))
		for i := range indices {
			indices[i] = i
		}
		err = readIndices(indices)
	} else {
		for offset := 0; offset < len(files); offset += showBatch {
			end := min(offset+showBatch, len(files))
			indices := make([]int, end-offset)
			for n := range indices {
				indices[n] = offset + n
			}
			if err = server.WithShown(files[offset:end], func() error { return readIndices(indices) }); err != nil {
				break
			}
		}
	}
	found := map[string][]symbol{}
	for i, file := range files {
		found[file] = read[i]
	}
	return found, err
}

func innermost(outline []symbol, at position) *symbol {
	var inside *symbol
	for i, s := range outline {
		if s.holds(at) && (inside == nil || comparePlaces(place{at: inside.start}, place{at: s.start}) <= 0) {
			inside = &outline[i]
		}
	}
	return inside
}

func (q *query) titled(server *language.Server, outlines map[string][]symbol, at item) Symbol {
	for _, s := range outlines[at.file] {
		if s.place == at.place {
			return q.symbolRow(server, s)
		}
	}
	row := Symbol{Location: q.location(server, at.place), Name: at.name, Kind: kindName(at.kind)}
	if inside := innermost(outlines[at.file], at.at); inside != nil {
		row.Container = strings.Join(inside.path, ".")
	}
	return row
}

type loadStatus uint8

const (
	loadOK loadStatus = iota
	loadRefused
	loadShown
)

// loadForHierarchy asks a root-loading server about every file in the
// symbol's language under the folder, up to askLimit.
func (q *query) loadForHierarchy(t *target) (string, error) {
	server := t.server
	listed, truncated, err := q.code.files.Listed(q.ctx, q.folder)
	if err != nil {
		return "", err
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
	if !defines.offeredBy(server) {
		q.gap("files "+server.Name()+" has not loaded", fmt.Sprintf("%s has no %s to ask with", server.Name(), defines.capability), files...)
		return count(len(files), "file"), nil
	}
	// A file shown by an editor may load under another build view, so its answer does not prove the startup load has it.
	status := make([]loadStatus, len(files))
	err = each(len(files), func(i int) error {
		if server.Loaded(files[i]) {
			return nil
		}
		if server.Shows(files[i]) {
			status[i] = loadShown
			return nil
		}
		_, err := q.places(server, defines.method, place{file: files[i]}, nil)
		switch {
		case refused(err):
			status[i] = loadRefused
			return nil
		case err == nil:
			server.Answered(files[i])
		}
		return err
	})
	var unloaded, unsure []string
	for i, file := range files {
		switch status[i] {
		case loadRefused:
			unloaded = append(unloaded, file)
		case loadShown:
			unsure = append(unsure, file)
		}
	}
	if len(unloaded) > 0 {
		q.skipFiles("", unloaded, "not loaded by "+server.Name())
	}
	if len(unsure) > 0 {
		q.skipFiles("", unsure, fmt.Sprintf("shown to %s, which may then load code another way", server.Name()))
	}
	return fmt.Sprintf("%s has loaded %d of %s", server.Name(), len(files)-len(unloaded)-len(unsure), count(len(files), "file")), err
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
	case !implements.offeredBy(t.server):
		return implementationsResult{Answer: q.lacks(t.server, implements)}, nil
	case !t.server.LoadsRoot() && !refers.offeredBy(t.server):
		return implementationsResult{Answer: q.lacks(t.server, refers)}, nil
	}
	server := t.server
	var (
		found   []item
		stopped *Answer
		checked string
		batchN  int
	)
	askAt := func(at place, first bool) error {
		var places []place
		err := q.askShowingOnRefusal(server, at.file, func() (err error) {
			places, err = q.places(server, implements.method, at, nil)
			return err
		})
		switch {
		case refused(err) && first:
			stopped = new(q.unavailable(server.Name(), firstLine(err.Error())))
			return errBatchStopped
		case refused(err):
			q.gap("what "+q.rel(at.file)+" is loaded with", firstLine(err.Error()))
		case err != nil:
			return err
		}
		for _, p := range places {
			found = append(found, item{place: p})
		}
		return nil
	}
	if server.LoadsRoot() {
		if checked, err = q.loadForHierarchy(t); err != nil {
			return implementationsResult{}, err
		}
		err = askAt(t.place, true)
	} else {
		var foundUses used
		foundUses, err = q.usesWith(t, func() error {
			first := batchN == 0
			batchN++
			return askAt(t.place, first)
		})
		checked = foundUses.checked
		if err == nil {
			seen := map[string]bool{t.file: true}
			for _, use := range foundUses.apart {
				if seen[use.file] {
					continue
				}
				seen[use.file] = true
				show := func() error { return askAt(use, false) }
				if server.Within(use.file) {
					err = server.WithShown([]string{use.file}, show)
				} else {
					err = show()
				}
				if err != nil {
					break
				}
			}
		}
	}
	if errors.Is(err, errBatchStopped) {
		return implementationsResult{Answer: *stopped}, nil
	}
	if err != nil {
		return implementationsResult{}, err
	}
	if left := server.Misses(implements.method); left != "" {
		q.gap(left, server.Name()+" does not list it")
	}
	rows, outside, err := q.itemRows(server, found, p)
	if err != nil {
		return implementationsResult{}, err
	}
	return implementationsResult{Implementations: rows, Outside: outside, Answer: q.answer(server.Name(), checked)}, nil
}

func (q *query) itemRows(server *language.Server, found []item, p restingParams) ([]Symbol, int, error) {
	found, outside, err := ownFirst(q, found, func(i item) place { return i.place })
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
	case !op.offeredBy(t.server):
		return nil, 0, q.lacks(t.server, op), nil
	case !t.server.LoadsRoot() && !refers.offeredBy(t.server):
		return nil, 0, q.lacks(t.server, refers), nil
	}
	server := t.server
	var (
		found   []item
		stopped *Answer
		checked string
		batchN  int
	)
	askAt := func(at place, first bool) error {
		types, because, err := q.prepared(server, op, at)
		switch {
		case err != nil:
			return err
		case because != nil && first:
			stopped = because
			return errBatchStopped
		case because != nil:
			q.gap("what "+q.rel(at.file)+" is loaded with", because.Reason)
		}
		for _, each := range types {
			related, err := q.items(server, "typeHierarchy/"+op.name, map[string]any{"item": each.raw})
			if err != nil {
				return err
			}
			found = append(found, related...)
		}
		return nil
	}
	if server.LoadsRoot() {
		if checked, err = q.loadForHierarchy(t); err != nil {
			return nil, 0, Answer{}, err
		}
		err = askAt(t.place, true)
	} else {
		var foundUses used
		foundUses, err = q.usesWith(t, func() error {
			first := batchN == 0
			batchN++
			return askAt(t.place, first)
		})
		checked = foundUses.checked
		if err == nil {
			seen := map[string]bool{t.file: true}
			for _, use := range foundUses.apart {
				if seen[use.file] {
					continue
				}
				seen[use.file] = true
				show := func() error { return askAt(use, false) }
				if server.Within(use.file) {
					err = server.WithShown([]string{use.file}, show)
				} else {
					err = show()
				}
				if err != nil {
					break
				}
			}
		}
	}
	if errors.Is(err, errBatchStopped) {
		return nil, 0, *stopped, nil
	}
	if err != nil {
		return nil, 0, Answer{}, err
	}
	rows, outside, err := q.itemRows(server, found, p)
	return rows, outside, q.answer(server.Name(), checked), err
}

type callSite struct {
	place
	by item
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
	case !opCallers.offeredBy(t.server):
		return callersResult{Answer: q.lacks(t.server, opCallers)}, nil
	case !refers.offeredBy(t.server):
		return callersResult{Answer: q.lacks(t.server, refers)}, nil
	}
	server := t.server
	var (
		made    []callSite
		stopped *Answer
	)
	askAt := func(from place) error {
		functions, because, err := q.prepared(server, opCallers, from)
		switch {
		case err != nil:
			return err
		case because != nil && from == t.place:
			stopped = because
			return errBatchStopped
		case because != nil:
			q.gap(fmt.Sprintf("callers of the twin at %s:%d", q.rel(from.file), from.at.Line+1), because.Reason)
		}
		for _, function := range functions {
			callers, err := q.items(server, incoming, map[string]any{"item": function.raw})
			if err != nil {
				return err
			}
			for _, by := range callers {
				for _, at := range by.sites {
					made = append(made, callSite{file: by.file, at: at, by: by})
				}
			}
		}
		return nil
	}
	found, err := q.usesWith(t, func() error {
		return askAt(t.place)
	})
	if errors.Is(err, errBatchStopped) {
		return callersResult{Answer: *stopped}, nil
	}
	if err != nil {
		return callersResult{}, err
	}
	// Twins are the same function in another build; query their callers too.
	for _, from := range found.twins {
		show := func() error { return askAt(from) }
		if !server.LoadsRoot() && server.Within(from.file) {
			err = server.WithShown([]string{from.file}, show)
		} else {
			err = show()
		}
		if err != nil {
			return callersResult{}, err
		}
	}

	added, unknown, err := q.callsFromOtherViews(server, found, made)
	if err != nil {
		return callersResult{}, err
	}
	made = append(made, added...)
	if len(unknown) > 0 {
		q.skipFiles("uses in ", slices.Compact(unknown), server.Name()+" answers for them from another view of the code, outside any function it lists calls for")
	}

	made, outside, err := ownFirst(q, made, func(c callSite) place { return c.place })
	if err != nil {
		return callersResult{}, err
	}
	if !p.Outside {
		made = made[:len(made)-outside]
	}
	files := make([]string, len(made))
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

// callsFromOtherViews checks uses from build views other than the symbol's
// by asking what the enclosing function calls.
func (q *query) callsFromOtherViews(server *language.Server, found used, known []callSite) (added []callSite, unknown []string, err error) {
	apart := slices.DeleteFunc(slices.Clone(found.apart), func(use place) bool {
		return slices.ContainsFunc(known, func(c callSite) bool { return c.place == use })
	})
	files := make([]string, len(apart))
	for i, use := range apart {
		files[i] = use.file
	}
	around, err := q.outlined(server, files)
	if err != nil {
		return nil, nil, err
	}
	called := map[place][]item{}
	for _, use := range apart {
		by := innermost(around[use.file], use.at)
		if by == nil {
			unknown = append(unknown, use.file)
			continue
		}
		if _, asked := called[by.place]; !asked {
			functions, because, err := q.prepared(server, opCallees, by.place)
			if err != nil {
				return nil, nil, err
			}
			if because != nil {
				unknown = append(unknown, use.file)
				continue
			}
			called[by.place] = []item{}
			for _, function := range functions {
				callees, err := q.items(server, outgoing, map[string]any{"item": function.raw})
				if err != nil {
					return nil, nil, err
				}
				called[by.place] = append(called[by.place], callees...)
			}
		}
		if slices.ContainsFunc(called[by.place], func(callee item) bool {
			return (slices.Contains(found.declared, callee.place) || slices.Contains(found.twins, callee.place)) && slices.Contains(callee.sites, use.at)
		}) {
			added = append(added, callSite{place: use, by: item{place: by.place, kind: by.kind}})
		}
	}
	return added, unknown, nil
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
	case !opCallees.offeredBy(t.server):
		return calleesResult{Answer: q.lacks(t.server, opCallees)}, nil
	}
	server := t.server
	functions, because, err := q.prepared(server, opCallees, t.place)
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

	// Providers omit calls through values, so probe an empty result with signatureHelp.
	if len(found) == 0 {
		var triggers []string
		_ = json.Unmarshal(server.Capability("signatureHelpProvider.triggerCharacters"), &triggers)
		file := functions[0].file
		bodies, err := q.outlined(server, []string{file})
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
			if unread, why, err = q.unnamedCall(server, file, bodies[file][at], triggers); err != nil {
				return calleesResult{}, err
			}
		}
		if unread == "" {
			checked = "no call is written in " + t.name
		} else {
			q.gap(unread, why)
		}
	}

	rows, outside, err := q.itemRows(server, found, everywhere(p))
	if err != nil {
		return calleesResult{}, err
	}
	return calleesResult{Callees: rows, Outside: outside, Answer: q.answer(server.Name(), checked)}, nil
}

func (q *query) unnamedCall(server *language.Server, file string, body symbol, triggers []string) (what, why string, err error) {
	lines, err := q.lines(server, file)
	if err != nil {
		return "", "", err
	}
	asked := 0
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
				return "calls from " + where, fmt.Sprintf("over the %d places a call asks %s about", askLimit, server.Name()), nil
			}
			answer, err := server.Request(q.ctx, signed, signatureHelpParams(file, after, triggers[begins]))
			if err != nil && !refused(err) {
				return "", "", err
			}
			var help struct {
				Signatures []jsontext.Value `json:"signatures"`
			}
			if err == nil && answer.Kind() == '{' && json.Unmarshal(answer, &help) == nil && len(help.Signatures) > 0 {
				return "a call at " + where, server.Name() + " names no function for it", nil
			}
		}
	}
	return "", "", nil
}
