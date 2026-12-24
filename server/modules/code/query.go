package code

import (
	"cmp"
	"context"
	"encoding/json/jsontext"
	"encoding/json/v2"
	"errors"
	"fmt"
	"maps"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"unicode/utf8"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/internal/text"
	"github.com/interfaces-lab/nyte/server/modules/language"
	"github.com/interfaces-lab/nyte/server/workspace"
)

const (
	// showLimit is how many files one call shows a server, which takes each
	// as an editor opening it and may load a project for it. askLimit is how
	// many it asks a server that loads its root about without showing them,
	// which costs that server one check of a package each.
	showLimit = 400
	askLimit  = 1000
	// asking is how many requests one call has with a server at a time.
	asking = 16
	// sizeLimit is the longest file a search for a name reads the outline of.
	sizeLimit = 512 << 10
	textLimit = 400
	// listLimit is how many symbols an error lists.
	listLimit = 50
	saidLimit = 160
)

// operation is one thing the engine asks a provider for, with the LSP request
// that asks it and the capability a server offers the request with.
type operation struct{ name, method, capability string }

var (
	outlines = operation{"symbols", "textDocument/documentSymbol", "documentSymbolProvider"}
	defines  = operation{"definition", "textDocument/definition", "definitionProvider"}
	refers   = operation{"references", "textDocument/references", "referencesProvider"}
	// operations is everything the engine asks a provider for, in the order
	// code.status lists it: a line for each.
	operations = []operation{
		defines,
		refers,
		outlines,
		checks,
		renames,
		implements,
		opCallers,
		opCallees,
		above,
		below,
		acts,
	}
)

// query is one call's work: the shared resources it holds and the gaps it
// recorded.
type query struct {
	ctx    context.Context
	code   *Code
	folder string
	roots  []string
	*queryResources
	gaps []Unchecked
	// own is the checkers the folder declares, for a check.
	own *checking
}

type queryResources struct {
	servers []*language.Server
	dirKeys map[dirRow]language.ProviderKey
	texts   map[string][]string
	// unloaded is the files a server refused until it was shown them in this
	// query: it had not loaded them, and answers for them from another view
	// than the ones it started with.
	unloadedMu sync.Mutex
	unloaded   map[servedFile]bool
	// unused is what the folder declares for the providers asked that they
	// were started without, and why. without is those providers.
	unused  string
	without []string
}

type (
	dirRow     struct{ dir, row string }
	servedFile struct {
		server *language.Server
		file   string
	}
	place struct {
		file string
		at   position
	}
	symbol struct {
		place
		path []string
		raw  string
		kind int
		// start and end are where all of it is written, its body included.
		start, end position
		// detail is what its server says of it beside its name.
		detail string
	}
	target struct {
		place
		server *language.Server
		// name is the word uses of the symbol are written with.
		name string
		// declared says the place is the symbol's declaration, as it is when a
		// name path found it.
		declared bool
	}
)

func (c *Code) ask(ctx context.Context, folder string) *query {
	q := &query{
		ctx:            ctx,
		code:           c,
		folder:         folder,
		roots:          []string{folder},
		queryResources: &queryResources{texts: map[string][]string{}},
	}
	if resolved, err := filepath.EvalSymlinks(folder); err == nil && resolved != folder {
		q.roots = append(q.roots, resolved)
	}
	return q
}

// fork returns a query sharing servers and cached text with q but with its own
// empty gap list, so nested lookups cannot leak gaps into q's answer.
func (q *query) fork() *query {
	return &query{ctx: q.ctx, code: q.code, folder: q.folder, roots: q.roots, queryResources: q.queryResources}
}

func (q *query) done() {
	for _, server := range q.servers {
		server.Release()
	}
}

func (q *query) providerKey(file string) (language.ProviderKey, error) {
	dr := dirRow{filepath.Dir(file), language.Named(file)}
	if key, ok := q.dirKeys[dr]; ok {
		return key, nil
	}
	rel, err := filepath.Rel(q.folder, file)
	if err != nil {
		return language.ProviderKey{}, err
	}
	key, err := q.code.language.ProviderFor(q.folder, rel)
	if err != nil {
		return language.ProviderKey{}, err
	}
	if q.dirKeys == nil {
		q.dirKeys = map[dirRow]language.ProviderKey{}
	}
	q.dirKeys[dr] = key
	return key, nil
}

func singleUnserved(unserved map[language.ProviderKey]Answer) (Answer, bool) {
	var (
		first Answer
		set   bool
	)
	for _, because := range unserved {
		if !set {
			first, set = because, true
			continue
		}
		if because.Provider != first.Provider || because.Reason != first.Reason {
			return Answer{}, false
		}
	}
	return first, set
}

type unavailableError struct {
	answer Answer
	state  language.State
}

func (e *unavailableError) Error() string { return e.answer.Reason }

func unavailableAnswer(err error) (Answer, bool) {
	if unavail, ok := errors.AsType[*unavailableError](err); ok {
		return unavail.answer, true
	}
	return Answer{}, false
}

func (q *query) serve(file string) (*language.Server, error) {
	rel, err := filepath.Rel(q.folder, file)
	if err != nil {
		return nil, err
	}
	server, err := q.code.language.Serve(q.ctx, q.folder, rel)
	// A provider that failed was started, without what the folder declares
	// for it where that is not used.
	if unserved, ok := errors.AsType[*language.UnservedError](err); ok {
		if unserved.State == language.StateFailed {
			if err := q.noteDeclarationUnused(unserved.Server); err != nil {
				return nil, err
			}
		}
		return nil, &unavailableError{answer: q.unservedAnswer(unserved), state: unserved.State}
	}
	if err != nil {
		return nil, err
	}
	q.servers = append(q.servers, server)
	return server, q.noteDeclarationUnused(server.Name())
}

// unavailable ends a result with nothing checked, for the reason given.
func (q *query) unavailable(provider, reason string) Answer {
	return Answer{State: Unavailable, Provider: provider, Reason: q.relativeIn(reason), Declared: q.unused}
}

// relativeIn replaces folder prefixes inside a provider or checker message
// with relative paths.
func (q *query) relativeIn(reason string) string {
	for _, root := range q.roots {
		reason = strings.ReplaceAll(reason, language.URI(root)+"/", "")
		// Strip the prefix only where a path starts: at the beginning, or after space, a quote or punctuation. /mnt/repo/x stays as it is when the folder is /repo.
		under := root + string(filepath.Separator)
		for from := 0; from < len(reason); {
			at := strings.Index(reason[from:], under)
			if at < 0 {
				break
			}
			at += from
			if before, _ := utf8.DecodeLastRuneInString(reason[:at]); at > 0 && !strings.ContainsRune(" \t\n\"'`([<=:,;", before) {
				from = at + len(under)
				continue
			}
			reason, from = reason[:at]+reason[at+len(under):], at
		}
	}
	return reason
}

// unservedAnswer is the answer for a file no server answers for.
func (q *query) unservedAnswer(unserved *language.UnservedError) Answer {
	switch {
	case unserved.Server == "":
		return q.unavailable("", unserved.Error())
	case unserved.State == language.StateMissing:
		return q.unavailable(unserved.Server, fmt.Sprintf("%s is not installed: install %s", unserved.Server, unserved.Why))
	}
	return q.unavailable(unserved.Server, firstLine(unserved.Why))
}

// lacks is the answer for an operation a file's server doesn't offer.
func (q *query) lacks(server *language.Server, op operation) Answer {
	return q.unavailable(server.Name(), fmt.Sprintf("%s has no %s", server.Name(), op.capability))
}

// refused says a server answered a request with an error of its own.
func refused(err error) bool {
	said, ok := errors.AsType[*api.Error](err)
	return ok && said.Code == api.CodeBadRequest
}

// firstLine is the first line of what a server said, cut short.
func firstLine(said string) string {
	said, _, _ = strings.Cut(strings.TrimSpace(said), "\n")
	return text.Truncate(said, saidLimit)
}

// each runs do for every index below n, a fixed number at a time, and answers
// with the error of the lowest index that has one.
func each(n int, do func(i int) error) error {
	errs := make([]error, n)
	var (
		next atomic.Int64
		wg   sync.WaitGroup
	)
	for range min(n, asking) {
		wg.Go(func() {
			for i := int(next.Add(1)) - 1; i < n; i = int(next.Add(1)) - 1 {
				errs[i] = do(i)
			}
		})
	}
	wg.Wait()
	for _, err := range errs {
		if err != nil {
			return err
		}
	}
	return nil
}

// askShowingOnRefusal runs a request about a file that the server may not have
// been shown. When it refuses, it is shown the file, recorded as unloaded, and
// asked again: a server that loads its root refuses a file it didn't load. A
// file outside its root can't be shown to it, and its refusal stands.
func (q *query) askShowingOnRefusal(server *language.Server, file string, ask func() error) error {
	err := ask()
	if !refused(err) || !server.Within(file) {
		return err
	}
	q.markUnloaded(server, file)
	if err := server.Show(file); err != nil {
		return err
	}
	return ask()
}

func (q *query) markUnloaded(server *language.Server, file string) {
	q.unloadedMu.Lock()
	if q.unloaded == nil {
		q.unloaded = map[servedFile]bool{}
	}
	q.unloaded[servedFile{server: server, file: file}] = true
	q.unloadedMu.Unlock()
}

func (q *query) wasUnloaded(server *language.Server, file string) bool {
	q.unloadedMu.Lock()
	ok := q.unloaded[servedFile{server: server, file: file}]
	q.unloadedMu.Unlock()
	return ok
}

var includeDeclaration = map[string]any{"context": map[string]bool{"includeDeclaration": true}}

// referencesAt, definitionAt and outlineAt ask through q.askShowingOnRefusal: a file the
// server refuses is shown to it, recorded as unloaded, and asked about again.
func (q *query) referencesAt(server *language.Server, at place) ([]place, error) {
	var found []place
	err := q.askShowingOnRefusal(server, at.file, func() (err error) {
		found, err = q.places(server, refers.method, at, includeDeclaration)
		return err
	})
	return found, err
}

func (q *query) definitionAt(server *language.Server, at place) ([]place, error) {
	params := map[string]any{"textDocument": map[string]string{"uri": language.URI(at.file)}, "position": at.at}
	answer, hit, err := server.RememberedDefinition(at.file, at.at.Line, at.at.Character, func() (jsontext.Value, bool, error) {
		var raw jsontext.Value
		err := q.askShowingOnRefusal(server, at.file, func() (err error) {
			raw, err = server.Request(q.ctx, defines.method, params)
			return err
		})
		return raw, q.wasUnloaded(server, at.file) && (err == nil || refused(err)), err
	})
	if hit {
		q.markUnloaded(server, at.file)
	}
	if err != nil {
		return nil, err
	}
	return q.decodePlaces(server, defines.method, answer)
}

func (q *query) outlineAt(server *language.Server, file string) ([]symbol, error) {
	var found []symbol
	err := q.askShowingOnRefusal(server, file, func() (err error) {
		found, err = q.outline(server, file)
		return err
	})
	return found, err
}

// limit is how many files one call takes up with a server.
func limit(server *language.Server) int {
	if server.LoadsRoot() {
		return askLimit
	}
	return showLimit
}

// answer ends a result: complete when nothing was left unchecked.
func (q *query) answer(provider, checked string) Answer {
	if len(q.gaps) == 0 {
		return Answer{State: Complete, Provider: provider, Checked: checked, Declared: q.unused}
	}
	slices.SortFunc(q.gaps, Unchecked.Compare)
	return Answer{State: Partial, Provider: provider, Checked: checked, Unchecked: slices.CompactFunc(q.gaps, Unchecked.Same), Declared: q.unused}
}

// gap leaves something unchecked. files are the ones what stands for, where
// it does not name each of them.
func (q *query) gap(what, why string, files ...string) {
	left := Unchecked{What: what, Why: q.relativeIn(why)}
	for _, file := range files {
		left.Files = append(left.Files, q.rel(file))
	}
	slices.Sort(left.Files)
	left.Files = slices.Compact(left.Files)
	q.gaps = append(q.gaps, left)
}

// skipFiles leaves files unchecked, or what of them the words before their names
// say, such as uses in. They are named by the first of them and how many
// follow, and listed unless that is the one file alone.
func (q *query) skipFiles(of string, files []string, why string) {
	if of == "" && len(files) == 1 {
		q.gap(q.firstAndCount(files), why)
		return
	}
	q.gap(of+q.firstAndCount(files), why, files...)
}

// present refuses a file that is not there: one neither on disk nor among
// the documents an editor has open. A server asked about such a file answers
// as if it were empty, which is not an answer about a file.
func (q *query) present(file string) error {
	if _, err := os.Stat(file); err == nil || slices.Contains(q.code.files.Open(q.folder), filepath.FromSlash(q.rel(file))) {
		return nil
	}
	return &api.Error{Code: api.CodeNotFound, Message: q.rel(file) + " is not there"}
}

// rel is a file's path as an answer gives it: relative to the folder, with
// slashes, or absolute when it is outside.
func (q *query) rel(file string) string {
	for _, root := range q.roots {
		if rel, err := filepath.Rel(root, file); err == nil && filepath.IsLocal(rel) {
			return filepath.ToSlash(rel)
		}
	}
	return file
}

// firstAndCount names files, in path order, by the first of them and how many follow.
func (q *query) firstAndCount(files []string) string {
	if len(files) == 1 {
		return q.rel(files[0])
	}
	return fmt.Sprintf("%s and %d more", q.rel(files[0]), len(files)-1)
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

func (q *query) locationIn(lines []string, at place) Location {
	row := Location{Path: q.rel(at.file), Line: at.at.Line + 1, Column: at.at.Character + 1}
	if at.at.Line >= 0 && at.at.Line < len(lines) {
		row.Text = text.Truncate(strings.TrimSpace(lines[at.at.Line]), textLimit)
	}
	return row
}

func (q *query) location(server *language.Server, at place) Location {
	lines, err := q.lines(server, at.file)
	if err != nil {
		lines = nil
	}
	return q.locationIn(lines, at)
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
	return q.decodePlaces(server, method, answer)
}

func (q *query) decodePlaces(server *language.Server, method string, answer jsontext.Value) ([]place, error) {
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
	var (
		found []location
		err   error
	)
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
		file, ok := q.file(uri)
		if !ok || span == nil {
			continue
		}
		places = append(places, place{file: file, at: span.Start})
	}
	return places, nil
}

// file is the path a server's URI names, under the folder as the caller
// wrote it: a server may name a file by where the folder's links lead.
func (q *query) file(uri string) (string, bool) {
	file, ok := language.Path(uri)
	for _, root := range q.roots[1:] {
		if rel, err := filepath.Rel(root, file); ok && err == nil && filepath.IsLocal(rel) {
			file = filepath.Join(q.folder, rel)
		}
	}
	return file, ok
}

// outline asks a server for the symbols of a file, each with the names that
// lead to it.
func (q *query) outline(server *language.Server, file string) ([]symbol, error) {
	answer, err := server.Request(q.ctx, outlines.method, map[string]any{"textDocument": map[string]string{"uri": language.URI(file)}})
	if err != nil {
		return nil, err
	}
	type span struct {
		Start position `json:"start"`
		End   position `json:"end"`
	}
	// A server answers with symbols that hold their children, or with a flat
	// list where each names its container.
	type documentSymbol struct {
		Name           string `json:"name"`
		Detail         string `json:"detail"`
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
		whole := cmp.Or(s.Range, at)
		found = append(found, symbol{file: file, at: at.Start, path: path, raw: s.Name, kind: s.Kind, start: whole.Start, end: whole.End, detail: s.Detail})
		for _, child := range s.Children {
			if err := walk(child, path); err != nil {
				return err
			}
		}
		return nil
	}
	var top []jsontext.Value
	if answer.Kind() == '[' {
		if err := json.Unmarshal(answer, &top); err != nil {
			return nil, fmt.Errorf("%s answered %s with what isn't a list of symbols: %w", server.Name(), outlines.method, err)
		}
	}
	for _, raw := range top {
		if err := walk(raw, nil); err != nil {
			return nil, fmt.Errorf("%s answered %s with what isn't a list of symbols: %w", server.Name(), outlines.method, err)
		}
	}
	slices.SortStableFunc(found, func(a, b symbol) int { return comparePlaces(a.place, b.place) })
	return found, nil
}

func (q *query) symbolRow(server *language.Server, s symbol) Symbol {
	row := Symbol{Location: q.location(server, s.place), Name: s.raw, Kind: kindName(s.kind)}
	// Anonymous symbols such as callbacks have no addressable name path.
	addressable := len(parts(s.raw)) > 0
	if n := len(s.path); n > 0 && addressable {
		row.Name, row.Container = s.path[n-1], strings.Join(s.path[:n-1], ".")
	} else {
		row.Container = strings.Join(s.path, ".")
	}
	return row
}

// outlineRow is a symbol's row in an outline, which has where all of the
// symbol ends and what its server says of it as well.
func (q *query) outlineRow(server *language.Server, s symbol) Symbol {
	row := q.symbolRow(server, s)
	row.EndLine, row.EndColumn, row.Detail = s.end.Line+1, s.end.Character+1, s.detail
	return row
}

type routed struct {
	file   string
	server *language.Server
}

type routePolicy struct {
	supports       func(*language.Server) *Answer
	skipFile       func(*language.Server, string) (why string, skip bool)
	limit          func(*language.Server) int
	limitVerb      string
	recordUnserved func(file string) bool
}

// route gives each file to the running server for its language, starting one
// per language as needed.
func (q *query) route(files []string, policy routePolicy) (asks []routed, unread map[string][]string, unserved map[language.ProviderKey]Answer, err error) {
	readers := map[language.ProviderKey]*language.Server{}
	taken := map[language.ProviderKey]int{}
	unserved = map[language.ProviderKey]Answer{}
	unread = map[string][]string{}
	record := func(file, why string) {
		if policy.recordUnserved == nil || policy.recordUnserved(file) {
			unread[why] = append(unread[why], file)
		}
	}
	for _, file := range files {
		key, err := q.providerKey(file)
		if err != nil {
			return nil, nil, nil, err
		}
		if because, ok := unserved[key]; ok {
			record(file, because.Reason)
			continue
		}
		server, ok := readers[key]
		if !ok {
			server, err = q.serve(file)
			if because, ok := unavailableAnswer(err); ok {
				unserved[key] = because
				record(file, because.Reason)
				continue
			}
			if err != nil {
				return nil, nil, nil, err
			}
			if policy.supports != nil {
				if because := policy.supports(server); because != nil {
					unserved[key] = *because
					record(file, because.Reason)
					continue
				}
			}
			readers[key] = server
		}
		if policy.skipFile != nil {
			if why, skip := policy.skipFile(server, file); skip {
				if why != "" {
					unread[why] = append(unread[why], file)
				}
				continue
			}
		}
		if maxFiles := policy.limit(server); taken[key] >= maxFiles {
			why := fmt.Sprintf("over the %d files a call %s with %s", maxFiles, policy.limitVerb, server.Name())
			unread[why] = append(unread[why], file)
			continue
		}
		taken[key]++
		asks = append(asks, routed{file: file, server: server})
	}
	return asks, unread, unserved, nil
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

	// Oversized files are filtered before routing so they never start a server.
	var (
		toRoute   []string
		oversized []string
	)
	for _, rel := range files {
		file := filepath.Join(q.folder, rel)
		if info, err := os.Stat(file); err == nil && info.Size() > sizeLimit {
			oversized = append(oversized, file)
			continue
		}
		toRoute = append(toRoute, file)
	}
	reads, unread, unserved, err := q.route(toRoute, routePolicy{
		supports: func(server *language.Server) *Answer {
			if !server.Offers(outlines.method, outlines.capability) {
				return new(q.lacks(server, outlines))
			}
			return nil
		},
		limit:     limit,
		limitVerb: "takes up",
	})
	if err != nil {
		return scanned{}, err
	}
	if len(oversized) > 0 {
		unread["over 512 KiB"] = oversized
	}
	for _, r := range reads {
		if !r.server.LoadsRoot() {
			if err := r.server.Show(r.file); err != nil {
				return scanned{}, err
			}
		}
	}

	type scanRead struct {
		symbols []symbol
		refusal string
	}
	results := make([]scanRead, len(reads))
	err = each(len(reads), func(i int) error {
		symbols, err := q.outlineAt(reads[i].server, reads[i].file)
		if refused(err) {
			results[i].refusal = firstLine(err.Error())
			return nil
		}
		results[i].symbols = symbols
		return err
	})
	if err != nil {
		return scanned{}, err
	}
	result := scanned{by: map[string]*language.Server{}}
	for i, r := range reads {
		if results[i].refusal != "" {
			unread[results[i].refusal] = append(unread[results[i].refusal], r.file)
			continue
		}
		result.files++
		for _, s := range results[i].symbols {
			if keep(s) {
				result.symbols = append(result.symbols, s)
				result.by[r.file] = r.server
			}
		}
	}
	for why, files := range unread {
		q.skipFiles("", files, why)
	}
	if result.files == 0 && len(unread) == 1 {
		if because, ok := singleUnserved(unserved); ok {
			result.none = new(q.unavailable(because.Provider, because.Reason))
		}
	}
	return result, nil
}

// describe lists symbols as an error does: where each is, what kind it is,
// and its name path.
func (q *query) describe(symbols []symbol) string {
	lines := make([]string, 0, listLimit+1)
	for _, s := range symbols[:min(len(symbols), listLimit)] {
		lines = append(lines, fmt.Sprintf("%s:%d:%d %s %s", q.rel(s.file), s.at.Line+1, s.at.Character+1, kindName(s.kind), strings.Join(s.path, ".")))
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

type unresolvedNameError struct {
	several []string
	passed  bool
}

func (e *unresolvedNameError) Error() string { return "unresolved symbol name" }

// target finds the one symbol a call addresses. When no provider can find
// it, it returns an *unavailableError.
func (q *query) target(p symbolParams) (*target, error) {
	cursor := p.Path != "" || p.Line != 0 || p.Column != 0
	if p.Symbol == "" && !cursor || p.Symbol != "" && cursor {
		return nil, &api.Error{Code: api.CodeBadRequest, Message: "address the symbol by symbol, a name path, or by path, line and column, and not by both"}
	}
	if cursor {
		return q.targetAt(p.Path, p.Line, p.Column)
	}
	path, name := "", p.Symbol
	if at := strings.LastIndexByte(p.Symbol, ':'); at >= 0 {
		path, name = p.Symbol[:at], p.Symbol[at+1:]
	}
	want := strings.Split(name, ".")
	if slices.Contains(want, "") || path != "" && !filepath.IsLocal(path) || path == "" && strings.Contains(p.Symbol, ":") {
		return nil, &api.Error{Code: api.CodeBadRequest, Message: fmt.Sprintf("%q is not a name path: write [path:]Name.Name, with a path inside the folder", p.Symbol)}
	}
	return q.targetNamed(path, name, want)
}

func (q *query) targetAt(path string, line, column int) (*target, error) {
	if !filepath.IsLocal(path) || line < 1 || column < 1 {
		return nil, &api.Error{Code: api.CodeBadRequest, Message: "give a path inside the folder, and a line and a column counted from 1"}
	}
	file, at := filepath.Join(q.folder, path), position{Line: line - 1, Character: column - 1}
	server, err := q.serve(file)
	if err != nil {
		return nil, err
	}
	if err := q.present(file); err != nil {
		return nil, err
	}
	lines, err := q.lines(server, file)
	if err != nil {
		return nil, err
	}
	where := fmt.Sprintf("%s:%d:%d", q.rel(file), line, column)
	if at.Line >= len(lines) {
		return nil, &api.Error{Code: api.CodeBadRequest, Message: fmt.Sprintf("%s has %s, so nothing is at %s", q.rel(file), count(len(lines), "line"), where)}
	}
	name := wordAt(lines[at.Line], at.Character)
	if name == "" {
		return nil, &api.Error{Code: api.CodeBadRequest, Message: "no name is at " + where}
	}
	return &target{file: file, at: at, server: server, name: name}, nil
}

func (q *query) targetNamed(path, name string, want []string) (*target, error) {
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
		if err != nil {
			return nil, err
		}
		if !server.Offers(outlines.method, outlines.capability) {
			because := q.lacks(server, outlines)
			because.Reason += "; address the symbol by path, line and column"
			return nil, &unavailableError{answer: because}
		}
		if found, err = q.outlineAt(server, file); err != nil {
			return nil, err
		}
		by[file], within = server, filepath.ToSlash(path)
	} else {
		looked := make([]workspace.Mention, len(want))
		for i, word := range want {
			looked[i] = workspace.Mention{Text: word, CaseSensitive: true, WholeWord: true}
		}
		read, err := q.scan(looked, near)
		if err != nil {
			return nil, err
		}
		if read.none != nil {
			return nil, &unavailableError{answer: *read.none}
		}
		found, by = read.symbols, read.by
		within = "the " + count(read.files, "file") + " that mention it"
	}

	exact := slices.DeleteFunc(slices.Clone(found), func(s symbol) bool { return !matches(s) })
	if len(exact) > 1 {
		var err error
		if exact, err = q.distinct(exact, by); err != nil {
			return nil, err
		}
	}
	// A name path no outline has may name what is declared outside the
	// folder, or name a symbol with more than its outline does.
	var unresolved *unresolvedNameError
	if len(exact) == 0 && path == "" {
		t, err := q.targetOutsideOutline(name, want)
		if t != nil {
			return t, nil
		}
		if u, ok := errors.AsType[*unresolvedNameError](err); ok {
			unresolved = u
		} else if err != nil {
			return nil, err
		}
	}
	switch len(exact) {
	case 0:
		if unresolved != nil && len(unresolved.several) > 0 {
			return nil, &api.Error{Code: api.CodeBadRequest, Message: fmt.Sprintf("%s is written for %d symbols; address one by the path, line and column of a place it is written:\n%s%s", name, len(unresolved.several), strings.Join(unresolved.several, "\n"), q.unread())}
		}
		message := fmt.Sprintf("no symbol is named %s in %s", name, within)
		if unresolved != nil && unresolved.passed {
			message += fmt.Sprintf(", and not every place .%s is written was asked about: address it by the path, line and column of one", last)
		}
		if inside := slices.DeleteFunc(found, func(s symbol) bool { return !near(s) }); len(inside) > 0 {
			message += fmt.Sprintf(". Named %s inside something else:\n%s", last, q.describe(inside))
		}
		return nil, &api.Error{Code: api.CodeNotFound, Message: message + q.unread()}
	case 1:
	default:
		return nil, &api.Error{Code: api.CodeBadRequest, Message: fmt.Sprintf("%s names %d symbols; address one with its file before the name, as path:%s, or by path, line and column:\n%s%s", name, len(exact), name, q.describe(exact), q.unread())}
	}

	one := exact[0]
	server := by[one.file]
	// A scan reads a file with whichever server of its kind is at hand. The
	// symbol is then asked about as if it had been addressed with its file.
	if path == "" {
		var err error
		if server, err = q.serve(one.file); err != nil {
			return nil, err
		}
	}
	return &target{place: one.place, server: server, name: last, declared: true}, nil
}

func (q *query) targetOutsideOutline(name string, want []string) (*target, error) {
	if t, err := q.targetByUse(name, want); t != nil || err != nil {
		return t, err
	}
	if t, err := q.targetBySearch(name, want); t != nil || err != nil {
		return t, err
	}
	if len(want) > 1 {
		return q.member(want)
	}
	return nil, nil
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
	leads := make([][]place, len(symbols))
	err := each(len(symbols), func(i int) error {
		at, server := symbols[i].place, by[symbols[i].file]
		if !server.Offers(defines.method, defines.capability) {
			return nil
		}
		var err error
		leads[i], err = q.definitionAt(server, at)
		return err
	})
	if err != nil {
		return nil, err
	}
	for i := range symbols {
		for j, other := range symbols {
			if j == i || !slices.Contains(leads[i], other.place) {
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

// mentioned is where a symbol's name is written under its server's root: the
// files, in path order, and the places in each.
type mentioned struct {
	files []string
	at    map[string][]position
}

// mentions finds every file under a symbol's server's root that has the
// symbol's name in its text as a whole word, on disk or in an open document,
// among the files the server serves. A server that answers for the projects
// of the files it is shown is shown each, so that it has loaded every project
// that could use the symbol. Files it can't be shown, and files past the
// limit, are left in the query's gaps.
func (q *query) mentions(t *target) (mentioned, error) {
	server := t.server
	onDisk, err := workspace.Mentioning(q.ctx, q.folder, workspace.Mention{Text: t.name, CaseSensitive: true, WholeWord: true})
	if err != nil {
		return mentioned{}, err
	}
	files := slices.Concat(onDisk, q.code.files.Open(q.folder))
	slices.Sort(files)
	var (
		found   = mentioned{at: map[string][]position{}}
		outside = map[string][]string{}
	)
	for _, rel := range slices.Compact(files) {
		file := filepath.Join(q.folder, rel)
		if server.Language(file) == "" {
			continue
		}
		if !server.Within(file) {
			if _, has := slices.BinarySearch(onDisk, rel); has {
				outside[server.Package(file)] = append(outside[server.Package(file)], file)
			}
			continue
		}
		lines, err := q.lines(server, file)
		if err != nil {
			return mentioned{}, err
		}
		if at := occurrences(lines, t.name); len(at) > 0 {
			found.at[file], found.files = at, append(found.files, file)
		}
	}
	q.skipOutsideRoot(server, outside)
	if most := limit(server); len(found.files) > most {
		q.skipFiles("", found.files[most:], fmt.Sprintf("over the %d files a call takes up with %s", most, server.Name()))
		found.files = found.files[:most]
	}
	if server.LoadsRoot() {
		return found, nil
	}
	return found, server.Show(found.files...)
}

// skipOutsideRoot leaves in the query's gaps the packages that hold files a server
// serves outside its root, where it can't be shown them, each with the files.
func (q *query) skipOutsideRoot(server *language.Server, outside map[string][]string) {
	for dir, files := range outside {
		q.gap(fmt.Sprintf("%s in %s", count(len(files), "file"), q.rel(dir)), fmt.Sprintf("outside %s, the root of %s", q.rel(server.Root()), server.Name()), files...)
	}
}
