package code

import (
	"cmp"
	"encoding/json/v2"
	"errors"
	"fmt"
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

// writtenLimit is how many places a name path is written at that one call
// asks about to learn what it names: the first in each of as many files. A
// server that loads the projects of the files it is shown loads one for each.
const writtenLimit = 24

// receiversAsked is how many different names before a dot one file is asked
// about, to learn which are of a type.
const receiversAsked = 8

var (
	finds  = operation{"find", "workspace/symbol", "workspaceSymbolProvider"}
	typing = operation{"type", "textDocument/typeDefinition", "typeDefinitionProvider"}
)

// inside says a file is under the folder.
func (q *query) inside(file string) bool { return q.shown(file) != file }

// ours says a file is one of the folder's own: under it, and not one git
// ignores, as what a project depends on or builds is. What is declared in
// any other file is not the folder's to change.
func (q *query) ours(file string) (bool, error) {
	if !q.inside(file) {
		return false, nil
	}
	ignored, err := workspace.Ignores(q.ctx, q.folder, q.shown(file))
	return !ignored, err
}

// written finds the symbol a name path names when no outline under the
// folder has it: one declared outside the folder, or one the address names
// with more than its outline does, such as its package. It is nil when the
// name path names nothing a provider knows.
//
// The name path is first read as it is written at a use. The files under the
// folder where its names are written joined by dots are found, and a provider
// is asked what the last name is at the first place in each of the first of
// them, in path order. What they lead to is the symbol when they all lead to
// one thing. When they lead to several, several lists each with a place it
// is written at.
//
// When it is written nowhere that leads anywhere, the providers of the files
// that have the first of its names are asked for a symbol of that name, where
// they answer workspace/symbol.
func (q *query) written(name string, want []string) (found *target, several []string, err error) {
	last, reader := want[len(want)-1], q.reader()
	files, err := q.mentioning(name)
	if err != nil {
		return nil, nil, err
	}
	var asked []use
	for _, rel := range files {
		if len(asked) >= writtenLimit {
			break
		}
		file := filepath.Join(q.folder, rel)
		server, err := reader(file)
		if err != nil {
			return nil, nil, err
		}
		if server == nil || !server.Offers(defines.method, defines.capability) {
			continue
		}
		lines, err := q.lines(server, file)
		if err != nil {
			return nil, nil, err
		}
		at := occurrences(lines, name)
		if len(at) > 0 && !server.LoadsRoot() {
			if err := server.Show(file); err != nil {
				return nil, nil, err
			}
		}
		if len(at) > 0 {
			at[0].Character += units(name[:len(name)-len(last)])
			asked = append(asked, use{file: file, at: at[0], server: server})
		}
	}
	if found, several, err := q.meant(last, asked); found != nil || several != nil || err != nil {
		return found, several, err
	}

	// Written nowhere: a provider that searches what it has loaded by name
	// may know it. Its answer names a symbol in its own way, so the ones
	// taken are those named as the address is, or whose name is the end of
	// the address and whose container has the rest.
	files, err = q.mentioning(want[0])
	if err != nil {
		return nil, nil, err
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
		if rows[language.Named(rel)] {
			continue
		}
		rows[language.Named(rel)] = true
		server, err := reader(filepath.Join(q.folder, rel))
		if err != nil {
			return nil, nil, err
		}
		if server == nil || !server.Offers(finds.method, finds.capability) {
			continue
		}
		answer, err := server.Request(q.ctx, finds.method, map[string]string{"query": name})
		if refused(err) {
			continue
		}
		if err != nil {
			return nil, nil, err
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
			return nil, nil, fmt.Errorf("%s answered %s with what isn't a list of symbols: %w", server.Name(), finds.method, err)
		}
		for _, each := range listed {
			file, ok := q.file(each.Location.URI)
			own := parts(each.Name)
			full := slices.Concat(parts(each.ContainerName), own)
			if !ok || len(own) == 0 || len(own) > len(want) || len(full) < len(want) || !slices.Equal(own, want[len(want)-len(own):]) || !slices.Equal(full[len(full)-len(want):], want) && !slices.Equal(own, want) {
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
		return &target{place: candidates[0].place, server: candidates[0].server, name: last, declared: true}, nil, nil
	}
	for _, each := range candidates {
		several = append(several, fmt.Sprintf("%s:%d:%d", q.shown(each.file), each.at.Line+1, each.at.Character+1))
	}
	return nil, several, nil
}

// use is a place a name is written, and what its provider says it leads to.
type use struct {
	place
	server *language.Server
	leads  []place
}

// mentioning is the files under the folder that a server serves and that
// have a text as a whole word, on disk or in an open document, in path order.
func (q *query) mentioning(text string) ([]string, error) {
	found, err := workspace.Mentioning(q.ctx, q.folder, workspace.Mention{Text: text, CaseSensitive: true, WholeWord: true})
	if err != nil {
		return nil, err
	}
	files := slices.Concat(found, q.code.files.Open(q.folder))
	slices.Sort(files)
	files = slices.DeleteFunc(slices.Compact(files), func(rel string) bool {
		info, err := os.Stat(filepath.Join(q.folder, rel))
		return language.Named(rel) == "" || err == nil && info.Size() > sizeLimit
	})
	return files, nil
}

// reader answers with the server at hand for a file's kind, started for the
// first file of the kind it is asked for. It is nil when none serves it.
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

// leading asks for each use what it leads to, by a request that answers with
// places. A use its provider refuses to answer about leads nowhere.
func (q *query) leading(method string, asked []use) error {
	return each(len(asked), func(i int) error {
		err := q.asked(asked[i].server, asked[i].file, func() (err error) {
			asked[i].leads, err = q.places(asked[i].server, method, asked[i].place, nil)
			return err
		})
		if refused(err) {
			return nil
		}
		slices.SortFunc(asked[i].leads, comparePlaces)
		asked[i].leads = slices.Compact(asked[i].leads)
		return err
	})
}

// meant is the symbol that uses of a name lead to, when they lead to one
// thing. When they lead to several, several lists each with a place it is
// written at. Both are nil when they lead nowhere.
func (q *query) meant(name string, asked []use) (found *target, several []string, err error) {
	if err := q.leading(defines.method, asked); err != nil {
		return nil, nil, err
	}
	// The first use for each thing the name leads to stands for it.
	var named []use
	for _, each := range asked {
		if len(each.leads) > 0 && !slices.ContainsFunc(named, func(n use) bool { return slices.Equal(n.leads, each.leads) }) {
			named = append(named, each)
		}
	}
	switch len(named) {
	case 0:
		return nil, nil, nil
	case 1:
		one := named[0]
		// One declaration in a file of the folder's own is addressed as its
		// outline would address it. Anything else is addressed where it is
		// written.
		if to := one.leads[0]; len(one.leads) == 1 {
			own, err := q.ours(to.file)
			if err != nil {
				return nil, nil, err
			}
			if own {
				server, err := q.serve(to.file)
				return &target{place: to, server: server, name: name, declared: true}, nil, err
			}
		}
		return &target{place: one.place, server: one.server, name: name}, nil, nil
	}
	for _, each := range named {
		several = append(several, fmt.Sprintf("%s:%d:%d, written at %s:%d:%d", q.shown(each.leads[0].file), each.leads[0].at.Line+1, each.leads[0].at.Character+1, q.shown(each.file), each.at.Line+1, each.at.Character+1))
	}
	return nil, several, nil
}

// member finds the symbol a name path names as a member of a type that has
// it from another, as a method of a type it embeds or extends: no outline has
// it inside the type, and no provider knows it by that name. The type is the
// symbol the names before the last name. Where the last is written after a
// dot, the provider is asked for the type of the name before the dot, and
// where that is the type, what the last name leads to is the symbol. The
// files that have the type's own name too are asked about first, and then the
// rest, in path order. Each name is asked about where a file first has it
// before the dot. passed says some places were not asked about.
func (q *query) member(want []string) (found *target, several []string, passed bool, err error) {
	last, gaps := want[len(want)-1], q.gaps
	of, err := q.target(symbolParams{Symbol: strings.Join(want[:len(want)-1], ".")})
	// What could not be read to find the type is no gap in the answer about
	// the member, and a type that is not found has none.
	q.gaps = gaps
	if _, ok := unavailableAnswer(err); ok {
		return nil, nil, false, nil
	}
	if said, ok := errors.AsType[*api.Error](err); ok && (said.Code == api.CodeNotFound || said.Code == api.CodeBadRequest) {
		return nil, nil, false, nil
	}
	if err != nil || !of.server.Offers(defines.method, defines.capability) {
		return nil, nil, false, err
	}
	types := []use{{place: of.place, server: of.server}}
	if err := q.leading(defines.method, types); err != nil {
		return nil, nil, false, err
	}
	declared := types[0].leads
	if of.declared {
		declared = append(declared, of.place)
	}

	files, err := q.mentioning(last)
	if err != nil {
		return nil, nil, false, err
	}
	near, err := q.mentioning(want[len(want)-2])
	if err != nil {
		return nil, nil, false, err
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
		before  []use
		after   []place
		dotted  = regexp.MustCompile(`([\pL\pN_$]+)\.` + regexp.QuoteMeta(last))
		entered = 0
	)
	for _, rel := range files {
		if entered >= writtenLimit {
			passed = true
			break
		}
		file := filepath.Join(q.folder, rel)
		server, err := reader(file)
		if err != nil {
			return nil, nil, false, err
		}
		if server == nil || !server.Offers(typing.method, typing.capability) || !server.Offers(defines.method, defines.capability) {
			continue
		}
		lines, err := q.lines(server, file)
		if err != nil {
			return nil, nil, false, err
		}
		seen := map[string]bool{}
		for n, line := range lines {
			for _, at := range dotted.FindAllStringSubmatchIndex(line, -1) {
				name := line[at[2]:at[3]]
				if next, _ := utf8.DecodeRuneInString(line[at[1]:]); at[1] < len(line) && named(next) {
					continue
				}
				if seen[name] || len(seen) == receiversAsked {
					passed = true
					continue
				}
				seen[name] = true
				before = append(before, use{file: file, at: position{Line: n, Character: units(line[:at[2]])}, server: server})
				after = append(after, place{file: file, at: position{Line: n, Character: units(line[:at[1]-len(last)])}})
			}
		}
		if len(seen) == 0 {
			continue
		}
		if entered++; !server.LoadsRoot() {
			if err := server.Show(file); err != nil {
				return nil, nil, false, err
			}
		}
	}
	if err := q.leading(typing.method, before); err != nil {
		return nil, nil, false, err
	}
	var uses []use
	for i, each := range before {
		if slices.ContainsFunc(each.leads, func(to place) bool { return slices.Contains(declared, to) }) {
			uses = append(uses, use{place: after[i], server: each.server})
		}
	}
	found, several, err = q.meant(last, uses)
	return found, several, passed, err
}

// referencesLimit is how many uses one call lists.
const referencesLimit = 1000
