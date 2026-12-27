package code

import (
	"cmp"
	"encoding/json/v2"
	"errors"
	"fmt"
	"maps"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"unicode/utf8"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/modules/language"
	"github.com/interfaces-lab/nyte/server/workspace"
)

const (
	writtenLimit       = 24
	writtenPlacesLimit = 64
	receiversAsked     = 8
)

var (
	finds  = operation{"find", "workspace/symbol", "workspaceSymbolProvider"}
	typing = operation{"type", "textDocument/typeDefinition", "typeDefinitionProvider"}
)

func (q *query) inside(file string) bool { return q.rel(file) != file }

// What is declared anywhere else is not the folder's to change, and neither is
// what is installed in it, though git may not ignore it yet.
func (q *query) ours(file string) (bool, error) {
	if !q.inside(file) || slices.Contains(strings.Split(q.rel(file), "/"), "node_modules") {
		return false, nil
	}
	ignored, err := workspace.Ignores(q.ctx, q.folder, q.rel(file))
	return !ignored, err
}

type writtenFile struct {
	file   string
	server *language.Server
	at     []position
	taken  int
}

func (q *query) singleDeclared(last string, prior scanned) (place, bool, error) {
	if prior.hadGaps {
		return place{}, false, nil
	}
	files, err := q.mentionedFiles([]workspace.Mention{{Text: last, CaseSensitive: true, WholeWord: true}})
	if err != nil || len(files) > askLimit {
		return place{}, false, err
	}
	var remaining []string
	for _, rel := range files {
		if !prior.read[filepath.Join(q.folder, rel)] {
			remaining = append(remaining, rel)
		}
	}
	all := slices.Clone(prior.symbols)
	by := maps.Clone(prior.by)
	if by == nil {
		by = map[string]*language.Server{}
	}
	if len(remaining) > 0 {
		near := func(s symbol) bool { return len(s.path) > 0 && s.path[len(s.path)-1] == last }
		sub := q.fork()
		more, err := sub.scanFiles(remaining, near)
		if err != nil || more.none != nil || more.hadGaps {
			return place{}, false, err
		}
		all = append(all, more.symbols...)
		maps.Copy(by, more.by)
	}
	if len(all) == 0 {
		return place{}, false, nil
	}
	if len(all) > 1 {
		sub := q.fork()
		all, err = sub.distinct(all, by)
		if err != nil {
			return place{}, false, err
		}
	}
	if len(all) != 1 {
		return place{}, false, nil
	}
	return all[0].place, true, nil
}

func (q *query) trySingleDeclared(only place, last string, shift int, inFiles []writtenFile) (*target, error) {
	asked := 0
	for round := 0; asked < writtenPlacesLimit; round++ {
		added := false
		for i := range inFiles {
			if asked >= writtenPlacesLimit {
				break
			}
			if round >= len(inFiles[i].at) {
				continue
			}
			f := &inFiles[i]
			if !f.server.LoadsRoot() {
				if err := f.server.Show(f.file); err != nil {
					return nil, err
				}
			}
			pos := f.at[round]
			pos.Character += shift
			check := []use{{file: f.file, at: pos, server: f.server}}
			if err := q.leading(defines.method, check); err != nil {
				return nil, err
			}
			asked++
			added = true
			if check[0].refused {
				return nil, nil
			}
			if len(check[0].leads) == 0 {
				continue
			}
			if len(check[0].leads) == 1 && check[0].leads[0] == only {
				server, err := q.serve(only.file)
				if err != nil {
					return nil, err
				}
				return &target{place: only, server: server, name: last, declared: true}, nil
			}
			return nil, nil
		}
		if !added {
			break
		}
	}
	return nil, nil
}

func (q *query) targetByUse(name string, want []string, forEdit bool, prior scanned) (*target, unresolved, error) {
	last, reader := want[len(want)-1], q.reader()
	files, err := q.mentioning(name)
	if err != nil {
		return nil, unresolved{}, err
	}
	var (
		inFiles []writtenFile
		total   int
	)
	for _, rel := range files {
		file := filepath.Join(q.folder, rel)
		server, err := reader(file)
		if err != nil {
			return nil, unresolved{}, err
		}
		if server == nil || !defines.offeredBy(server) {
			continue
		}
		lines, err := q.lines(server, file)
		if err != nil {
			return nil, unresolved{}, err
		}
		if at := occurrences(lines, name); len(at) > 0 {
			inFiles = append(inFiles, writtenFile{file: file, server: server, at: at})
			total += len(at)
		}
	}
	shift := units(name[:len(name)-len(last)])
	// If only one declaration in the folder has the last name, the first
	// written place leading there proves the symbol without sampling the rest.
	if len(want) > 1 && len(inFiles) > 0 {
		only, hasOnly, err := q.singleDeclared(last, prior)
		if err != nil {
			return nil, unresolved{}, err
		}
		if hasOnly {
			t, err := q.trySingleDeclared(only, last, shift, inFiles)
			if err != nil || t != nil {
				return t, unresolved{}, err
			}
		}
	}
	// Take the first place of every file before the second of any so one busy
	// file cannot crowd out other files before the limit is hit.
	var asked []use
	for round := 0; len(asked) < writtenPlacesLimit; round++ {
		added := false
		for i := range inFiles {
			if len(asked) >= writtenPlacesLimit {
				break
			}
			if round >= len(inFiles[i].at) {
				continue
			}
			pos := inFiles[i].at[round]
			pos.Character += shift
			asked = append(asked, use{file: inFiles[i].file, at: pos, server: inFiles[i].server})
			inFiles[i].taken++
			added = true
		}
		if !added {
			break
		}
	}
	var cutFiles []string
	for _, f := range inFiles {
		if f.taken > 0 && !f.server.LoadsRoot() {
			if err := f.server.Show(f.file); err != nil {
				return nil, unresolved{}, err
			}
		}
		if f.taken < len(f.at) {
			cutFiles = append(cutFiles, f.file)
		}
	}
	found, several, refusedFiles, err := q.meant(last, asked)
	if err != nil {
		return nil, unresolved{}, err
	}
	cutNote := ""
	if len(cutFiles) > 0 {
		cutNote = fmt.Sprintf("read at %d of the %d places it is written", len(asked), total)
	}
	if found != nil {
		if len(refusedFiles) > 0 {
			q.skipFiles("", refusedFiles, "the server would not say which symbol "+name+" is there")
		}
		if len(cutFiles) > 0 {
			if forEdit {
				q.skipFiles("", cutFiles, cutNote)
			} else {
				q.other = cutNote
			}
		}
		return found, unresolved{}, nil
	}
	return nil, unresolved{several: several, passed: len(cutFiles) > 0, passedName: name, refused: refusedFiles, cut: cutFiles, cutNote: cutNote}, nil
}

func (q *query) targetBySearch(name string, want []string) (*target, unresolved, error) {
	last, reader := want[len(want)-1], q.reader()
	files, err := q.mentioning(want[0])
	if err != nil {
		return nil, unresolved{}, err
	}
	type known struct {
		place
		server *language.Server
	}
	var (
		candidates []known
		rows       = map[string]bool{}
	)
	for _, rel := range files {
		row := q.code.language.Named(filepath.Join(q.folder, rel))
		if rows[row] {
			continue
		}
		rows[row] = true
		server, err := reader(filepath.Join(q.folder, rel))
		if err != nil {
			return nil, unresolved{}, err
		}
		if server == nil || !finds.offeredBy(server) {
			continue
		}
		answer, err := server.Request(q.ctx, finds.method, map[string]string{"query": name})
		if refused(err) {
			continue
		}
		if err != nil {
			return nil, unresolved{}, err
		}
		var listed []struct {
			Name          string `json:"name"`
			ContainerName string `json:"containerName"`
			Location      struct {
				URI   string `json:"uri"`
				Range struct {
					Start position `json:"start"`
				} `json:"range"`
			} `json:"location"`
		}
		if err := json.Unmarshal(answer, &listed); err != nil {
			return nil, unresolved{}, fmt.Errorf("%s answered %s with what isn't a list of symbols: %w", server.Name(), finds.method, err)
		}
		for _, each := range listed {
			file, ok := q.file(each.Location.URI)
			own := parts(each.Name)
			full := slices.Concat(parts(each.ContainerName), own)
			if !ok || len(own) == 0 || !hasSuffix(want, own) || !hasSuffix(full, want) {
				continue
			}
			candidates = append(candidates, known{place{file: file, at: each.Location.Range.Start}, server})
		}
	}
	slices.SortFunc(candidates, func(a, b known) int {
		return cmp.Or(comparePlaces(a.place, b.place), cmp.Compare(a.server.Name(), b.server.Name()))
	})
	candidates = slices.CompactFunc(candidates, func(a, b known) bool { return a.place == b.place })
	if len(candidates) == 1 {
		return &target{place: candidates[0].place, server: candidates[0].server, name: last, declared: true}, unresolved{}, nil
	}
	if len(candidates) > 1 {
		several := make([]string, len(candidates))
		for i, each := range candidates {
			several[i] = fmt.Sprintf("%s:%d:%d", q.rel(each.file), each.at.Line+1, each.at.Character+1)
		}
		return nil, unresolved{several: several}, nil
	}
	return nil, unresolved{}, nil
}

func hasSuffix(a, b []string) bool {
	return len(a) >= len(b) && slices.Equal(a[len(a)-len(b):], b)
}

type use struct {
	place
	server  *language.Server
	leads   []place
	refused bool
}

func (q *query) mentioning(text string) ([]string, error) {
	found, err := workspace.Mentioning(q.ctx, q.folder, workspace.Mention{Text: text, CaseSensitive: true, WholeWord: true})
	if err != nil {
		return nil, err
	}
	files := slices.Concat(found, q.code.files.Open(q.folder))
	slices.Sort(files)
	files = slices.DeleteFunc(slices.Compact(files), func(rel string) bool {
		info, err := os.Stat(filepath.Join(q.folder, rel))
		return q.code.language.Named(filepath.Join(q.folder, rel)) == "" || err == nil && info.Size() > sizeLimit
	})
	return files, nil
}

func (q *query) reader() func(file string) (*language.Server, error) {
	readers := map[language.ProviderKey]*language.Server{}
	return func(file string) (*language.Server, error) {
		key, err := q.providerKey(file)
		if err != nil {
			return nil, err
		}
		if server, ok := readers[key]; ok {
			return server, nil
		}
		server, err := q.serve(file)
		if _, ok := unavailableAnswer(err); ok {
			return nil, nil
		}
		if err == nil {
			readers[key] = server
		}
		return server, err
	}
}

func (q *query) leading(method string, asked []use) error {
	return each(len(asked), func(i int) error {
		err := q.askShowingOnRefusal(asked[i].server, asked[i].file, func() (err error) {
			asked[i].leads, err = q.places(asked[i].server, method, asked[i].place, nil)
			return err
		})
		if refused(err) {
			asked[i].refused = true
			return nil
		}
		slices.SortFunc(asked[i].leads, comparePlaces)
		asked[i].leads = slices.Compact(asked[i].leads)
		return err
	})
}

func (q *query) meant(name string, asked []use) (found *target, several, refusedFiles []string, err error) {
	if err := q.leading(defines.method, asked); err != nil {
		return nil, nil, nil, err
	}
	var named []use
	for _, each := range asked {
		if each.refused {
			refusedFiles = append(refusedFiles, each.file)
			continue
		}
		if len(each.leads) > 0 && !slices.ContainsFunc(named, func(n use) bool { return slices.Equal(n.leads, each.leads) }) {
			named = append(named, each)
		}
	}
	slices.Sort(refusedFiles)
	refusedFiles = slices.Compact(refusedFiles)
	switch len(named) {
	case 0:
		return nil, nil, refusedFiles, nil
	case 1:
		one := named[0]
		// Declarations inside the folder resolve to the declaration; external ones stay at the use site.
		if to := one.leads[0]; len(one.leads) == 1 {
			own, err := q.ours(to.file)
			if err != nil {
				return nil, nil, nil, err
			}
			if own {
				server, err := q.serve(to.file)
				return &target{place: to, server: server, name: name, declared: true}, nil, refusedFiles, err
			}
		}
		return &target{place: one.place, server: one.server, name: name}, nil, refusedFiles, nil
	}
	for _, each := range named {
		several = append(several, fmt.Sprintf("%s:%d:%d, written at %s:%d:%d", q.rel(each.leads[0].file), each.leads[0].at.Line+1, each.leads[0].at.Character+1, q.rel(each.file), each.at.Line+1, each.at.Character+1))
	}
	return nil, several, refusedFiles, nil
}

type receiverCall struct {
	receiver place
	member   place
	server   *language.Server
}

func (q *query) member(want []string) (*target, unresolved, error) {
	last := want[len(want)-1]
	// Fork so failures resolving the receiver type do not leak into the member's gaps.
	sub := q.fork()
	of, err := sub.target(symbolParams{Symbol: strings.Join(want[:len(want)-1], ".")})
	if _, ok := unavailableAnswer(err); ok {
		return nil, unresolved{}, nil
	}
	if said, ok := errors.AsType[*api.Error](err); ok && (said.Code == api.CodeNotFound || said.Code == api.CodeBadRequest) {
		return nil, unresolved{}, nil
	}
	if err != nil || !defines.offeredBy(of.server) {
		return nil, unresolved{}, err
	}
	types := []use{{place: of.place, server: of.server}}
	if err := q.leading(defines.method, types); err != nil {
		return nil, unresolved{}, err
	}
	declared := types[0].leads
	if of.declared {
		declared = append(declared, of.place)
	}

	files, err := q.mentioning(last)
	if err != nil {
		return nil, unresolved{}, err
	}
	near, err := q.mentioning(want[len(want)-2])
	if err != nil {
		return nil, unresolved{}, err
	}
	slices.SortStableFunc(files, func(a, b string) int {
		_, first := slices.BinarySearch(near, a)
		_, second := slices.BinarySearch(near, b)
		switch {
		case first == second:
			return 0
		case first:
			return -1
		}
		return 1
	})
	var (
		reader  = q.reader()
		calls   []receiverCall
		dotted  = regexp.MustCompile(`([\pL\pN_$]+)\.` + regexp.QuoteMeta(last))
		entered = 0
		passed  = false
	)
	for _, rel := range files {
		if entered >= writtenLimit {
			passed = true
			break
		}
		file := filepath.Join(q.folder, rel)
		server, err := reader(file)
		if err != nil {
			return nil, unresolved{}, err
		}
		if server == nil || !typing.offeredBy(server) || !defines.offeredBy(server) {
			continue
		}
		lines, err := q.lines(server, file)
		if err != nil {
			return nil, unresolved{}, err
		}
		inFile, more := receiversIn(lines, file, dotted, last)
		if more {
			passed = true
		}
		if len(inFile) == 0 {
			continue
		}
		for i := range inFile {
			inFile[i].server = server
		}
		calls = append(calls, inFile...)
		if entered++; !server.LoadsRoot() {
			if err := server.Show(file); err != nil {
				return nil, unresolved{}, err
			}
		}
	}
	receivers := make([]use, len(calls))
	for i, c := range calls {
		receivers[i] = use{place: c.receiver, server: c.server}
	}
	if err := q.leading(typing.method, receivers); err != nil {
		return nil, unresolved{}, err
	}
	var uses []use
	for i, c := range calls {
		if slices.ContainsFunc(receivers[i].leads, func(to place) bool { return slices.Contains(declared, to) }) {
			uses = append(uses, use{place: c.member, server: c.server})
		}
	}
	found, several, refusedFiles, err := q.meant(last, uses)
	if err != nil {
		return nil, unresolved{}, err
	}
	if found != nil {
		if len(refusedFiles) > 0 {
			q.skipFiles("", refusedFiles, "the server would not say which symbol "+strings.Join(want, ".")+" is there")
		}
		return found, unresolved{}, nil
	}
	return nil, unresolved{several: several, passed: passed, passedName: "." + last}, nil
}

func receiversIn(lines []string, file string, dotted *regexp.Regexp, last string) (found []receiverCall, more bool) {
	seen := map[string]bool{}
	for n, line := range lines {
		for _, at := range dotted.FindAllStringSubmatchIndex(line, -1) {
			name := line[at[2]:at[3]]
			if next, _ := utf8.DecodeRuneInString(line[at[1]:]); at[1] < len(line) && isNameRune(next) {
				continue
			}
			if seen[name] || len(seen) == receiversAsked {
				more = true
				continue
			}
			seen[name] = true
			found = append(found, receiverCall{
				receiver: place{file: file, at: position{Line: n, Character: units(line[:at[2]])}},
				member:   place{file: file, at: position{Line: n, Character: units(line[:at[1]-len(last)])}},
			})
		}
	}
	return found, more
}

const referencesLimit = 1000
