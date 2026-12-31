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
	if err := q.try(server, made, declared, found, p.NewName, t.name); err != nil {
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

// followNames takes the uses of a symbol on to the files that have it under
// another name and never its own, which mentions leaves unshown: the name an
// import or an export gives it, where that leads to the symbol too, and the
// name of a module that exports it as its default, which a file that imports
// the module has in the import's path. The files that have the other name are
// shown as mentions shows those of a name at that use, and the uses are asked
// for again, until none brings another name. followed says which names were
// taken up, and in how many files, as a clause of checked.
func (q *query) followNames(t *target, listed, declared []place) (uses []place, followed string, err error) {
	server := t.server
	tried, names, files := map[string]bool{t.name: true}, []string{}, map[string]bool{}
	for more := server.Aliased() != ""; more; {
		more = false
		for _, at := range listed {
			other, written := q.otherName(server, at)
			if other == "" || tried[other] {
				continue
			}
			tried[other] = true
			// A type is written the same way: value as Type.
			if written != (place{}) {
				leads, err := q.definitionAt(server, written)
				if err != nil && !refused(err) {
					return nil, "", err
				}
				if !leadsTo(leads, declared) {
					continue
				}
			}
			found, err := q.mentions(&target{place: at, server: server, name: other})
			if err != nil {
				return nil, "", err
			}
			for _, file := range found.files {
				files[file] = true
			}
			names, more = append(names, other), true
		}
		if more {
			if listed, err = q.referencesAt(server, t.place); err != nil {
				return nil, "", err
			}
		}
	}
	if len(names) > 0 {
		followed = fmt.Sprintf("; followed as %s into %s", strings.Join(names, ", "), count(len(files), "file"))
	}
	return listed, followed, nil
}

// otherName is the name a use gives its symbol beside the one written there,
// as far as the line tells: NEW in OLD as NEW, with where NEW is written, or,
// where the line exports the module's default, the module's name, which is its
// file's, or its folder's for an index.
func (q *query) otherName(server *language.Server, at place) (name string, written place) {
	lines, err := q.lines(server, at.file)
	if err != nil || at.at.Line >= len(lines) {
		return "", place{}
	}
	line := lines[at.at.Line]
	rest := line[byteOffset(line, at.at.Character):]
	old := wordAt(rest, 0)
	if as, aliased := strings.CutPrefix(rest[len(old):], server.Aliased()); aliased && old != "" {
		name = wordAt(as, 0)
		written = place{at.file, position{Line: at.at.Line, Character: at.at.Character + units(old+server.Aliased())}}
	}
	if name != "default" && !strings.Contains(line, "export default ") && !strings.Contains(line, "export { default }") {
		return name, written
	}
	module := strings.TrimSuffix(filepath.Base(at.file), filepath.Ext(at.file))
	if module == "index" {
		module = filepath.Base(filepath.Dir(at.file))
	}
	return module, place{}
}

// try shows the server the files as the rename leaves them, and notes what is
// wrong in them that wasn't before, and each place that then leads to something
// else of the new name. A file that spells out an object with a member of the old
// name, or a class that has the new one already, can be wrong though nothing in it
// is renamed, and so can one that hands an object of the same shape to what the
// member's file exports. For a member it looks in those too. A server that loads its root
// looks for most of this itself, and clashes for the rest.
func (q *query) try(server *language.Server, made plan, declared []place, found used, newName, name string) error {
	if len(made.planned) == 0 {
		return nil
	}
	if server.LoadsRoot() {
		return q.clashes(server, made, declared, found, newName, name)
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
		for _, at := range found.own {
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

// clashes notes what gopls doesn't look for. It sees one build of the code at a
// time, so it misses the new name declared beside the old one in a file of
// another build, and a method there that goes with the old one through an
// interface. Nor does it look in a package that imports the old name with a
// dot, or where a struct or interface without a name is written again.
func (q *query) clashes(server *language.Server, made plan, declared []place, found used, newName, name string) error {
	if len(declared) == 0 || found.mentioned.local {
		return nil
	}
	symbols, err := q.outlineAt(server, declared[0].file)
	if err != nil {
		return err
	}
	at := slices.IndexFunc(symbols, func(s symbol) bool { return s.place == declared[0] })
	// A member of a struct or interface without a name is in no outline, or is
	// listed under the variable or field of that type.
	if at < 0 || len(symbols[at].path) > 1 && slices.ContainsFunc(symbols, func(s symbol) bool {
		return slices.Equal(s.path, symbols[at].path[:len(symbols[at].path)-1]) && slices.Contains([]string{"variable", "field"}, kindName(s.kind))
	}) {
		if err := q.unnamed(server, made, found.mentioned, declared[0], name); err != nil || at < 0 {
			return err
		}
	}
	is := symbols[at]
	homes := []home{{filepath.Dir(is.file), q.packaged(server, is.file)}}
	if len(is.path) == 1 {
		dotted, err := q.dotted(server, made, is.file)
		if err != nil {
			return err
		}
		homes = append(homes, dotted...)
	}
	var having []string
	for _, each := range homes {
		in, err := q.having(server, newName, each.dir)
		if err != nil {
			return err
		}
		having = append(having, in...)
	}
	for _, at := range found.own {
		having = append(having, at.file)
	}
	outlined, err := q.outlined(server, append(having, is.file))
	if err != nil {
		return err
	}
	asks := func(s symbol) bool {
		return slices.ContainsFunc(outlined[s.file], func(in symbol) bool { return kindName(in.kind) == "interface" && in.holds(s.at) })
	}
	taken := slices.Concat(is.path[:len(is.path)-1], []string{newName})
	var clashing, asking []string
	for file, symbols := range outlined {
		for _, s := range symbols {
			if slices.Equal(s.path, taken) && slices.Contains(homes, home{filepath.Dir(file), q.packaged(server, file)}) {
				clashing = append(clashing, file)
			}
			if len(is.path) > 1 && slices.Contains(found.own, s.place) && (asks(s) || asks(is)) {
				asking = append(asking, file)
			}
		}
	}
	q.doubt(clashing, newName+" is already the name of something else there")
	q.doubt(asking, "a method "+name+" there can go with this one through an interface")
	return nil
}

// home is a Go package by its folder and name: a folder can have a package and
// its external tests.
type home struct{ dir, name string }

// dotted is the package of each file the edit changes, outside the declared
// one's folder, that imports the declared one's package with a dot and so has
// its names as its own. One gopls can't say the imports of is a gap.
func (q *query) dotted(server *language.Server, made plan, declared string) ([]home, error) {
	var offered []string
	_ = json.Unmarshal(server.Capability("executeCommandProvider.commands"), &offered)
	if !slices.Contains(offered, "gopls.list_imports") {
		return nil, nil
	}
	var files []string
	for _, each := range made.planned {
		if filepath.Dir(each.File) != filepath.Dir(declared) && server.Language(each.File) != "" {
			files = append(files, each.File)
		}
	}
	type imported struct{ Path, Name string }
	imports := make([][]imported, len(files))
	unsaid := make([]bool, len(files))
	if err := each(len(files), func(i int) error {
		err := q.askShowingOnRefusal(server, files[i], func() error {
			answer, err := server.Request(q.ctx, commands.method, map[string]any{"command": "gopls.list_imports", "arguments": []any{map[string]string{"URI": language.URI(files[i])}}})
			if err != nil {
				return err
			}
			var listed struct{ Imports []imported }
			err = json.Unmarshal(answer, &listed)
			imports[i] = slices.DeleteFunc(listed.Imports, func(each imported) bool { return each.Name != "." })
			return err
		})
		if refused(err) {
			unsaid[i] = true
			return nil
		}
		return err
	}); err != nil {
		return nil, err
	}
	var gaps []string
	for i, file := range files {
		if unsaid[i] {
			gaps = append(gaps, file)
		}
	}
	q.doubt(gaps, "gopls doesn't say what it imports, and it may import the name with a dot")
	if !slices.ContainsFunc(imports, func(each []imported) bool { return len(each) > 0 }) {
		return nil, nil
	}
	answer, err := server.Request(q.ctx, commands.method, map[string]any{"command": "gopls.packages", "arguments": []any{map[string][]string{"Files": {language.URI(declared)}}}})
	if err != nil {
		return nil, err
	}
	var packages struct{ Packages []struct{ Path string } }
	if err := json.Unmarshal(answer, &packages); err != nil {
		return nil, err
	}
	var homes []home
	for i, file := range files {
		if slices.ContainsFunc(imports[i], func(each imported) bool {
			return slices.ContainsFunc(packages.Packages, func(p struct{ Path string }) bool { return p.Path == each.Path })
		}) {
			if at := (home{filepath.Dir(file), q.packaged(server, file)}); !slices.Contains(homes, at) {
				homes = append(homes, at)
			}
		}
	}
	return homes, nil
}

// unnamed notes where the struct or interface that a member is renamed in is
// written again without a name. gopls renames the member of the one it is
// asked about, and the two are then different types. A struct is the same
// where gopls writes it the same; an interface can take another that has the
// method too.
func (q *query) unnamed(server *language.Server, made plan, mentioned mentioned, declared place, name string) error {
	said, err := q.said(server, declared)
	field := strings.HasPrefix(said, "field ")
	if err != nil || !field && !strings.HasPrefix(said, "func (interface) ") {
		return err
	}
	shape, err := q.shape(server, declared)
	if err != nil || shape == "" {
		return err
	}
	// A file that writes the same struct has every word gopls writes it with.
	words := strings.FieldsFunc(strings.ReplaceAll(shape, `\`, ""), func(r rune) bool { return !isNameRune(r) })
	var left []place
	for _, file := range mentioned.files {
		lines, err := q.lines(server, file)
		if err != nil {
			return err
		}
		if field && slices.ContainsFunc(words, func(word string) bool { return len(occurrences(lines, word)) == 0 }) {
			continue
		}
		for _, at := range mentioned.at[file] {
			if !slices.ContainsFunc(made.edit.Replaces(), func(each language.Replaced) bool { return each.File == file && within(at, each.Range) }) {
				left = append(left, place{file, at})
			}
		}
	}
	again := make([]bool, len(left))
	if err := each(len(left), func(i int) error {
		leads, err := q.definitionAt(server, left[i])
		if refused(err) {
			return nil
		}
		if err != nil || !slices.Contains(leads, left[i]) {
			return err
		}
		if said, err := q.said(server, left[i]); err != nil || !strings.HasPrefix(said, "field ") && !strings.HasPrefix(said, "func (") {
			return err
		}
		theirs, err := q.shape(server, left[i])
		again[i] = theirs == shape || !field && strings.HasPrefix(theirs, "interface{")
		return err
	}); err != nil {
		return err
	}
	var files []string
	for i, at := range left {
		if again[i] {
			files = append(files, at.file)
		}
	}
	if field {
		q.doubt(files, shape+" is written there too, and keeps "+name)
	} else {
		q.doubt(files, "an interface there has a method "+name+" too, and keeps it")
	}
	return nil
}

// shape is the struct or interface type a member is declared in, as gopls
// hovers it at the type's keyword: struct{Port int}. It is empty for what is
// not a member of one.
func (q *query) shape(server *language.Server, at place) (string, error) {
	answer, err := server.Request(q.ctx, "textDocument/selectionRange", map[string]any{"textDocument": textDoc(at.file), "positions": []position{at.at}})
	if err != nil {
		return "", err
	}
	type span struct {
		Range  workspace.Span `json:"range"`
		Parent *span          `json:"parent"`
	}
	var spans []span
	if err := json.Unmarshal(answer, &spans); err != nil || len(spans) == 0 {
		return "", err
	}
	// Up from the name: the field, which gopls hovers as code, the braces, which
	// it says nothing of, and the type, which it hovers as text.
	for each := spans[0].Parent; each != nil; each = each.Parent {
		if position(each.Range.Start) == at.at {
			continue
		}
		answer, err := server.Request(q.ctx, "textDocument/hover", textDocPos(place{at.file, position(each.Range.Start)}))
		if refused(err) {
			continue
		}
		if err != nil {
			return "", err
		}
		var hover struct {
			Contents struct {
				Value string `json:"value"`
			} `json:"contents"`
		}
		if err := json.Unmarshal(answer, &hover); err != nil {
			return "", err
		}
		said := strings.TrimSpace(hover.Contents.Value)
		if said == "" || strings.HasPrefix(said, "```") {
			continue
		}
		if strings.HasPrefix(said, "struct{") || strings.HasPrefix(said, "interface{") {
			return said, nil
		}
		return "", nil
	}
	return "", nil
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
