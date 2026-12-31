package code

import (
	"fmt"
	"slices"
	"strings"

	"github.com/interfaces-lab/nyte/server/modules/language"
)

type used struct {
	places, declared []place
	apart            []place
	twins            []place
	outside          string
	checked          string
	own              []place
	mentioned        mentioned
}

type mentionAnswer struct {
	at      place
	leads   []place
	refusal string
}

func (q *query) uses(t *target) (used, error) {
	server := t.server
	found, err := q.mentions(t)
	if err != nil {
		return used{}, err
	}
	listed, err := q.referencesAt(server, t.place)
	if err != nil {
		return used{}, err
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
	listed, followed, err := q.followNames(t, listed, declared)
	if err != nil {
		return used{}, err
	}
	whole, told, err := server.Whole(q.ctx)
	if err != nil {
		return used{}, err
	}

	unlisted := filesWithoutRows(found.files, listed)
	if !server.Offers(defines.method, defines.capability) && len(unlisted) > 0 {
		q.skipFiles("mentions in ", unlisted, fmt.Sprintf("%s has no %s", server.Name(), defines.capability))
		unlisted = nil
	}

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
				return !slices.Contains(unproven, file)
			})
			loaded = len(relisted) - len(unlisted)
			for _, file := range unlisted {
				q.markUnloaded(server, file)
			}
			if err := server.Show(unlisted...); err != nil {
				return used{}, err
			}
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
	var own []place
	for _, item := range asked {
		if len(item.leads) == 0 || slices.ContainsFunc(item.leads, func(to place) bool { return to.file == item.at.file }) {
			own = append(own, item.at)
		}
	}
	checked := q.describeUses(server.Name(), t.name, len(found.files), loaded, len(asked), twins) + followed
	if outside != "" {
		checked += fmt.Sprintf("; %s here of what is declared outside the folder's own files, which are not searched", count(len(allUses)-len(declared), "use"))
	}
	return used{places: allUses, declared: declared, apart: apart, twins: twins, outside: outside, checked: checked, own: own, mentioned: found}, nil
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
		reached[item.at.file] = true
		found, err := q.referencesAt(server, item.at)
		if err != nil {
			return nil, nil, nil, err
		}
		fromThere = append(fromThere, found...)
	}
	return apart, fromThere, others, nil
}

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
		path, err := q.symbolPath(server, other, outlined)
		if err != nil {
			return nil, nil, err
		}
		if !slices.Equal(path, want) {
			continue
		}
		theirs, err := q.referencesAt(server, other)
		if refused(err) {
			continue
		}
		if err != nil {
			return nil, nil, err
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
		if len(found.at[at.file]) > 0 {
			return "", nil
		}
		if own, err := q.ours(at.file); err != nil || own {
			return "", err
		}
	}
	return declared[0].file, nil
}
