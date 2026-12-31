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
	// Showing a file may load a project; asking a root-loading server costs it one package check.
	showLimit = 1000
	askLimit  = 1000
	asking    = 16
	sizeLimit = 512 << 10
	textLimit = 400
	listLimit = 50
	saidLimit = 160
)

type operation struct{ name, method, capability string }

func (op operation) offeredBy(s *language.Server) bool {
	return s.Offers(op.method, op.capability)
}

func textDoc(file string) map[string]string {
	return map[string]string{"uri": language.URI(file)}
}

func textDocPos(at place) map[string]any {
	return map[string]any{"textDocument": textDoc(at.file), "position": at.at}
}

var (
	outlines = operation{"symbols", "textDocument/documentSymbol", "documentSymbolProvider"}
	defines  = operation{"definition", "textDocument/definition", "definitionProvider"}
	refers   = operation{"references", "textDocument/references", "referencesProvider"}
	// operations is listed in the order code.status reports them.
	operations = []operation{
		defines,
		refers,
		outlines,
		checks,
		renames,
		relocates,
		implements,
		opCallers,
		opCallees,
		above,
		below,
		acts,
	}
)

type query struct {
	ctx    context.Context
	code   *Code
	folder string
	roots  []string
	*queryResources
	gaps  []Unchecked
	other string
	own   *checking
}

type queryResources struct {
	serversMu sync.Mutex
	servers   []*language.Server
	dirKeys   map[dirRow]language.ProviderKey
	// guarded is what providers ran without because a folder isn't trusted.
	guarded    []string
	texts      map[string][]string
	unloadedMu sync.Mutex
	// unloaded is the files a server refused until shown in this query; findTwins trusts only these when the server is whole.
	unloaded map[servedFile]bool
	unused   string
	without  []string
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
		path       []string
		raw        string
		kind       int
		start, end position
		detail     string
	}
	target struct {
		place
		server   *language.Server
		name     string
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

// fork shares servers and cached text with q while isolating gaps.
func (q *query) fork() *query {
	return &query{ctx: q.ctx, code: q.code, folder: q.folder, roots: q.roots, queryResources: q.queryResources}
}

func (q *query) hold(server *language.Server) {
	q.serversMu.Lock()
	q.servers = append(q.servers, server)
	q.serversMu.Unlock()
}

func (q *query) done() {
	for _, server := range q.held() {
		server.Release()
	}
}

// keep is done for a question an editor asks again: its servers keep the
// files they were shown, as Keep says, and so the projects they loaded.
func (q *query) keep() {
	for _, server := range q.held() {
		server.Keep()
	}
}

func (q *query) held() []*language.Server {
	q.serversMu.Lock()
	defer q.serversMu.Unlock()
	servers := q.servers
	q.servers = nil
	return servers
}

func (q *query) providerKey(file string) (language.ProviderKey, error) {
	dr := dirRow{filepath.Dir(file), q.code.language.Named(file)}
	if key, ok := q.dirKeys[dr]; ok {
		return key, nil
	}
	rel, err := filepath.Rel(q.folder, file)
	if err != nil {
		return language.ProviderKey{}, err
	}
	key, err := q.code.language.ProviderFor(q.ctx, q.folder, rel)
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

// unavailableError ends a lookup with an unavailable answer instead of a
// result. Handlers turn it into their result with unavailableAnswer; it is
// never a refusal (see refused). state is the provider's state, for
// code.status, and cause the *language.UnservedError it comes of, if one.
type unavailableError struct {
	answer Answer
	state  language.State
	cause  error
}

func (e *unavailableError) Error() string { return e.answer.Reason }
func (e *unavailableError) Unwrap() error { return e.cause }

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
	// A failed provider was started, without unused folder declarations.
	if unserved, ok := errors.AsType[*language.UnservedError](err); ok {
		if unserved.State == language.StateFailed {
			if err := q.noteDeclarationUnused(unserved.Server); err != nil {
				return nil, err
			}
		}
		return nil, &unavailableError{answer: q.unservedAnswer(unserved), state: unserved.State, cause: unserved}
	}
	if err != nil {
		return nil, err
	}
	q.hold(server)
	if without := server.Without(); without != "" {
		if note := server.Name() + " " + without; !slices.Contains(q.guarded, note) {
			q.guarded = append(q.guarded, note)
			slices.Sort(q.guarded)
		}
	}
	return server, q.noteDeclarationUnused(server.Name())
}

func (q *query) unavailable(provider, reason string) Answer {
	return Answer{State: Unavailable, Provider: provider, Reason: q.relativeIn(reason), Declared: q.unused, Untrusted: strings.Join(q.guarded, "; ")}
}

func (q *query) relativeIn(reason string) string {
	for _, root := range q.roots {
		reason = strings.ReplaceAll(reason, language.URI(root)+"/", "")
		// Strip the prefix only where a path starts: at the beginning, or after
		// space, a quote or punctuation. /mnt/repo/x stays when the folder is /repo.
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

func (q *query) unservedAnswer(unserved *language.UnservedError) Answer {
	switch {
	case unserved.Server == "":
		return q.unavailable("", unserved.Error())
	case unserved.State == language.StateMissing:
		return q.unavailable(unserved.Server, fmt.Sprintf("%s is not installed: install %s", unserved.Server, unserved.Why))
	case unserved.State == language.StateUntrusted:
		return q.unavailable(unserved.Server, fmt.Sprintf("%s is not started: %s", unserved.Server, unserved.Why))
	}
	return q.unavailable(unserved.Server, firstLine(unserved.Why))
}

func (q *query) lacks(server *language.Server, op operation) Answer {
	return q.unavailable(server.Name(), fmt.Sprintf("%s has no %s", server.Name(), op.capability))
}

func refused(err error) bool {
	said, ok := errors.AsType[*api.Error](err)
	return ok && said.Code == api.CodeBadRequest
}

func firstLine(said string) string {
	said, _, _ = strings.Cut(strings.TrimSpace(said), "\n")
	return text.Truncate(said, saidLimit)
}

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

// askShowingOnRefusal retries after showing the file; files outside the server root cannot be shown.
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

// referencesAt, definitionAt and outlineAt ask through askShowingOnRefusal:
// a refused file is shown, recorded as unloaded, and asked again.
func (q *query) referencesAt(server *language.Server, at place) ([]place, error) {
	var found []place
	err := q.askShowingOnRefusal(server, at.file, func() (err error) {
		found, err = q.places(server, refers.method, at, includeDeclaration)
		return err
	})
	return found, err
}

func (q *query) definitionAt(server *language.Server, at place) ([]place, error) {
	var found []place
	err := q.askShowingOnRefusal(server, at.file, func() (err error) {
		found, err = q.places(server, defines.method, at, nil)
		return err
	})
	return found, err
}

func (q *query) outlineAt(server *language.Server, file string) ([]symbol, error) {
	var found []symbol
	err := q.askShowingOnRefusal(server, file, func() (err error) {
		found, err = q.outline(server, file)
		return err
	})
	return found, err
}

func limit(server *language.Server) int {
	if server.LoadsRoot() {
		return askLimit
	}
	return showLimit
}

func otherSymbols(n int, name string) string {
	if n == 1 {
		return "1 other symbol ends in " + name
	}
	return fmt.Sprintf("%d other symbols end in %s", n, name)
}

func (q *query) answer(provider, checked string) Answer {
	if q.other != "" {
		if checked != "" {
			checked += "; "
		}
		checked += q.other
	}
	if len(q.gaps) == 0 {
		return Answer{State: Complete, Provider: provider, Checked: checked, Declared: q.unused, Untrusted: strings.Join(q.guarded, "; ")}
	}
	slices.SortFunc(q.gaps, Unchecked.Compare)
	return Answer{State: Partial, Provider: provider, Checked: checked, Unchecked: slices.CompactFunc(q.gaps, Unchecked.Same), Declared: q.unused, Untrusted: strings.Join(q.guarded, "; ")}
}

func (q *query) gap(what, why string, files ...string) {
	left := Unchecked{What: what, Why: q.relativeIn(why)}
	for _, file := range files {
		left.Files = append(left.Files, q.rel(file))
	}
	slices.Sort(left.Files)
	left.Files = slices.Compact(left.Files)
	q.gaps = append(q.gaps, left)
}

func (q *query) skipFiles(of string, files []string, why string) {
	if of == "" && len(files) == 1 {
		q.gap(q.firstAndCount(files), why)
		return
	}
	q.gap(of+q.firstAndCount(files), why, files...)
}

// A server treats a missing file as empty, so refuse it here.
func (q *query) present(file string) error {
	if _, err := os.Stat(file); err == nil || slices.Contains(q.code.files.Open(q.folder), filepath.FromSlash(q.rel(file))) {
		return nil
	}
	return &api.Error{Code: api.CodeNotFound, Message: q.rel(file) + " is not there"}
}

func (q *query) rel(file string) string {
	for _, root := range q.roots {
		if rel, err := filepath.Rel(root, file); err == nil && filepath.IsLocal(rel) {
			return filepath.ToSlash(rel)
		}
	}
	return file
}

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
	lines, _ := q.lines(server, at.file) // a location without its line's text is still a location
	return q.locationIn(lines, at)
}

func comparePlaces(a, b place) int {
	return cmp.Or(cmp.Compare(a.file, b.file), cmp.Compare(a.at.Line, b.at.Line), cmp.Compare(a.at.Character, b.at.Character))
}

func (q *query) places(server *language.Server, method string, at place, more map[string]any) ([]place, error) {
	params := textDocPos(at)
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

// Map symlinked roots back to the caller's folder path.
func (q *query) file(uri string) (string, bool) {
	file, ok := language.Path(uri)
	for _, root := range q.roots[1:] {
		if rel, err := filepath.Rel(root, file); ok && err == nil && filepath.IsLocal(rel) {
			file = filepath.Join(q.folder, rel)
		}
	}
	return file, ok
}

func (q *query) outline(server *language.Server, file string) ([]symbol, error) {
	answer, err := server.Request(q.ctx, outlines.method, map[string]any{"textDocument": textDoc(file)})
	if err != nil {
		return nil, err
	}
	type span struct {
		Start position `json:"start"`
		End   position `json:"end"`
	}
	// Servers return nested documentSymbols or flat SymbolInformation rows.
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
	supports     func(*language.Server) *Answer
	skipFile     func(*language.Server, string) (why string, skip bool)
	limit        func(*language.Server) int
	limitVerb    string
	nameUnserved func(file string) bool
}

// route gives each file to the running server for its language, starting one
// per language as needed, and returns the files to ask with their servers,
// the files left out by reason, and the answer for each provider that can't
// serve them. policy.supports refuses a whole provider; skipFile leaves out
// one file, named under why unless why is empty; nameUnserved, when set,
// says which files of an unserved provider are named.
func (q *query) route(files []string, policy routePolicy) (asks []routed, unread map[string][]string, unserved map[language.ProviderKey]Answer, err error) {
	readers := map[language.ProviderKey]*language.Server{}
	taken := map[language.ProviderKey]int{}
	unserved = map[language.ProviderKey]Answer{}
	unread = map[string][]string{}
	record := func(file, why string) {
		if policy.nameUnserved == nil || policy.nameUnserved(file) {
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

type scanned struct {
	symbols []symbol
	by      map[string]*language.Server
	read    map[string]bool
	files   int
	hadGaps bool
	none    *Answer
}

func (q *query) mentionedFiles(looked []workspace.Mention) ([]string, error) {
	var files []string
	for i, each := range looked {
		found, err := workspace.Mentioning(q.ctx, q.folder, each)
		if err != nil {
			return nil, err
		}
		if i > 0 {
			found = slices.DeleteFunc(found, func(file string) bool { _, has := slices.BinarySearch(files, file); return !has })
		}
		files = found
	}
	files = append(files, q.code.files.Open(q.folder)...)
	slices.Sort(files)
	return slices.DeleteFunc(slices.Compact(files), func(file string) bool { return q.code.language.Named(filepath.Join(q.folder, file)) == "" }), nil
}

func (q *query) scan(looked []workspace.Mention, keep func(symbol) bool) (scanned, error) {
	files, err := q.mentionedFiles(looked)
	if err != nil {
		return scanned{}, err
	}
	return q.scanFiles(files, keep)
}

func (q *query) scanFiles(files []string, keep func(symbol) bool) (scanned, error) {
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
			if !outlines.offeredBy(server) {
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
	result := scanned{by: map[string]*language.Server{}, read: map[string]bool{}, hadGaps: len(unread) > 0}
	for i, r := range reads {
		if results[i].refusal != "" {
			unread[results[i].refusal] = append(unread[results[i].refusal], r.file)
			continue
		}
		result.files++
		result.read[r.file] = true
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

type unresolved struct {
	several    []string
	passed     bool
	passedName string
	refused    []string
	cut        []string
	cutNote    string
}

func (q *query) severalWrittenError(name string, want []string, u unresolved) error {
	more := ""
	if u.passed {
		more = fmt.Sprintf("; not every place %s is written was asked about, so there may be more", cmp.Or(u.passedName, "."+want[len(want)-1]))
	}
	return &api.Error{Code: api.CodeBadRequest, Message: fmt.Sprintf("%s is written for %d symbols%s; address one by the path, line and column of a place it is written:\n%s%s", name, len(u.several), more, strings.Join(u.several, "\n"), q.unread())}
}

func (q *query) target(p symbolParams) (*target, error) {
	return q.resolveTarget(p, false)
}

func (q *query) targetForEdit(p symbolParams) (*target, error) {
	return q.resolveTarget(p, true)
}

func (q *query) resolveTarget(p symbolParams, forEdit bool) (*target, error) {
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
	return q.targetNamed(path, name, want, forEdit)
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

// matchOutline picks symbols whose path ends in want. When any path is want
// in full, only those are kept unless keepAll is set; others counts the longer
// paths left out.
func (q *query) matchOutline(found []symbol, by map[string]*language.Server, want []string, keepAll bool) (kept []symbol, others int, err error) {
	matched := slices.DeleteFunc(slices.Clone(found), func(s symbol) bool { return !hasSuffix(s.path, want) })
	if len(matched) > 1 {
		if matched, err = q.distinct(matched, by); err != nil {
			return nil, 0, err
		}
	}
	if keepAll || !slices.ContainsFunc(matched, func(s symbol) bool { return len(s.path) == len(want) }) {
		return matched, 0, nil
	}
	for _, s := range matched {
		if len(s.path) == len(want) {
			kept = append(kept, s)
		} else {
			others++
		}
	}
	return kept, others, nil
}

func (q *query) targetNamed(path, name string, want []string, forEdit bool) (*target, error) {
	last := want[len(want)-1]
	near := func(s symbol) bool { return len(s.path) > 0 && s.path[len(s.path)-1] == last }

	var (
		found  []symbol
		by     = map[string]*language.Server{}
		within string
		read   scanned
	)
	if path != "" {
		file := filepath.Join(q.folder, path)
		server, err := q.serve(file)
		if err != nil {
			return nil, err
		}
		if !outlines.offeredBy(server) {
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
		var err error
		if read, err = q.scan(looked, near); err != nil {
			return nil, err
		}
		if read.none != nil {
			return nil, &unavailableError{answer: *read.none}
		}
		found, by = read.symbols, read.by
		within = "the " + count(read.files, "file") + " that mention it"
	}

	// Unscoped edits keep every suffix match so a bare name never picks one symbol over others ending in it.
	kept, others, err := q.matchOutline(found, by, want, forEdit && path == "")
	if err != nil {
		return nil, err
	}
	// Try resolving symbols absent from outlines via uses, search, or embedded members.
	var missing unresolved
	if len(kept) == 0 && path == "" {
		t, u, err := q.targetOutsideOutline(name, want, forEdit, read)
		if t != nil || err != nil {
			return t, err
		}
		missing = u
	}
	switch len(kept) {
	case 0:
		if len(missing.several) > 0 {
			return nil, q.severalWrittenError(name, want, missing)
		}
		message := fmt.Sprintf("no symbol is named %s in %s", name, within)
		if missing.passed {
			message += fmt.Sprintf(", and not every place %s is written was asked about: address it by the path, line and column of one", cmp.Or(missing.passedName, "."+last))
		}
		if inside := slices.DeleteFunc(found, func(s symbol) bool { return !near(s) }); len(inside) > 0 {
			message += fmt.Sprintf(". Named %s inside something else:\n%s", last, q.describe(inside))
		}
		return nil, &api.Error{Code: api.CodeNotFound, Message: message + q.unread()}
	case 1:
	default:
		return nil, &api.Error{Code: api.CodeBadRequest, Message: fmt.Sprintf("%s names %d symbols; address one by its name path as listed (with its file before it, path:Name, where two files declare one), or by path, line and column:\n%s%s", name, len(kept), q.describe(kept), q.unread())}
	}

	one := kept[0]
	server := by[one.file]
	// The scan read the file with whichever server of its kind was at hand; ask it as if the file had been addressed.
	if path == "" {
		var err error
		if server, err = q.serve(one.file); err != nil {
			return nil, err
		}
	}
	if !forEdit && others > 0 {
		q.other = otherSymbols(others, name)
	}
	return &target{place: one.place, server: server, name: last, declared: true}, nil
}

func (q *query) targetOutsideOutline(name string, want []string, forEdit bool, prior scanned) (*target, unresolved, error) {
	var passed unresolved
	if t, u, err := q.targetByUse(name, want, forEdit, prior); t != nil || len(u.several) > 0 || err != nil {
		return t, u, err
	} else if u.passed || len(u.refused) > 0 || len(u.cut) > 0 {
		passed = u
	}
	recordPrior := func() {
		if len(passed.refused) > 0 {
			q.skipFiles("", passed.refused, "the server would not say which symbol "+name+" is there")
		}
		if len(passed.cut) > 0 {
			if forEdit {
				q.skipFiles("", passed.cut, passed.cutNote)
			} else {
				q.other = passed.cutNote
			}
		}
	}
	if t, u, err := q.targetBySearch(name, want); t != nil || len(u.several) > 0 || err != nil {
		if t != nil {
			recordPrior()
		}
		return t, u, err
	}
	if len(want) > 1 {
		if t, u, err := q.member(want); t != nil || len(u.several) > 0 || u.passed || err != nil {
			if t != nil {
				recordPrior()
			}
			return t, u, err
		}
	}
	return nil, passed, nil
}

// distinct collapses duplicate symbols (such as re-exports or overloads)
// when one's definition leads to another.
func (q *query) distinct(symbols []symbol, by map[string]*language.Server) ([]symbol, error) {
	same := make([]int, len(symbols))
	led := make([]bool, len(symbols))
	for i := range symbols {
		same[i] = i
	}
	leads := make([][]place, len(symbols))
	err := each(len(symbols), func(i int) error {
		at, server := symbols[i].place, by[symbols[i].file]
		if !defines.offeredBy(server) {
			return nil
		}
		var err error
		leads[i], err = q.definitionAt(server, at)
		if refused(err) {
			return nil
		}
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
			if same[k] != group {
				continue
			}
			if first < 0 || led[k] && !led[first] || led[k] == led[first] && len(symbols[k].path) < len(symbols[first].path) {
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

type mentioned struct {
	files []string
	at    map[string][]position
	// local is set when the name is known only inside a function of its file.
	local bool
}

// local says whether a name is known only inside a function of its file, as far
// as the server tells: a variable that is declared there, or a parameter. gopls
// lists no local in an outline. The TypeScript servers list the variables, and a
// parameter only where it makes a property of its class.
func (q *query) local(t *target) (bool, error) {
	server := t.server
	if !server.LoadsRoot() && server.Aliased() == "" || !outlines.offeredBy(server) || !defines.offeredBy(server) {
		return false, nil
	}
	said, err := q.said(server, t.place)
	kind, _, _ := strings.Cut(said, " ")
	if err != nil || !slices.Contains([]string{"var", "let", "const", "(parameter)"}, kind) {
		return false, err
	}
	symbols, err := q.outlineAt(server, t.file)
	if err != nil {
		return false, err
	}
	listed := func(at place) string {
		i := slices.IndexFunc(symbols, func(s symbol) bool { return s.place == at })
		if i < 0 {
			return ""
		}
		return kindName(symbols[i].kind)
	}
	inside := func(at place) bool {
		return slices.ContainsFunc(symbols, func(s symbol) bool {
			return s.place != at && s.holds(at.at) && slices.Contains([]string{"function", "method", "constructor", "variable", "constant"}, kindName(s.kind))
		})
	}
	if server.LoadsRoot() || kind == "(parameter)" {
		leads, err := q.definitionAt(server, t.place)
		return len(leads) > 0 && !slices.ContainsFunc(leads, func(to place) bool {
			return server.LoadsRoot() && (to.file != t.file || !inside(to)) || listed(to) != "" && inside(to)
		}), err
	}
	// The variable at a place that takes an object apart leads to the object's
	// member, and is marked with it, as is any other taken from there.
	same, err := server.Request(q.ctx, "textDocument/documentHighlight", textDocPos(t.place))
	if err != nil {
		return false, err
	}
	var marked []struct {
		Range workspace.Span `json:"range"`
	}
	err = json.Unmarshal(same, &marked)
	declared := false
	for _, each := range marked {
		at := place{t.file, position(each.Range.Start)}
		if is := listed(at); is != "variable" && is != "constant" {
			continue
		}
		if !inside(at) {
			return false, nil
		}
		declared = true
	}
	return declared, err
}

// said is the first line of code in what a server's hover says of a name, such
// as (parameter) name: string.
func (q *query) said(server *language.Server, at place) (string, error) {
	answer, err := server.Request(q.ctx, "textDocument/hover", textDocPos(at))
	_, code, _ := strings.Cut(string(answer), "```")
	_, code, _ = strings.Cut(code, `\n`)
	line, _, _ := strings.Cut(code, `\n`)
	return line, err
}

func (q *query) mentions(t *target) (mentioned, error) {
	server := t.server
	local, err := q.local(t)
	if err != nil && !refused(err) {
		return mentioned{}, err
	}
	onDisk, files := []string{}, []string{q.rel(t.file)}
	if !local {
		if onDisk, err = workspace.Mentioning(q.ctx, q.folder, workspace.Mention{Text: t.name, CaseSensitive: true, WholeWord: true}); err != nil {
			return mentioned{}, err
		}
		files = slices.Concat(onDisk, q.code.files.Open(q.folder))
	}
	slices.Sort(files)
	var (
		found   = mentioned{at: map[string][]position{}, local: local}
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
	// A server that loads the projects of the files it is shown is shown each,
	// so it has loaded every project that could use the symbol.
	if server.LoadsRoot() {
		return found, nil
	}
	return found, server.Show(found.files...)
}

func (q *query) skipOutsideRoot(server *language.Server, outside map[string][]string) {
	for dir, files := range outside {
		q.gap(fmt.Sprintf("%s in %s", count(len(files), "file"), q.rel(dir)), fmt.Sprintf("outside %s, the root of %s", q.rel(server.Root()), server.Name()), files...)
	}
}
