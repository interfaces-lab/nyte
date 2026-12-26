package code

import (
	"cmp"
	"context"
	"encoding/json/v2"
	"errors"
	"fmt"
	"maps"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"unicode/utf16"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/modules/language"
	"github.com/interfaces-lab/nyte/server/workspace"
)

var renames = operation{"rename", "textDocument/rename", "renameProvider"}

type (
	renameParams struct {
		symbolParams
		planParams
		NewName string `json:"new_name"`
	}
	renameResult struct {
		api.Object
		Changes []Change `json:"changes" jsonschema:"one for each file the rename changes, sorted by path"`
		Applied bool     `json:"applied" jsonschema:"the changes were made"`
		ID      string   `json:"id,omitzero" jsonschema:"names the edit by what it changes: the same files and texts give the same id"`
		Answer  Answer   `json:"answer"`
	}
)

func (c *Code) rename(ctx context.Context, _ api.Owner, p renameParams) (renameResult, error) {
	asked, _ := c.files.Text(string(p.Folder), p.Path, "")
	result, err := c.renamed(ctx, p)
	if _, died := errors.AsType[*language.DiedError](err); died {
		// The place is only the same name's while the file has the same text.
		if now, _ := c.files.Text(string(p.Folder), p.Path, ""); now.Text == asked.Text {
			return c.renamed(ctx, p)
		}
	}
	return result, err
}

func (c *Code) renamed(ctx context.Context, p renameParams) (renameResult, error) {
	if p.NewName == "" {
		return renameResult{}, &api.Error{Code: api.CodeBadRequest, Message: "new_name is empty; give the symbol's new name"}
	}
	q := c.ask(ctx, string(p.Folder))
	defer q.done()
	t, err := q.targetForEdit(p.symbolParams)
	if because, ok := unavailableAnswer(err); ok {
		return renameResult{Answer: because}, nil
	}
	switch {
	case err != nil:
		return renameResult{}, err
	case !renames.offeredBy(t.server):
		return renameResult{Answer: q.lacks(t.server, renames)}, nil
	case !refers.offeredBy(t.server):
		return renameResult{Answer: q.lacks(t.server, refers)}, nil
	}
	server := t.server
	// The provider renames only in code it has loaded, so load every file that could use the symbol first.
	found, err := q.uses(t)
	if refused(err) {
		return renameResult{Answer: q.unavailable(server.Name(), firstLine(err.Error()))}, nil
	}
	if err != nil {
		return renameResult{}, err
	}
	outside := func(file string) renameResult {
		return renameResult{Answer: q.unavailable(server.Name(), cmp.Or(p.Symbol, t.name)+" is declared outside the folder's own files, in "+q.rel(file))}
	}
	if found.outside != "" && server.Aliased() == "" {
		return outside(found.outside), nil
	}
	// A twin is renamed with the symbol.
	declared := slices.Concat(found.declared, found.twins)
	edit, because, err := q.renameAt(server, t.place, p.NewName)
	if err != nil {
		return renameResult{}, err
	}
	if because != nil {
		if found.outside != "" {
			return outside(found.outside), nil
		}
		return renameResult{Answer: *because}, nil
	}
	// A server can take a word beside the name for it, such as function.
	if !slices.ContainsFunc(edit.Replaces(), func(each language.Replaced) bool {
		return each.File == t.file && within(t.at, each.Range)
	}) {
		return renameResult{Answer: q.unavailable(server.Name(), fmt.Sprintf("no name to rename is at %s:%d:%d", q.rel(t.file), t.at.Line+1, t.at.Character+1))}, nil
	}
	asked := map[place]bool{}
	if err := q.followAliases(server, edit, asked, t.name, p.NewName); err != nil {
		return renameResult{}, err
	}
	join := func(from place) error {
		more, because, err := q.renameAt(server, from, p.NewName)
		if err != nil || because != nil {
			return err
		}
		// A variable that is named by taking the thing from an object keeps the
		// old name there for the object's sake, which is renamed too.
		for _, each := range more.Replaces() {
			at := place{each.File, position(each.Range.Start)}
			if each.NewText != t.name+": "+p.NewName {
				continue
			}
			if !slices.Contains(found.places, at) {
				leads, err := q.definitionAt(server, at)
				if err != nil {
					return err
				}
				if !slices.ContainsFunc(edit.Replaces(), func(is language.Replaced) bool {
					return slices.ContainsFunc(leads, func(to place) bool { return is.File == to.file && within(to.at, is.Range) })
				}) {
					q.doubt([]string{at.file}, "it takes "+t.name+" from an object that may have it under the new name now")
					continue
				}
			}
			more.Reword(each, p.NewName)
		}
		if err := edit.JoinRename(more, p.NewName); err != nil {
			return &api.Error{Code: api.CodeConflict, Message: server.Name() + " answers the rename differently from " + q.rel(from.file) + ": " + err.Error() + "; nothing was changed"}
		}
		return q.followAliases(server, edit, asked, t.name, p.NewName)
	}
	made, err := q.plan(server, edit)
	if err != nil {
		return renameResult{}, err
	}
	// What the edit keeps the old name for beside the new one is something else
	// of that name, and so are the uses that only lead there. A use that has
	// another name keeps it, and so do the other files that use what is declared
	// outside the folder: what is renamed is this file's name for it.
	leaves := func() []place {
		if found.outside != "" {
			return nil
		}
		if slices.ContainsFunc(edit.Replaces(), func(each language.Replaced) bool {
			return strings.HasPrefix(each.NewText, t.name+": ")
		}) {
			return nil
		}
		return slices.DeleteFunc(untouchedUses(made.planned, found.places), func(use place) bool {
			lines, err := q.lines(server, use.file)
			return err != nil || !named(lines, use.at, t.name)
		})
	}
	left := leaves()
	leads := make([][]place, len(left))
	if err := each(len(left), func(i int) (err error) {
		if leads[i] = left[i:][:1]; !slices.Contains(declared, left[i]) && defines.offeredBy(server) {
			leads[i], err = q.definitionAt(server, left[i])
		}
		return err
	}); err != nil {
		return renameResult{}, err
	}
	mine := map[place]bool{}
	for i, use := range left {
		mine[use] = leadsTo(leads[i], declared)
	}
	uses, strange, err := ownFirst(q, slices.Clone(left), func(use place) place { return use })
	if err != nil {
		return renameResult{}, err
	}
	for _, use := range uses[len(uses)-strange:] {
		delete(mine, use)
	}
	// Uses left untouched may be of another build of the code, or of a name a
	// file exports the thing under by itself: each is asked too, unless another
	// was asked that brought it.
	from := map[string]bool{}
	for _, use := range uses[:len(uses)-strange] {
		if !mine[use] || slices.ContainsFunc(edit.Replaces(), func(each language.Replaced) bool {
			return each.File == use.file && within(use.at, each.Range)
		}) {
			continue
		}
		from[use.file] = true
		if err := join(use); err != nil {
			return renameResult{}, err
		}
	}
	// An alias that is still there can stand for a name the edit gives a file's
	// export without following it to those that import it: that file is asked.
	for _, each := range edit.Replaces() {
		if !slices.ContainsFunc(edit.Replaces(), func(each language.Replaced) bool {
			return each.NewText == t.name+server.Aliased()+p.NewName
		}) {
			break
		}
		if from[each.File] || each.NewText != p.NewName {
			continue
		}
		from[each.File] = true
		if err := join(place{each.File, position(each.Range.Start)}); err != nil {
			return renameResult{}, err
		}
	}
	if len(from) > 0 {
		if made, err = q.plan(server, edit); err != nil {
			return renameResult{}, err
		}
		left = leaves()
	}
	changed, strange, err := ownFirst(q, slices.Clone(made.planned), func(file language.Planned) place { return place{file: file.File} })
	switch {
	case err != nil:
		return renameResult{}, err
	case strange > 0:
		return outside(changed[len(changed)-1].File), nil
	}
	var kept []string
	for _, use := range left {
		if mine[use] && !slices.Contains(kept, use.file) {
			kept = append(kept, use.file)
		}
	}
	if len(kept) > 0 {
		q.skipFiles("uses in ", kept, server.Name()+" leaves them as they are")
	}
	checked := found.checked
	if len(found.twins) > 0 && !slices.ContainsFunc(found.twins, func(twin place) bool { return slices.Contains(kept, twin.file) }) {
		checked += ", and renamed there"
	}

	gaps := len(q.gaps)
	if err := q.try(server, made, declared, found.own, p.NewName, t.name); err != nil {
		return renameResult{}, err
	}
	if found.outside != "" && len(q.gaps) > gaps {
		return outside(found.outside), nil
	}

	result := renameResult{ID: made.id, Answer: q.answer(server.Name(), checked)}
	result.Changes, result.Applied, err = q.carry(server, made, p.planParams, result.Answer)
	return result, err
}

// followAliases takes a rename on where the server ends it with an alias: from
// OLD as NEW, in a file that imports the name, to where it is declared, and from
// NEW as OLD, in one that exports it again, to those that import it from there.
// An alias stays where what is behind it has another name, or isn't the folder's.
func (q *query) followAliases(server *language.Server, edit *language.Edit, asked map[place]bool, name, newName string) error {
	for server.Aliased() != "" {
		at := slices.IndexFunc(edit.Replaces(), func(each language.Replaced) bool {
			return strings.Contains(each.NewText, server.Aliased()) && !asked[place{each.File, position(each.Range.Start)}]
		})
		if at < 0 {
			break
		}
		each := edit.Replaces()[at]
		from := place{each.File, position(each.Range.Start)}
		asked[from] = true
		if each.NewText == name+server.Aliased()+newName {
			leads, err := q.definitionAt(server, from)
			if err != nil {
				return err
			}
			own := slices.IndexFunc(leads, func(to place) bool {
				lines, err := q.lines(server, to.file)
				return err == nil && named(lines, to.at, name) && to != from
			})
			if own < 0 {
				continue
			}
			from = leads[own]
			if asked[from] {
				continue
			}
			asked[from] = true
			if ours, err := q.ours(from.file); err != nil {
				return err
			} else if !ours {
				continue
			}
		}
		more, because, err := q.renameAt(server, from, newName)
		if err != nil {
			return err
		}
		if because != nil {
			continue
		}
		if err := edit.JoinRename(more, newName); err != nil {
			return &api.Error{Code: api.CodeConflict, Message: server.Name() + " answers the rename differently from " + q.rel(from.file) + ": " + err.Error() + "; nothing was changed"}
		}
	}
	return nil
}

// try shows the server the files as the rename leaves them, and notes what is
// wrong in them that wasn't before, and each place that then leads to something
// else of the new name. A file that spells out an object with a member of the old
// name, or a class that has the new one already, can be wrong though nothing in it
// is renamed, and so can one that hands an object of the same shape to what the
// member's file exports. For a member it looks in those too. A server that loads its root
// looks for all this itself, but not in other builds of the code.
func (q *query) try(server *language.Server, made plan, declared, own []place, newName, name string) error {
	if len(made.planned) == 0 {
		return nil
	}
	if server.LoadsRoot() {
		return q.clashes(server, declared, own, newName, name)
	}
	if !checks.offeredBy(server) {
		return nil
	}
	texts := supposedTexts(server, made.planned)
	files := slices.Sorted(maps.Keys(texts))
	type finding struct {
		Range struct {
			Start position `json:"start"`
		} `json:"range"`
		Severity int    `json:"severity"`
		Code     any    `json:"code"`
		Message  string `json:"message"`
	}
	wrong := func(ctx context.Context, files []string) ([][]finding, error) {
		found := make([][]finding, len(files))
		return found, each(len(files), func(i int) error {
			answer, err := server.Request(ctx, checks.method, map[string]any{"textDocument": textDoc(files[i])})
			if err != nil {
				return err
			}
			var report struct {
				Items []finding `json:"items"`
			}
			err = json.Unmarshal(answer, &report)
			found[i] = slices.DeleteFunc(report.Items, func(each finding) bool { return each.Severity > 1 })
			return err
		})
	}
	key := func(each finding) string {
		return fmt.Sprint(each.Code, " ", strings.ReplaceAll(each.Message, newName, name))
	}
	// Each place the edit names anew, before it and in the texts it leaves.
	// plain is the first that has the new name alone.
	var was, written []place
	plain := -1
	var last language.Replaced
	moved := 0
	for _, each := range slices.SortedFunc(slices.Values(made.edit.Replaces()), func(a, b language.Replaced) int {
		return cmp.Or(cmp.Compare(a.File, b.File), cmp.Compare(a.Range.Start.Line, b.Range.Start.Line), cmp.Compare(a.Range.Start.Character, b.Range.Start.Character))
	}) {
		names := occurrences([]string{each.NewText}, newName)
		if len(names) == 0 {
			continue
		}
		if each.File != last.File || each.Range.Start.Line != last.Range.Start.Line {
			moved = 0
		}
		if last = each; each.NewText == newName && plain < 0 {
			plain = len(was)
		}
		was = append(was, place{each.File, position(each.Range.Start)})
		written = append(written, place{each.File, position{Line: each.Range.Start.Line, Character: each.Range.Start.Character + moved + names[0].Character}})
		moved += units(each.NewText) - (each.Range.End.Character - each.Range.Start.Character)
	}
	if len(was) == 0 {
		return nil
	}
	ask := func(ctx context.Context, what operation, at place, more map[string]any) ([]place, error) {
		params := textDocPos(at)
		maps.Copy(params, more)
		answer, err := server.Request(ctx, what.method, params)
		if err != nil {
			return nil, err
		}
		return q.decodePlaces(server, what.method, answer)
	}
	start := slices.IndexFunc(was, func(at place) bool { return slices.Contains(declared, at) })
	if start < 0 {
		start = max(plain, 0)
	}
	reached, err := ask(q.ctx, refers, was[start], includeDeclaration)
	if err != nil {
		return err
	}
	said, err := q.said(server, was[start])
	if err != nil {
		return err
	}
	if kind, _, _ := strings.Cut(said, " "); slices.Contains([]string{"(property)", "(method)", "(accessor)", "(getter)", "(setter)"}, kind) {
		having, err := q.having(server, newName, "")
		if err != nil {
			return err
		}
		importing, err := q.importing(server, was[start].file)
		if err != nil {
			return err
		}
		having = append(having, importing...)
		if err := server.Show(having...); err != nil {
			return err
		}
		for _, at := range own {
			having = append(having, at.file)
		}
		files = slices.Compact(slices.Sorted(slices.Values(slices.Concat(files, having))))
	}
	// A place that leads to one the edit renames has to lead to one after it.
	leads := make([]bool, len(was))
	if err := each(len(was), func(i int) error {
		to, err := ask(q.ctx, defines, was[i], nil)
		leads[i] = leadsTo(to, was)
		return err
	}); err != nil {
		return err
	}
	var after [][]finding
	var elsewhere []string
	err = server.Suppose(q.ctx, texts, func(ctx context.Context) error {
		if after, err = wrong(ctx, files); err != nil {
			return err
		}
		now, err := ask(ctx, refers, written[start], includeDeclaration)
		if err != nil {
			return err
		}
		lost := make([]bool, len(written))
		if err := each(len(written), func(i int) error {
			if lost[i] = slices.Contains(reached, was[i]) && !slices.Contains(now, written[i]); lost[i] || !leads[i] {
				return nil
			}
			to, err := ask(ctx, defines, written[i], nil)
			lost[i] = !leadsTo(to, written)
			return err
		}); err != nil {
			return err
		}
		for i, at := range written {
			if lost[i] {
				elsewhere = append(elsewhere, at.file)
			}
		}
		// A file can have called it that all along: each such place is there
		// before and after.
		called := map[string]int{}
		for _, at := range reached {
			lines, err := q.lines(server, at.file)
			if err != nil {
				return err
			}
			if named(lines, at.at, newName) {
				called[at.file]++
			}
		}
		for _, at := range now {
			lines := strings.Split(texts[at.file], "\n")
			if texts[at.file] == "" {
				if lines, err = q.lines(server, at.file); err != nil {
					return err
				}
			}
			if slices.Contains(written, at) || !named(lines, at.at, newName) {
				continue
			}
			if called[at.file]--; called[at.file] < 0 {
				elsewhere = append(elsewhere, at.file)
			}
		}
		return nil
	})
	if err != nil {
		return err
	}
	var bad []string
	for i, file := range files {
		if len(after[i]) > 0 {
			bad = append(bad, file)
		}
	}
	before, err := wrong(q.ctx, bad)
	if err != nil {
		return err
	}
	var worse []string
	var first string
	for i, file := range bad {
		had := map[string]int{}
		for _, each := range before[i] {
			had[key(each)]++
		}
		for _, each := range after[slices.Index(files, file)] {
			if had[key(each)]--; had[key(each)] < 0 {
				first = cmp.Or(first, fmt.Sprintf("%s, at line %d", firstLine(each.Message), each.Range.Start.Line+1))
				worse = append(worse, file)
			}
		}
	}
	q.doubt(worse, "the rename leaves an error there: "+first)
	q.doubt(elsewhere, newName+" is already the name of something else there")
	return nil
}

// having is every file the server serves that has a name in its text, in one
// folder if it is given. One that can't be read as text is a gap.
func (q *query) having(server *language.Server, name, dir string) ([]string, error) {
	paths, err := workspace.Mentioning(q.ctx, q.folder, workspace.Mention{Text: name, CaseSensitive: true, WholeWord: true})
	var files, unread []string
	for _, path := range paths {
		file := filepath.Join(q.folder, path)
		if server.Language(file) == "" || !server.Within(file) || dir != "" && filepath.Dir(file) != dir {
			continue
		}
		if _, err := q.lines(server, file); err != nil {
			unread = append(unread, file)
			continue
		}
		files = append(files, file)
	}
	q.doubt(unread, "it has the name "+name+" and can't be read as text")
	return files[:min(len(files), limit(server))], err
}

// importing is every file that imports a file by its path, as far as the text of
// the import tells: by the file's name, or its folder's for an index.
func (q *query) importing(server *language.Server, file string) ([]string, error) {
	base := strings.TrimSuffix(filepath.Base(file), filepath.Ext(file))
	if base == "index" {
		base = filepath.Base(filepath.Dir(file))
	}
	paths, err := workspace.Mentioning(q.ctx, q.folder, workspace.Mention{Text: "/" + base, CaseSensitive: true})
	imports := regexp.MustCompile(`/` + regexp.QuoteMeta(base) + `(/index)?(\.\w+)?["']`)
	var files []string
	for _, path := range paths {
		file := filepath.Join(q.folder, path)
		if server.Language(file) == "" || !server.Within(file) {
			continue
		}
		if lines, err := q.lines(server, file); err == nil && slices.ContainsFunc(lines, imports.MatchString) {
			files = append(files, file)
		}
	}
	return files[:min(len(files), limit(server))], err
}

// clashes notes what gopls doesn't look for, since it sees one build of the code
// at a time: the new name declared beside the old one in a file of another build,
// and a method there that goes with the old one through an interface.
func (q *query) clashes(server *language.Server, declared, own []place, newName, name string) error {
	if len(declared) == 0 {
		return nil
	}
	symbols, err := q.outlineAt(server, declared[0].file)
	at := slices.IndexFunc(symbols, func(s symbol) bool { return s.place == declared[0] })
	if err != nil || at < 0 {
		return err
	}
	beside := filepath.Dir(declared[0].file)
	having, err := q.having(server, newName, beside)
	if err != nil {
		return err
	}
	for _, at := range own {
		having = append(having, at.file)
	}
	outlined, err := q.outlined(server, append(having, declared[0].file))
	if err != nil {
		return err
	}
	is := symbols[at]
	asks := func(s symbol) bool {
		return slices.ContainsFunc(outlined[s.file], func(in symbol) bool { return kindName(in.kind) == "interface" && in.holds(s.at) })
	}
	taken := slices.Concat(is.path[:len(is.path)-1], []string{newName})
	var clashing, asking []string
	for file, symbols := range outlined {
		for _, s := range symbols {
			if slices.Equal(s.path, taken) && filepath.Dir(file) == beside && q.packaged(server, file) == q.packaged(server, is.file) {
				clashing = append(clashing, file)
			}
			if len(is.path) > 1 && slices.Contains(own, s.place) && (asks(s) || asks(is)) {
				asking = append(asking, file)
			}
		}
	}
	q.doubt(clashing, newName+" is already the name of something else there")
	q.doubt(asking, "a method "+name+" there can go with this one through an interface")
	return nil
}

// doubt names files that a rename may leave wrong.
func (q *query) doubt(files []string, why string) {
	slices.Sort(files)
	if files = slices.Compact(files); len(files) > 0 {
		q.gap(q.firstAndCount(files), why, files...)
	}
}

// packaged is the name of a Go file's package.
func (q *query) packaged(server *language.Server, file string) string {
	lines, _ := q.lines(server, file)
	for _, line := range lines {
		words := strings.Fields(line)
		if len(words) > 1 && words[0] == "package" && (len(words) == 2 || strings.HasPrefix(words[2], "/")) {
			return words[1]
		}
	}
	return ""
}

// named says whether a name begins at a place in a file's lines.
func named(lines []string, at position, name string) bool {
	if at.Line >= len(lines) {
		return false
	}
	line := utf16.Encode([]rune(lines[at.Line]))
	return at.Character <= len(line) && strings.HasPrefix(strings.TrimLeft(string(utf16.Decode(line[at.Character:])), "'\"`"), name)
}

func requestRename(ctx context.Context, server *language.Server, at place, newName, nothingMsg string) (*language.Edit, error) {
	if string(server.Capability("renameProvider.prepareProvider")) == "true" {
		able, err := server.Request(ctx, "textDocument/prepareRename", textDocPos(at))
		if err != nil {
			return nil, err
		}
		if able.Kind() == 'n' {
			return nil, &api.Error{Code: api.CodeBadRequest, Message: nothingMsg}
		}
	}
	params := textDocPos(at)
	params["newName"] = newName
	answer, err := server.Request(ctx, renames.method, params)
	if err != nil {
		return nil, err
	}
	if answer.Kind() == 'n' {
		return nil, &api.Error{Code: api.CodeBadRequest, Message: nothingMsg}
	}
	return language.ReadEdit(answer)
}

func (q *query) renameAt(server *language.Server, at place, newName string) (*language.Edit, *Answer, error) {
	var edit *language.Edit
	err := q.askShowingOnRefusal(server, at.file, func() (err error) {
		edit, err = requestRename(q.ctx, server, at, newName, server.Name()+" renames nothing at this place")
		return err
	})
	if refused(err) {
		return nil, new(q.unavailable(server.Name(), refusalLines(err))), nil
	}
	return edit, nil, err
}

func untouchedUses(planned []language.Planned, uses []place) []place {
	spans := map[string][]workspace.Span{}
	for _, file := range planned {
		spans[file.File] = file.Spans
	}
	return slices.DeleteFunc(slices.Clone(uses), func(use place) bool {
		return slices.ContainsFunc(spans[use.file], func(span workspace.Span) bool {
			return within(use.at, span)
		})
	})
}

func within(at position, span workspace.Span) bool {
	return comparePlaces(place{at: position(span.Start)}, place{at: at}) <= 0 && comparePlaces(place{at: at}, place{at: position(span.End)}) <= 0
}
