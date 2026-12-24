package code

import (
	"fmt"
	"slices"
	"strings"
	"sync"
)

// used is every place a symbol is used, as far as its provider can say: the
// places in path order, each once, with the declaration among them, and the
// count of what was checked to find them. What could not be checked is in the
// query's gaps.
type used struct {
	places, declared []place
	// apart is the uses the provider's answer for the symbol left out, in
	// path order: it knows them from another view of the code.
	apart []place
	// twins is where the symbol is declared again for another build of the
	// code, in path order. Each is among places and apart, with the uses it
	// has in its build, and not among declared: an edit made from the symbol
	// that leaves a twin as it was has left a use.
	twins []place
	// outside is the file the symbol is declared in when that is not one of
	// the folder's own: outside it, or one git ignores there. Its uses are
	// not looked for in such files.
	outside string
	checked string
}

// uses finds every use of a symbol. A use can only be in a file that has the
// symbol's name in its text, so each of those files is one the provider's
// answer has a row in, or one the provider had loaded when it answered, or
// one where it is asked what the name is at each place it is written.
func (q *query) uses(t *target) (used, error) {
	server := t.server
	found, err := q.mentions(t)
	if err != nil {
		return used{}, err
	}

	var (
		uses, declared []place
		including      = map[string]any{"context": map[string]bool{"includeDeclaration": true}}
		confirmed      = server.Offers(defines.method, defines.capability)
		// unloaded is the files the provider refused to answer about until
		// it was shown them: it had not loaded them, and answers for them
		// from another view of the code than the ones it started with.
		unloaded = map[string]bool{}
		noting   sync.Mutex
	)
	ask := func(file string, do func() error) error {
		err := do()
		if !refused(err) || !server.Within(file) {
			return err
		}
		noting.Lock()
		unloaded[file] = true
		noting.Unlock()
		if err := server.Show(file); err != nil {
			return err
		}
		return do()
	}
	refer := func() error {
		return ask(t.file, func() (err error) {
			uses, err = q.places(server, refers.method, t.place, including)
			return err
		})
	}
	err = refer()
	if err == nil && confirmed {
		err = ask(t.file, func() (err error) {
			declared, err = q.places(server, defines.method, t.place, nil)
			return err
		})
	}
	if err != nil {
		return used{}, err
	}
	if t.declared && len(declared) == 0 {
		declared = []place{t.place}
	}
	names := func(leads []place) bool {
		return slices.ContainsFunc(leads, func(to place) bool { return slices.Contains(declared, to) })
	}
	// A server that loads its root answers every question from that one load
	// for as long as the views it has of the code are the ones it started
	// with, whatever files it is shown.
	whole, told, err := server.Whole(q.ctx)
	if err != nil {
		return used{}, err
	}

	// A file that has the name and no row is one the answer didn't reach, or
	// one where the name is something else. The provider says which.
	unlisted := func() []string {
		listed := map[string]bool{}
		for _, use := range uses {
			listed[use.file] = true
		}
		return slices.DeleteFunc(slices.Clone(found.files), func(file string) bool { return listed[file] })
	}
	quiet := unlisted()
	if !confirmed && len(quiet) > 0 {
		q.gap("mentions in "+q.some(quiet), fmt.Sprintf("%s has no %s", server.Name(), defines.capability))
		quiet = nil
	}

	// A file such a server answers about, or has a row in for any question,
	// is one it has loaded, if only to answer. So it is asked for the uses of
	// whatever the name is in the first file it listed nothing in, then in
	// the next that answer has no row in, until each file is one it has
	// loaded or one it refuses. Its answer for the symbol, asked for again,
	// then covers every file but those.
	loaded := 0
	if whole && len(quiet) > 0 {
		var (
			covered = map[string]bool{}
			refuses []string
		)
		for _, file := range quiet {
			if covered[file] {
				continue
			}
			here := place{file: file, at: found.at[file][0]}
			rows, err := q.places(server, refers.method, here, including)
			if refused(err) {
				// It answers for no uses of what isn't a name, and may still
				// say what is there.
				rows, err = q.places(server, defines.method, here, nil)
			}
			switch {
			case refused(err), err == nil && names(rows):
				refuses = append(refuses, file)
			case err != nil:
				return used{}, err
			default:
				covered[file] = true
				for _, row := range rows {
					covered[row.file] = true
				}
			}
		}
		still, since, err := server.Whole(q.ctx)
		if err != nil {
			return used{}, err
		}
		if still && since == told {
			if err := refer(); err != nil {
				return used{}, err
			}
			rest := unlisted()
			quiet = slices.DeleteFunc(slices.Clone(rest), func(file string) bool { return !slices.Contains(refuses, file) })
			loaded = len(rest) - len(quiet)
			for _, file := range quiet {
				unloaded[file] = true
			}
			if err := server.Show(quiet...); err != nil {
				return used{}, err
			}
		}
	}

	// Everywhere else, the provider is asked what the name is at each place.
	var places []place
	for _, file := range quiet {
		for _, at := range found.at[file] {
			if here := (place{file: file, at: at}); !slices.Contains(declared, here) {
				places = append(places, here)
			}
		}
	}
	leads, refusals := make([][]place, len(places)), make([]string, len(places))
	err = each(len(places), func(i int) error {
		err := ask(places[i].file, func() (err error) {
			leads[i], err = q.places(server, defines.method, places[i], nil)
			return err
		})
		if refused(err) {
			refusals[i], err = brief(err.Error()), nil
		}
		return err
	})
	if err != nil {
		return used{}, err
	}
	var (
		apart   []place
		reached = map[string]bool{}
		unasked = map[string][]string{}
		others  []place
	)
	for i, here := range places {
		if why := refusals[i]; why != "" && !slices.Contains(unasked[why], here.file) {
			unasked[why] = append(unasked[why], here.file)
		}
		if !names(leads[i]) {
			others = append(others, leads[i]...)
			continue
		}
		uses, apart = append(uses, here), append(apart, here)
		if reached[here.file] {
			continue
		}
		// The place is a use the answer left out: the server answers for the
		// file from another view, which is asked for its uses too.
		reached[here.file] = true
		var more []place
		err := ask(here.file, func() (err error) {
			more, err = q.places(server, refers.method, here, including)
			return err
		})
		if err != nil {
			return used{}, err
		}
		uses = append(uses, more...)
	}
	for why, files := range unasked {
		// A file the provider has in none of the projects it loaded is one
		// it says so of in its row's words.
		if outside := server.Places(); outside != "" {
			var unplaced []string
			for _, file := range files {
				if placed, err := server.Placed(q.ctx, file); err == nil && !placed {
					unplaced = append(unplaced, file)
				}
			}
			if files = slices.DeleteFunc(files, func(file string) bool { return slices.Contains(unplaced, file) }); len(unplaced) > 0 {
				q.gap("mentions in "+q.some(unplaced), outside)
			}
		}
		if len(files) > 0 {
			q.gap("mentions in "+q.some(files), why)
		}
	}

	// A name that leads somewhere else may lead to the symbol's twin: the
	// same name path, declared again in a file of another build of the code,
	// where places that use the symbol here use the twin. So what such a name
	// leads to is compared with the symbol when it is in a file the provider
	// had not loaded, or when the provider has more views than it started
	// with and doesn't say which it answers from: by its name path, as its
	// file's outline has it, and then by its uses.
	var (
		twins    []place
		outlined = map[string][]symbol{}
	)
	pathOf := func(at place) ([]string, error) {
		if !q.inside(at.file) || !server.Within(at.file) || !server.Offers(outlines.method, outlines.capability) {
			return nil, nil
		}
		if _, read := outlined[at.file]; !read {
			var outline []symbol
			err := ask(at.file, func() (err error) {
				outline, err = q.outline(server, at.file)
				return err
			})
			if err != nil && !refused(err) {
				return nil, err
			}
			outlined[at.file] = outline
		}
		for _, s := range outlined[at.file] {
			if s.place == at {
				return s.path, nil
			}
		}
		return nil, nil
	}
	slices.SortFunc(others, comparePlaces)
	others = slices.DeleteFunc(slices.Compact(others), func(other place) bool {
		_, mentioned := found.at[other.file]
		return !mentioned || whole && !unloaded[other.file]
	})
	if len(others) > 0 && len(declared) > 0 {
		want, err := pathOf(declared[0])
		if err != nil {
			return used{}, err
		}
		for _, other := range others {
			path, err := pathOf(other)
			if err != nil {
				return used{}, err
			}
			if len(want) == 0 || !slices.Equal(path, want) {
				continue
			}
			var theirs []place
			err = ask(other.file, func() (err error) {
				theirs, err = q.places(server, refers.method, other, including)
				return err
			})
			if refused(err) {
				continue
			}
			if err != nil {
				return used{}, err
			}
			if !slices.ContainsFunc(theirs, func(use place) bool {
				return use != other && !slices.Contains(declared, use) && slices.Contains(uses, use)
			}) {
				continue
			}
			twins = append(twins, other)
			for _, use := range append(theirs, other) {
				if !slices.Contains(uses, use) {
					uses, apart = append(uses, use), append(apart, use)
				}
			}
		}
	}

	uses = append(uses, declared...)
	slices.SortFunc(uses, comparePlaces)
	uses = slices.Compact(uses)
	slices.SortFunc(apart, comparePlaces)

	checked := fmt.Sprintf("%d files mention %s", len(found.files), t.name)
	if len(found.files) == 1 {
		checked = "1 file mentions " + t.name
	}
	if loaded > 0 {
		checked += fmt.Sprintf("; %s had loaded %d it listed nothing in", server.Name(), loaded)
	}
	if len(places) > 0 {
		checked += fmt.Sprintf("; asked about %s it did not list", count(len(places), "mention"))
	}
	if len(twins) > 0 {
		at := make([]string, len(twins))
		for i, twin := range twins {
			at[i] = fmt.Sprintf("%s:%d", q.shown(twin.file), twin.at.Line+1)
		}
		checked += "; declared again for another build at " + strings.Join(at, ", ")
	}
	result := used{places: uses, declared: declared, apart: slices.Compact(apart), twins: twins, checked: checked}
	// A file that has the name was found among the folder's own.
	elsewhere := len(declared) > 0
	for _, at := range declared {
		if _, mentioned := found.at[at.file]; mentioned {
			elsewhere = false
			break
		}
		own, err := q.ours(at.file)
		if err != nil {
			return used{}, err
		}
		elsewhere = elsewhere && !own
	}
	if elsewhere {
		result.outside = declared[0].file
		result.checked += fmt.Sprintf("; %s here of what is declared outside the folder's own files, which are not searched", count(len(uses)-len(declared), "use"))
	}
	return result, nil
}
