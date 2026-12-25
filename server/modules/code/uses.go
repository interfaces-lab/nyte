package code

import (
	"errors"
	"fmt"
	"slices"
	"strings"

	"github.com/interfaces-lab/nyte/server/modules/language"
)

var errBatchStopped = errors.New("batch stopped")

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

// uses finds every use of a symbol. A use can only be in a file that has the
// symbol's name in its text, so each of those files is one the provider's
// answer has a row in, or one the provider had loaded when it answered, or
// one where it is asked what the name is at each place it is written.
func (q *query) uses(t *target) (used, error) {
	return q.usesWith(t, nil)
}

func (q *query) usesWith(t *target, onBatch func() error) (used, error) {
	server := t.server
	found, err := q.mentions(t)
	if err != nil {
		return used{}, err
	}
	if !server.LoadsRoot() {
		return q.usesBatched(t, found, onBatch)
	}
	listed, err := q.referencesAt(server, t.place)
	if err != nil {
		return used{}, err
	}
	if onBatch != nil {
		if err := onBatch(); err != nil {
			return used{}, err
		}
	}
	var declared []place
	if server.Offers(defines.method, defines.capability) {
		if declared, err = q.definitionAt(server, t.place); err != nil {
			return used{}, err
		}
	}
	if t.declared && len(declared) == 0 {
		declared = []place{t.place}
	}
	// A root-loading server answers every question from its startup load
	// while its views stay the ones it started with, whatever files it is shown.
	whole, told, err := server.Whole(q.ctx)
	if err != nil {
		return used{}, err
	}

	unlisted := filesWithoutRows(found.files, listed)
	if !server.Offers(defines.method, defines.capability) && len(unlisted) > 0 {
		q.skipFiles("mentions in ", unlisted, fmt.Sprintf("%s has no %s", server.Name(), defines.capability))
		unlisted = nil
	}

	// A root-loading server loads a file's package to answer about it, so once
	// each unlisted file has been asked about, the symbol's references asked
	// again reach every file but the unproven. That holds only if no view
	// changed in between.
	loaded := 0
	if whole && len(unlisted) > 0 {
		unproven, err := q.unprovenLoaded(server, found, unlisted, declared)
		if err != nil {
			return used{}, err
		}
		still, since, err := server.Whole(q.ctx)
		if err != nil {
			return used{}, err
		}
		if still && since == told {
			if listed, err = q.referencesAt(server, t.place); err != nil {
				return used{}, err
			}
			relisted := filesWithoutRows(found.files, listed)
			unlisted = slices.DeleteFunc(slices.Clone(relisted), func(file string) bool {
				return !slices.Contains(unproven, file) // keep only the unproven
			})
			loaded = len(relisted) - len(unlisted)
		}
	}

	asked, err := q.askEachMention(server, found, unlisted, declared)
	if err != nil {
		return used{}, err
	}
	q.leaveRefusedMentions(server, asked)
	apart, fromOtherViews, otherDefinitions, err := q.usesFromOtherViews(server, asked, declared)
	if err != nil {
		return used{}, err
	}
	seenUses := slices.Concat(listed, apart, fromOtherViews)
	twins, twinUses, err := q.findTwins(server, found, otherDefinitions, declared, seenUses, whole)
	if err != nil {
		return used{}, err
	}
	allUses := sortedUnique(seenUses, twinUses, declared)
	apart = sortedUnique(apart, twinUses)

	outside, err := q.declaredOutside(declared, found)
	if err != nil {
		return used{}, err
	}
	checked := q.describeUses(server.Name(), t.name, len(found.files), loaded, len(asked), twins)
	if outside != "" {
		checked += fmt.Sprintf("; %s here of what is declared outside the folder's own files, which are not searched", count(len(allUses)-len(declared), "use"))
	}
	return used{places: allUses, declared: declared, apart: apart, twins: twins, outside: outside, checked: checked}, nil
}

func (q *query) usesBatched(t *target, found mentioned, onBatch func() error) (used, error) {
	server := t.server
	if server.Within(t.file) {
		if err := server.Show(t.file); err != nil {
			return used{}, err
		}
	}
	var (
		declared []place
		err      error
	)
	if server.Offers(defines.method, defines.capability) {
		if declared, err = q.definitionAt(server, t.place); err != nil {
			return used{}, err
		}
	}
	if t.declared && len(declared) == 0 {
		declared = []place{t.place}
	}
	batches := [][]string{nil}
	if len(found.files) > 0 {
		batches = slices.Collect(slices.Chunk(found.files, showBatch))
	}
	var (
		listed      []place
		listedFiles = map[string]bool{}
		noDefines   []string
		asked       []mentionAnswer
		apart       []place
		fromOther   []place
		otherDefs   []place
	)
	for _, batch := range batches {
		err := server.WithShown(batch, func() error {
			batchListed, err := q.referencesAt(server, t.place)
			if err != nil {
				return err
			}
			listed = append(listed, batchListed...)
			for _, u := range batchListed {
				listedFiles[u.file] = true
			}
			if onBatch != nil {
				if err := onBatch(); err != nil {
					return err
				}
			}
			var unlisted []string
			for _, file := range batch {
				if !listedFiles[file] {
					unlisted = append(unlisted, file)
				}
			}
			if !server.Offers(defines.method, defines.capability) {
				noDefines = append(noDefines, unlisted...)
				return nil
			}
			if len(unlisted) == 0 {
				return nil
			}
			batchAsked, err := q.askEachMention(server, found, unlisted, declared)
			if err != nil {
				return err
			}
			asked = append(asked, batchAsked...)
			bApart, bFrom, bOthers, err := q.usesFromOtherViews(server, batchAsked, declared)
			if err != nil {
				return err
			}
			apart = append(apart, bApart...)
			fromOther = append(fromOther, bFrom...)
			otherDefs = append(otherDefs, bOthers...)
			return nil
		})
		if err != nil {
			return used{}, err
		}
	}
	if len(noDefines) > 0 {
		q.skipFiles("mentions in ", noDefines, fmt.Sprintf("%s has no %s", server.Name(), defines.capability))
	}
	q.leaveRefusedMentions(server, asked)
	seenUses := slices.Concat(listed, apart, fromOther)
	twins, twinUses, err := q.findTwins(server, found, otherDefs, declared, seenUses, false)
	if err != nil {
		return used{}, err
	}
	allUses := sortedUnique(seenUses, twinUses, declared)
	apart = sortedUnique(apart, twinUses)
	outside, err := q.declaredOutside(declared, found)
	if err != nil {
		return used{}, err
	}
	checked := q.describeUses(server.Name(), t.name, len(found.files), 0, len(asked), twins)
	if outside != "" {
		checked += fmt.Sprintf("; %s here of what is declared outside the folder's own files, which are not searched", count(len(allUses)-len(declared), "use"))
	}
	return used{places: allUses, declared: declared, apart: apart, twins: twins, outside: outside, checked: checked}, nil
}

func (q *query) showUses(server *language.Server, found used) error {
	if server.LoadsRoot() {
		return nil
	}
	var files []string
	for _, use := range found.places {
		if server.Within(use.file) {
			files = append(files, use.file)
		}
	}
	slices.Sort(files)
	return server.Show(slices.Compact(files)...)
}

func filesWithoutRows(files []string, listed []place) []string {
	hasRow := map[string]bool{}
	for _, use := range listed {
		hasRow[use.file] = true
	}
	return slices.DeleteFunc(slices.Clone(files), func(file string) bool { return hasRow[file] })
}

func sortedUnique(lists ...[]place) []place {
	out := slices.Concat(lists...)
	slices.SortFunc(out, comparePlaces)
	return slices.Compact(out)
}

func leadsTo(leads, declared []place) bool {
	return slices.ContainsFunc(leads, func(to place) bool { return slices.Contains(declared, to) })
}

// unprovenLoaded asks a root-loading server for the references at the first
// mention in each unlisted file, skipping files an earlier answer covered, and
// returns the files it did not prove it had loaded: those it refused, and
// those whose mention leads to the symbol although its references had no row
// there. It asks without showing a refused file, which would change the
// server's views before the references are asked again.
func (q *query) unprovenLoaded(server *language.Server, found mentioned, unlisted []string, declared []place) ([]string, error) {
	covered := map[string]bool{}
	var unproven []string
	for _, file := range unlisted {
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
			unproven = append(unproven, file)
		case err != nil:
			return nil, err
		default:
			covered[file] = true
			for _, row := range rows {
				covered[row.file] = true
			}
		}
	}
	return unproven, nil
}

func (q *query) askEachMention(server *language.Server, found mentioned, unlisted []string, declared []place) ([]mentionAnswer, error) {
	var asked []mentionAnswer
	for _, file := range unlisted {
		for _, at := range found.at[file] {
			if here := (place{file: file, at: at}); !slices.Contains(declared, here) {
				asked = append(asked, mentionAnswer{at: here})
			}
		}
	}
	err := each(len(asked), func(i int) error {
		var err error
		asked[i].leads, err = q.definitionAt(server, asked[i].at)
		if refused(err) {
			asked[i].refusal, err = firstLine(err.Error()), nil
		}
		return err
	})
	return asked, err
}

// leaveRefusedMentions records a gap for each file where the server refused a
// mention: in its row's words when it says the file is in no project, else in
// what it said.
func (q *query) leaveRefusedMentions(server *language.Server, asked []mentionAnswer) {
	unasked := map[string][]string{}
	for _, item := range asked {
		if item.refusal != "" && !slices.Contains(unasked[item.refusal], item.at.file) {
			unasked[item.refusal] = append(unasked[item.refusal], item.at.file)
		}
	}
	outside := server.Places()
	for why, files := range unasked {
		var unplaced, stillRefused []string
		for _, file := range files {
			if outside != "" {
				if placed, err := server.Placed(q.ctx, file); err == nil && !placed {
					unplaced = append(unplaced, file)
					continue
				}
			}
			stillRefused = append(stillRefused, file)
		}
		if len(unplaced) > 0 {
			q.skipFiles("mentions in ", unplaced, outside)
		}
		if len(stillRefused) > 0 {
			q.skipFiles("mentions in ", stillRefused, why)
		}
	}
}

// usesFromOtherViews returns the mentions that lead to the symbol although
// the references answer had no row for them, the references asked from the
// first such mention in each file, and where the other mentions lead.
func (q *query) usesFromOtherViews(server *language.Server, asked []mentionAnswer, declared []place) (apart, fromThere, others []place, err error) {
	reached := map[string]bool{}
	for _, item := range asked {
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
		found, err := q.referencesAt(server, item.at)
		if err != nil {
			return nil, nil, nil, err
		}
		fromThere = append(fromThere, found...)
	}
	return apart, fromThere, others, nil
}

// findTwins returns the declarations of the symbol's name path in another
// build of the code that share a use with it, and the uses they add. A
// candidate is a place another mention leads to, in a mentioned file. When the
// server is whole, only files it had not loaded are candidates: it answers
// for a loaded file from the same view as the symbol, so another declaration
// there is another symbol, not a twin.
func (q *query) findTwins(server *language.Server, found mentioned, others, declared, known []place, whole bool) (twins, twinUses []place, err error) {
	others = slices.DeleteFunc(sortedUnique(others), func(other place) bool {
		return len(found.at[other.file]) == 0 || whole && !q.wasUnloaded(server, other.file)
	})
	if len(others) == 0 || len(declared) == 0 {
		return nil, nil, nil
	}
	known = slices.Clone(known)
	outlined := map[string][]symbol{}
	want, err := q.symbolPath(server, declared[0], outlined)
	if err != nil || len(want) == 0 {
		return nil, nil, err
	}
	for _, other := range others {
		var (
			path   []string
			theirs []place
			err    error
		)
		check := func() error {
			path, err = q.symbolPath(server, other, outlined)
			if err != nil || !slices.Equal(path, want) {
				return err
			}
			theirs, err = q.referencesAt(server, other)
			return err
		}
		if !server.LoadsRoot() && server.Within(other.file) {
			err = server.WithShown([]string{other.file}, check)
		} else {
			err = check()
		}
		if refused(err) {
			continue
		}
		if err != nil {
			return nil, nil, err
		}
		if !slices.Equal(path, want) {
			continue
		}
		if !slices.ContainsFunc(theirs, func(use place) bool {
			return use != other && !slices.Contains(declared, use) && slices.Contains(known, use)
		}) {
			continue
		}
		twins = append(twins, other)
		for _, use := range append(theirs, other) {
			if !slices.Contains(known, use) {
				known = append(known, use)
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
		outline, err := q.outlineAt(server, at.file)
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
			at[i] = fmt.Sprintf("%s:%d", q.rel(twin.file), twin.at.Line+1)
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
		// A mentioned file is one of the folder's own, since mentions are read only there.
		if len(found.at[at.file]) > 0 {
			return "", nil
		}
		if own, err := q.ours(at.file); err != nil || own {
			return "", err
		}
	}
	return declared[0].file, nil
}
