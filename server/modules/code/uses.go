package code

import (
	"fmt"
	"slices"
)

// used is every place a symbol is used, as far as its provider can say: the
// places in path order, each once, with the declaration among them, and the
// count of what was checked to find them. What could not be checked is in the
// query's gaps.
type used struct {
	places, declared []place
	// apart is the uses the provider's answer for the symbol left out, in
	// path order: it knows them from another view of the code.
	apart   []place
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
	// A server that loads its root answers every question from that one load
	// for as long as it is shown no file.
	showing, opened := server.Shown()
	whole := server.LoadsRoot() && showing == 0

	var (
		uses, declared []place
		including      = map[string]any{"context": map[string]bool{"includeDeclaration": true}}
		confirmed      = server.Offers(defines.method, defines.capability)
	)
	refer := func() error {
		return q.asked(server, t.file, func() (err error) {
			uses, err = q.places(server, refers.method, t.place, including)
			return err
		})
	}
	err = refer()
	if err == nil && confirmed {
		err = q.asked(server, t.file, func() (err error) {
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
		if _, since := server.Shown(); since == opened {
			if err := refer(); err != nil {
				return used{}, err
			}
			still := unlisted()
			quiet = slices.DeleteFunc(slices.Clone(still), func(file string) bool { return !slices.Contains(refuses, file) })
			loaded = len(still) - len(quiet)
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
	hits, refusals := make([]bool, len(places)), make([]string, len(places))
	err = each(len(places), func(i int) error {
		var leads []place
		err := q.asked(server, places[i].file, func() (err error) {
			leads, err = q.places(server, defines.method, places[i], nil)
			return err
		})
		if refused(err) {
			refusals[i], err = brief(err.Error()), nil
		}
		hits[i] = names(leads)
		return err
	})
	if err != nil {
		return used{}, err
	}
	var (
		apart   []place
		reached = map[string]bool{}
		unasked = map[string][]string{}
	)
	for i, here := range places {
		if why := refusals[i]; why != "" && !slices.Contains(unasked[why], here.file) {
			unasked[why] = append(unasked[why], here.file)
		}
		if !hits[i] {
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
		err := q.asked(server, here.file, func() (err error) {
			more, err = q.places(server, refers.method, here, including)
			return err
		})
		if err != nil {
			return used{}, err
		}
		uses = append(uses, more...)
	}
	for why, files := range unasked {
		q.gap("mentions in "+q.some(files), why)
	}

	uses = append(uses, declared...)
	slices.SortFunc(uses, comparePlaces)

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
	return used{places: slices.Compact(uses), declared: declared, apart: apart, checked: checked}, nil
}
