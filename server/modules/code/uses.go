package code

import (
	"fmt"
	"slices"
	"strings"

	"github.com/interfaces-lab/nyte/server/modules/language"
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

type mentionAnswer struct {
	at      place
	leads   []place
	refusal string
}

var includeDeclaration = map[string]any{"context": map[string]bool{"includeDeclaration": true}}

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
	listed, declared, err := q.referencesWithDeclaration(t)
	if err != nil {
		return used{}, err
	}
	// A root-loading server answers every question from its startup load
	// while its views stay the ones it started with, whatever files it is shown.
	whole, told, err := server.Whole(q.ctx)
	if err != nil {
		return used{}, err
	}

	unlistedFiles := filesWithoutRows(found.files, listed)
	if !server.Offers(defines.method, defines.capability) {
		if len(unlistedFiles) > 0 {
			q.leave("mentions in ", unlistedFiles, fmt.Sprintf("%s has no %s", server.Name(), defines.capability))
			unlistedFiles = nil
		}
	}

	loaded := 0
	if whole && len(unlistedFiles) > 0 {
		listed, unlistedFiles, loaded, err = q.proveLoaded(t, found, unlistedFiles, declared, listed, told)
		if err != nil {
			return used{}, err
		}
	}

	asked, err := q.askEachMention(server, found, unlistedFiles, declared)
	if err != nil {
		return used{}, err
	}
	alternateUses, more, otherDefinitions, err := q.followApart(t, asked, declared)
	if err != nil {
		return used{}, err
	}
	seenUses := slices.Concat(listed, alternateUses, more)
	twinDeclarations, twinUses, err := q.findTwins(t, found, otherDefinitions, declared, seenUses, whole)
	if err != nil {
		return used{}, err
	}

	allUses := slices.Concat(seenUses, twinUses, declared)
	slices.SortFunc(allUses, comparePlaces)
	allUses = slices.Compact(allUses)

	apart := slices.Concat(alternateUses, twinUses)
	slices.SortFunc(apart, comparePlaces)
	apart = slices.Compact(apart)

	outside, err := q.declaredOutside(declared, found)
	if err != nil {
		return used{}, err
	}
	checked := q.describeUses(server.Name(), t.name, len(found.files), loaded, len(asked), twinDeclarations)
	if outside != "" {
		checked += fmt.Sprintf("; %s here of what is declared outside the folder's own files, which are not searched", count(len(allUses)-len(declared), "use"))
	}
	return used{
		places:   allUses,
		declared: declared,
		apart:    apart,
		twins:    twinDeclarations,
		outside:  outside,
		checked:  checked,
	}, nil
}

func (q *query) referencesWithDeclaration(t *target) (listed, declared []place, err error) {
	server := t.server
	err = q.asked(server, t.file, func() (err error) {
		listed, err = q.places(server, refers.method, t.place, includeDeclaration)
		return err
	})
	if err != nil {
		return nil, nil, err
	}
	if server.Offers(defines.method, defines.capability) {
		err = q.asked(server, t.file, func() (err error) {
			declared, err = q.places(server, defines.method, t.place, nil)
			return err
		})
		if err != nil {
			return nil, nil, err
		}
	}
	if t.declared && len(declared) == 0 {
		declared = []place{t.place}
	}
	return listed, declared, nil
}

func filesWithoutRows(files []string, listed []place) []string {
	hasRow := map[string]bool{}
	for _, use := range listed {
		hasRow[use.file] = true
	}
	return slices.DeleteFunc(slices.Clone(files), func(file string) bool { return hasRow[file] })
}

func leadsTo(leads, declared []place) bool {
	return slices.ContainsFunc(leads, func(to place) bool { return slices.Contains(declared, to) })
}

// proveLoaded checks which quiet files a root-loading server already has
// loaded by probing from each uncovered file's first mention, then re-asks
// references if the server's views stayed unchanged.
func (q *query) proveLoaded(t *target, found mentioned, quiet []string, declared, initial []place, told uint64) (listed []place, remaining []string, loaded int, err error) {
	server := t.server
	covered := map[string]bool{}
	var refuses []string
	for _, file := range quiet {
		if covered[file] {
			continue
		}
		here := place{file: file, at: found.at[file][0]}
		rows, err := q.places(server, refers.method, here, includeDeclaration)
		if refused(err) {
			// A non-identifier mention has no references; definition may still place the file.
			rows, err = q.places(server, defines.method, here, nil)
		}
		switch {
		case refused(err), err == nil && leadsTo(rows, declared):
			refuses = append(refuses, file)
		case err != nil:
			return nil, nil, 0, err
		default:
			covered[file] = true
			for _, row := range rows {
				covered[row.file] = true
			}
		}
	}
	still, since, err := server.Whole(q.ctx)
	if err != nil {
		return nil, nil, 0, err
	}
	if !still || since != told {
		return initial, quiet, 0, nil
	}
	err = q.asked(server, t.file, func() (err error) {
		listed, err = q.places(server, refers.method, t.place, includeDeclaration)
		return err
	})
	if err != nil {
		return nil, nil, 0, err
	}
	rest := filesWithoutRows(found.files, listed)
	remaining = slices.DeleteFunc(slices.Clone(rest), func(file string) bool { return !slices.Contains(refuses, file) })
	loaded = len(rest) - len(remaining)
	q.markShownOnRefusal(remaining...)
	if err := server.Show(remaining...); err != nil {
		return nil, nil, 0, err
	}
	return listed, remaining, loaded, nil
}

func (q *query) askEachMention(server *language.Server, found mentioned, quiet []string, declared []place) ([]mentionAnswer, error) {
	var asked []mentionAnswer
	for _, file := range quiet {
		for _, at := range found.at[file] {
			here := place{file: file, at: at}
			if !slices.Contains(declared, here) {
				asked = append(asked, mentionAnswer{at: here})
			}
		}
	}
	err := each(len(asked), func(i int) error {
		err := q.asked(server, asked[i].at.file, func() (err error) {
			asked[i].leads, err = q.places(server, defines.method, asked[i].at, nil)
			return err
		})
		if refused(err) {
			asked[i].refusal, err = brief(err.Error()), nil
		}
		return err
	})
	if err != nil {
		return nil, err
	}
	return asked, nil
}

func (q *query) followApart(t *target, asked []mentionAnswer, declared []place) (apart, more, others []place, err error) {
	server := t.server
	reached := map[string]bool{}
	unasked := map[string][]string{}
	for _, item := range asked {
		if item.refusal != "" && !slices.Contains(unasked[item.refusal], item.at.file) {
			unasked[item.refusal] = append(unasked[item.refusal], item.at.file)
		}
		if !leadsTo(item.leads, declared) {
			others = append(others, item.leads...)
			continue
		}
		apart = append(apart, item.at)
		if reached[item.at.file] {
			continue
		}
		// The server answers for this file from another view; pull its references too.
		reached[item.at.file] = true
		var found []place
		err := q.asked(server, item.at.file, func() (err error) {
			found, err = q.places(server, refers.method, item.at, includeDeclaration)
			return err
		})
		if err != nil {
			return nil, nil, nil, err
		}
		more = append(more, found...)
	}
	for why, files := range unasked {
		if outside := server.Places(); outside != "" {
			var unplaced []string
			for _, file := range files {
				if placed, err := server.Placed(q.ctx, file); err == nil && !placed {
					unplaced = append(unplaced, file)
				}
			}
			if len(unplaced) > 0 {
				files = slices.DeleteFunc(files, func(file string) bool { return slices.Contains(unplaced, file) })
				q.leave("mentions in ", unplaced, outside)
			}
		}
		if len(files) > 0 {
			q.leave("mentions in ", files, why)
		}
	}
	return apart, more, others, nil
}

// findTwins identifies declarations of the same name path in another build
// that share at least one use with the symbol.
func (q *query) findTwins(t *target, found mentioned, others, declared, seenUses []place, whole bool) (twins, twinUses []place, err error) {
	slices.SortFunc(others, comparePlaces)
	others = slices.DeleteFunc(slices.Compact(others), func(other place) bool {
		_, mentioned := found.at[other.file]
		return !mentioned || whole && !q.wasShownOnRefusal(other.file)
	})
	if len(others) == 0 || len(declared) == 0 {
		return nil, nil, nil
	}
	server := t.server
	outlined := map[string][]symbol{}
	want, err := q.symbolPath(server, declared[0], outlined)
	if err != nil || len(want) == 0 {
		return nil, nil, err
	}
	for _, other := range others {
		path, err := q.symbolPath(server, other, outlined)
		if err != nil {
			return nil, nil, err
		}
		if !slices.Equal(path, want) {
			continue
		}
		var theirs []place
		err = q.asked(server, other.file, func() (err error) {
			theirs, err = q.places(server, refers.method, other, includeDeclaration)
			return err
		})
		if refused(err) {
			continue
		}
		if err != nil {
			return nil, nil, err
		}
		if !slices.ContainsFunc(theirs, func(use place) bool {
			return use != other && !slices.Contains(declared, use) && slices.Contains(seenUses, use)
		}) {
			continue
		}
		twins = append(twins, other)
		for _, use := range append(theirs, other) {
			if !slices.Contains(seenUses, use) {
				seenUses = append(seenUses, use)
				twinUses = append(twinUses, use)
			}
		}
	}
	return twins, twinUses, nil
}

func (q *query) symbolPath(server *language.Server, at place, outlined map[string][]symbol) ([]string, error) {
	if !q.inside(at.file) || !server.Within(at.file) || !server.Offers(outlines.method, outlines.capability) {
		return nil, nil
	}
	if _, read := outlined[at.file]; !read {
		var outline []symbol
		err := q.asked(server, at.file, func() (err error) {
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

func (q *query) describeUses(serverName, symbolName string, mentionedCount, loaded, askedCount int, twins []place) string {
	checked := fmt.Sprintf("%d files mention %s", mentionedCount, symbolName)
	if mentionedCount == 1 {
		checked = "1 file mentions " + symbolName
	}
	if loaded > 0 {
		checked += fmt.Sprintf("; %s had loaded %d it listed nothing in", serverName, loaded)
	}
	if askedCount > 0 {
		checked += fmt.Sprintf("; asked about %s it did not list", count(askedCount, "mention"))
	}
	if len(twins) > 0 {
		at := make([]string, len(twins))
		for i, twin := range twins {
			at[i] = fmt.Sprintf("%s:%d", q.shown(twin.file), twin.at.Line+1)
		}
		checked += "; declared again for another build at " + strings.Join(at, ", ")
	}
	return checked
}

func (q *query) declaredOutside(declared []place, found mentioned) (string, error) {
	if len(declared) == 0 {
		return "", nil
	}
	for _, at := range declared {
		if _, mentioned := found.at[at.file]; mentioned {
			return "", nil
		}
		own, err := q.ours(at.file)
		if err != nil {
			return "", err
		}
		if own {
			return "", nil
		}
	}
	return declared[0].file, nil
}
