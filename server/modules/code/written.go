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
func (q *query) inside(file string) bool { return q.rel(file) != file }

// ours says a file is one of the folder's own: under it, and not one git
// ignores, as what a project depends on or builds is. What is declared in
// any other file is not the folder's to change.
func (q *query) ours(file string) (bool, error) {
	if !q.inside(file) {
		return false, nil
	}
	ignored, err := workspace.Ignores(q.ctx, q.folder, q.rel(file))
	return !ignored, err
}

// targetByUse finds the symbol a name path names by reading it as written at
// a use: it asks definition at the first place the dot-joined names appear in
// up to writtenLimit files. It returns *unresolvedNameError when uses lead to
// several symbols.
func (q *query) targetByUse(name string, want []string) (*target, error) {
	last, reader := want[len(want)-1], q.reader()
	files, err := q.mentioning(name)
	if err != nil {
		return nil, err
	}
	var asked []use
	for _, rel := range files {
		if len(asked) >= writtenLimit {
			break
		}
		file := filepath.Join(q.folder, rel)
		server, err := reader(file)
		if err != nil {
			return nil, err
		}
		if server == nil || !server.Offers(defines.method, defines.capability) {
			continue
		}
		lines, err := q.lines(server, file)
		if err != nil {
			return nil, err
		}
		at := occurrences(lines, name)
		if len(at) > 0 && !server.LoadsRoot() {
			if err := server.Show(file); err != nil {
				return nil, err
			}
		}
		if len(at) > 0 {
			at[0].Character += units(name[:len(name)-len(last)])
			asked = append(asked, use{file: file, at: at[0], server: server})
		}
	}
	found, several, err := q.meant(last, asked)
	if err != nil || found != nil {
		return found, err
	}
	if len(several) > 0 {
		return nil, &unresolvedNameError{several: several}
	}
	return nil, nil
}

// targetBySearch asks workspace/symbol for a name path on providers serving
// files that mention its first segment. It returns *unresolvedNameError when
// several symbols match.
func (q *query) targetBySearch(name string, want []string) (*target, error) {
	last, reader := want[len(want)-1], q.reader()
	files, err := q.mentioning(want[0])
	if err != nil {
		return nil, err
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
			return nil, err
		}
		if server == nil || !server.Offers(finds.method, finds.capability) {
			continue
		}
		answer, err := server.Request(q.ctx, finds.method, map[string]string{"query": name})
		if refused(err) {
			continue
		}
		if err != nil {
			return nil, err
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
			return nil, fmt.Errorf("%s answered %s with what isn't a list of symbols: %w", server.Name(), finds.method, err)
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
		return &target{place: candidates[0].place, server: candidates[0].server, name: last, declared: true}, nil
	}
	if len(candidates) > 1 {
		several := make([]string, len(candidates))
		for i, each := range candidates {
			several[i] = fmt.Sprintf("%s:%d:%d", q.rel(each.file), each.at.Line+1, each.at.Character+1)
		}
		return nil, &unresolvedNameError{several: several}
	}
	return nil, nil
}

func hasSuffix(a, b []string) bool {
	return len(a) >= len(b) && slices.Equal(a[len(a)-len(b):], b)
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
		err := q.askShowingOnRefusal(asked[i].server, asked[i].file, func() (err error) {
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
		several = append(several, fmt.Sprintf("%s:%d:%d, written at %s:%d:%d", q.rel(each.leads[0].file), each.leads[0].at.Line+1, each.leads[0].at.Character+1, q.rel(each.file), each.at.Line+1, each.at.Character+1))
	}
	return nil, several, nil
}

type receiverCall struct {
	receiver      place
	member        place
	server        *language.Server
	receiverTypes []place
}

// member finds a member a type gets from another type, such as a method on an
// embedded or extended type, by checking the receiver type of receiver.last
// expressions. It returns *unresolvedNameError when uses lead to several
// symbols or when limits stopped it from checking every receiver.
func (q *query) member(want []string) (*target, error) {
	last := want[len(want)-1]
	// Use a forked query so failures while resolving the receiver type do not
	// show up as gaps in the answer about the member.
	sub := q.fork()
	of, err := sub.target(symbolParams{Symbol: strings.Join(want[:len(want)-1], ".")})
	if _, ok := unavailableAnswer(err); ok {
		return nil, nil
	}
	if said, ok := errors.AsType[*api.Error](err); ok && (said.Code == api.CodeNotFound || said.Code == api.CodeBadRequest) {
		return nil, nil
	}
	if err != nil || !of.server.Offers(defines.method, defines.capability) {
		return nil, err
	}
	types := []use{{place: of.place, server: of.server}}
	if err := q.leading(defines.method, types); err != nil {
		return nil, err
	}
	declared := types[0].leads
	if of.declared {
		declared = append(declared, of.place)
	}

	files, err := q.mentioning(last)
	if err != nil {
		return nil, err
	}
	near, err := q.mentioning(want[len(want)-2])
	if err != nil {
		return nil, err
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
			return nil, err
		}
		if server == nil || !server.Offers(typing.method, typing.capability) || !server.Offers(defines.method, defines.capability) {
			continue
		}
		lines, err := q.lines(server, file)
		if err != nil {
			return nil, err
		}
		inFile, more := receiversIn(lines, file, server, dotted, last, receiversAsked)
		if more {
			passed = true
		}
		if len(inFile) == 0 {
			continue
		}
		calls = append(calls, inFile...)
		if entered++; !server.LoadsRoot() {
			if err := server.Show(file); err != nil {
				return nil, err
			}
		}
	}
	err = each(len(calls), func(i int) error {
		err := q.askShowingOnRefusal(calls[i].server, calls[i].receiver.file, func() (err error) {
			calls[i].receiverTypes, err = q.places(calls[i].server, typing.method, calls[i].receiver, nil)
			return err
		})
		if refused(err) {
			return nil
		}
		slices.SortFunc(calls[i].receiverTypes, comparePlaces)
		calls[i].receiverTypes = slices.Compact(calls[i].receiverTypes)
		return err
	})
	if err != nil {
		return nil, err
	}
	var uses []use
	for _, c := range calls {
		if slices.ContainsFunc(c.receiverTypes, func(to place) bool { return slices.Contains(declared, to) }) {
			uses = append(uses, use{place: c.member, server: c.server})
		}
	}
	found, several, err := q.meant(last, uses)
	if err != nil || found != nil {
		return found, err
	}
	if len(several) > 0 || passed {
		return nil, &unresolvedNameError{several: several, passed: passed}
	}
	return nil, nil
}

func receiversIn(lines []string, file string, server *language.Server, dotted *regexp.Regexp, last string, limit int) (found []receiverCall, more bool) {
	seen := map[string]bool{}
	for n, line := range lines {
		for _, at := range dotted.FindAllStringSubmatchIndex(line, -1) {
			name := line[at[2]:at[3]]
			if next, _ := utf8.DecodeRuneInString(line[at[1]:]); at[1] < len(line) && isNameRune(next) {
				continue
			}
			if seen[name] || len(seen) == limit {
				more = true
				continue
			}
			seen[name] = true
			found = append(found, receiverCall{
				receiver: place{file: file, at: position{Line: n, Character: units(line[:at[2]])}},
				member:   place{file: file, at: position{Line: n, Character: units(line[:at[1]-len(last)])}},
				server:   server,
			})
		}
	}
	return found, more
}

// referencesLimit is how many uses one call lists.
const referencesLimit = 1000
