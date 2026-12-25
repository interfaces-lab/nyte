package code

import (
	"cmp"
	"context"
	"fmt"
	"path/filepath"
	"slices"
	"strings"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/modules/language"
	"github.com/interfaces-lab/nyte/server/workspace"
)

// usesAsked is the most declarations of one name a call finds the uses of.
const usesAsked = 12

type (
	showParams struct {
		symbolParams
		Uses bool `json:"uses,omitzero" jsonschema:"answer with users too, the code around each use"`
	}
	showResult struct {
		api.Object
		Declarations []Declaration `json:"declarations"`
		Users        []Declaration `json:"users,omitzero" jsonschema:"the declarations that use what declarations lists, with the param uses, sorted by where they begin"`
		Answer       Answer        `json:"answer"`
	}
)

// Declaration is a symbol with its code.
type Declaration struct {
	Symbol
	Begins int    `json:"begins" jsonschema:"the line code begins on, counted from 1: the first of what is written right above the declaration, as a doc comment or a decorator, or its own first line"`
	Code   string `json:"code" jsonschema:"the whole lines from begins to end_line, as they are written"`
	Uses   []Use  `json:"uses,omitzero" jsonschema:"in users, each use of what declarations lists"`
	// Unchecked is among the answer's too, which doesn't say what it is of.
	Unchecked []Unchecked `json:"unchecked,omitzero" jsonschema:"what was not checked of this declaration: its code when it can't be read, where it begins and ends when the provider gives no outline of its file, and in declarations the files its name was not looked for in and, with the param uses, its uses. The answer's unchecked has that of all of them"`
}

// Use is a place that uses what was asked about.
type Use struct {
	Line   int   `json:"line" jsonschema:"counted from 1"`
	Column int   `json:"column" jsonschema:"counted from 1, in UTF-16 units"`
	Of     []int `json:"of" jsonschema:"which of declarations this uses, each by its index there. An interface's method and one that implements it have uses in common, as the provider answers for them; two symbols that only have a name in common have none"`
}

func (c *Code) show(ctx context.Context, _ api.Owner, p showParams) (showResult, error) {
	q := c.ask(ctx, string(p.Folder))
	defer q.done()
	declared, err := q.declaring(p.symbolParams)
	if because, ok := unavailableAnswer(err); ok {
		return showResult{Answer: because}, nil
	}
	if err != nil {
		return showResult{}, err
	}
	if p.Uses && len(declared) > usesAsked {
		listed := make([]string, len(declared))
		for i, t := range declared {
			listed[i] = fmt.Sprintf("%s:%d:%d %s", q.rel(t.file), t.at.Line+1, t.at.Character+1, t.name)
		}
		return showResult{}, &api.Error{Code: api.CodeBadRequest, Message: fmt.Sprintf("%s names %d symbols, and a call finds the uses of %d at most; address one with its file or what it is inside before the name:\n%s", p.Symbol, len(declared), usesAsked, strings.Join(listed, "\n"))}
	}

	result := showResult{Declarations: make([]Declaration, len(declared))}
	provider := declared[0].server.Name()
	// What finding the declarations left unchecked is of each of them.
	notLookedIn := slices.Clone(q.gaps)
	for i, t := range declared {
		if result.Declarations[i], err = q.declaration(t); err != nil {
			return showResult{}, err
		}
		result.Declarations[i].Unchecked = append(slices.Clone(notLookedIn), result.Declarations[i].Unchecked...)
		if t.server.Name() != provider {
			provider = ""
		}
	}
	checked := ""
	if p.Uses {
		var unchecked [][]Unchecked
		if result.Users, unchecked, checked, err = q.users(declared); err != nil {
			return showResult{}, err
		}
		for i, left := range unchecked {
			result.Declarations[i].Unchecked = append(result.Declarations[i].Unchecked, left...)
		}
	}
	result.Answer = q.answer(provider, checked)
	return result, nil
}

// declaring finds the declarations a call addresses. A name path stands for
// every symbol whose own name path is it, and when there is none, for every
// one whose name path ends in it: a reader who has a method's name from a call
// of it does not know what it is inside.
func (q *query) declaring(p symbolParams) ([]target, error) {
	if p.Symbol != "" {
		found, err := q.declaringNamed(p.Symbol)
		if err != nil || len(found) > 0 {
			return found, err
		}
	}
	// What no outline has, such as a name of a dependency, is found as for the
	// other methods, whose refusals say what was looked for.
	t, err := q.target(p)
	if err != nil {
		return nil, err
	}
	return q.declaredOf(t)
}

func (q *query) declaredOf(t *target) ([]target, error) {
	if t.declared || !defines.offeredBy(t.server) {
		return []target{*t}, nil
	}
	places, err := q.definitionAt(t.server, t.place)
	if err != nil {
		return nil, err
	}
	if len(places) == 0 {
		return []target{*t}, nil
	}
	var found []target
	for _, at := range sortedUnique(places) {
		found = append(found, target{place: at, server: t.server, name: t.name, declared: true})
	}
	return found, nil
}

func (q *query) declaringNamed(address string) ([]target, error) {
	path, name, inFile := strings.CutLast(address, ":")
	if !inFile {
		path, name = "", address
	}
	// The name may be written as code writes it, (*Cache).Evict or Evict().
	want := parts(name)
	if len(want) == 0 || !filepath.IsLocal(cmp.Or(path, ".")) {
		return nil, nil
	}
	ends := func(s symbol) bool { return hasSuffix(s.path, want) }
	near := func(s symbol) bool { return len(s.path) > 0 && s.path[len(s.path)-1] == want[len(want)-1] }

	var (
		found []symbol
		by    = map[string]*language.Server{}
		read  scanned
	)
	if inFile {
		file := filepath.Join(q.folder, path)
		server, err := q.serve(file)
		if err != nil {
			return nil, err
		}
		if !outlines.offeredBy(server) {
			return nil, nil
		}
		if found, err = q.outlineAt(server, file); err != nil {
			return nil, err
		}
		found = slices.DeleteFunc(found, func(s symbol) bool { return !ends(s) })
		by[file] = server
	} else {
		looked := make([]workspace.Mention, len(want))
		for i, word := range want {
			looked[i] = workspace.Mention{Text: word, CaseSensitive: true, WholeWord: true}
		}
		var err error
		if read, err = q.scan(looked, near); err != nil {
			return nil, err
		}
		if read.none != nil {
			return nil, &unavailableError{answer: *read.none}
		}
		found, by = read.symbols, read.by
	}
	found, others, err := q.matchOutline(found, by, want, false)
	if err != nil {
		return nil, err
	}
	if len(found) == 0 && !inFile && slices.Equal(want, strings.Split(name, ".")) {
		t, u, err := q.targetOutsideOutline(name, want, false, read)
		if err != nil {
			return nil, err
		}
		if t != nil {
			return q.declaredOf(t)
		}
		if len(u.several) > 0 {
			return nil, q.severalWrittenError(name, want, u)
		}
	}
	if others > 0 {
		q.other = otherSymbols(others, strings.Join(want, "."))
	}
	// What is outermost is what a reader most likely means.
	slices.SortStableFunc(found, func(a, b symbol) int { return cmp.Compare(len(a.path), len(b.path)) })
	declared := make([]target, len(found))
	for i, s := range found {
		// A scan reads a file with whichever server of its kind is at hand.
		server, err := q.serve(s.file)
		if err != nil {
			return nil, err
		}
		declared[i] = target{place: s.place, server: server, name: want[len(want)-1], declared: true}
	}
	return declared, nil
}

// declaration reads the code of the symbol declared at a place. A place no
// outline has a symbol at, as a parameter's, is shown with what it is inside.
func (q *query) declaration(t target) (Declaration, error) {
	outline, left, err := q.outlineOf(t.server, t.file)
	if err != nil {
		return Declaration{}, err
	}
	s := symbol{place: t.place, raw: t.name, start: t.at, end: t.at}
	if at := slices.IndexFunc(outline, func(s symbol) bool { return s.place == t.place }); at >= 0 {
		s = outline[at]
	} else if around := innermost(outline, t.at); around != nil {
		s = *around
	}
	row := q.coded(t.server, s, q.opening(t.server, outline, s))
	row.Unchecked = append(row.Unchecked, left...)
	return row, nil
}

// outlineOf is the outline of a file. Without one it is not known which lines a
// declaration goes on for or what a use is in, so that is left unchecked.
func (q *query) outlineOf(server *language.Server, file string) ([]symbol, []Unchecked, error) {
	read, err := q.outlined(server, []string{file})
	outline, asked := read[file]
	if err != nil || len(outline) > 0 {
		return outline, nil, err
	}
	why := ""
	switch {
	case !outlines.offeredBy(server):
		why = server.Name() + " has no " + outlines.capability
	case !asked:
		why = "outside " + q.rel(server.Root()) + ", the root of " + server.Name()
	default:
		// outlined answers alike for a file with no symbols and a refused one.
		_, err := q.outlineAt(server, file)
		if !refused(err) {
			return nil, nil, err
		}
		why = firstLine(err.Error())
	}
	return nil, []Unchecked{q.gapOf("the outline of "+q.rel(file), why)}, nil
}

// opening is the first line of a symbol with what is written right above it,
// which outlines leave out: the lines up to a blank one, to another symbol, or
// to the first line of what the symbol is inside.
func (q *query) opening(server *language.Server, outline []symbol, s symbol) int {
	lines, err := q.lines(server, s.file)
	first := s.start.Line
	if err != nil || first >= len(lines) {
		return first
	}
	for first > 0 && strings.TrimSpace(lines[first-1]) != "" && !slices.ContainsFunc(outline, func(other symbol) bool {
		return other.start.Line == first-1 || other.end.Line == first-1
	}) {
		first--
	}
	return first
}

// coded is a symbol with its lines, from the one given to its last. Lines that
// can't be read are left unchecked.
func (q *query) coded(server *language.Server, s symbol, first int) Declaration {
	row := Declaration{Symbol: q.outlineRow(server, s), Begins: first + 1}
	lines, err := q.lines(server, s.file)
	why := ""
	// A file that is gone reads as an empty one.
	switch gone := q.present(s.file); {
	case gone != nil:
		why = gone.Error()
	case err != nil:
		why = firstLine(err.Error())
	case s.end.Line >= len(lines):
		why = "the file ends before it does"
	default:
		row.Code = strings.Join(lines[first:s.end.Line+1], "\n")
		return row
	}
	row.Unchecked = []Unchecked{q.gapOf("the code of "+cmp.Or(row.Name, "a use")+" in "+row.Path, why)}
	return row
}

// gapOf records a gap and answers with it, for the row it is of.
func (q *query) gapOf(what, why string) Unchecked {
	q.gap(what, why)
	return q.gaps[len(q.gaps)-1]
}

// absorb makes the gaps of a part of the call the call's too, and answers with
// them for the row that part was about.
func (q *query) absorb(part *query) []Unchecked {
	q.gaps = append(q.gaps, part.gaps...)
	return part.gaps
}

// containers are the kinds of what holds other declarations: a use in a method
// is shown with the method, not with its whole class.
var containers = []string{"file", "module", "namespace", "package", "class", "interface", "struct", "enum"}

// users finds the uses of what is declared, and what each use is in: the
// outermost declaration around it that isn't only a container of others. It
// answers too with what was left unchecked of each declaration's own uses.
func (q *query) users(declared []target) ([]Declaration, [][]Unchecked, string, error) {
	var (
		uses      []place
		of        = map[place][]int{}
		unchecked = make([][]Unchecked, len(declared))
		checked   []string
		serving   = map[string]*language.Server{}
	)
	for i, t := range declared {
		if !refers.offeredBy(t.server) {
			unchecked[i] = []Unchecked{q.gapOf("uses of "+t.name, t.server.Name()+" has no "+refers.capability)}
			continue
		}
		own := q.fork()
		found, err := own.uses(&t)
		if err != nil {
			return nil, nil, "", err
		}
		unchecked[i] = q.absorb(own)
		for _, use := range found.places {
			if !slices.Contains(found.declared, use) {
				uses = append(uses, use)
				of[use] = append(of[use], i)
				serving[use.file] = t.server
			}
		}
		if !slices.Contains(checked, found.checked) {
			checked = append(checked, found.checked)
		}
	}

	// A use's file is outlined by the server that found the use.
	around, unoutlined := map[string][]symbol{}, map[string][]Unchecked{}
	for file, server := range serving {
		var err error
		if around[file], unoutlined[file], err = q.outlineOf(server, file); err != nil {
			return nil, nil, "", err
		}
	}
	users := []Declaration{}
	for _, use := range sortedUnique(uses) {
		by := symbol{file: use.file, at: use.at, start: use.at, end: use.at}
		for _, s := range around[use.file] {
			if s.holds(use.at) && !slices.Contains(containers, kindName(s.kind)) {
				by = s
				break
			}
		}
		// A function that calls itself, or a method the one it stands for, is
		// there already.
		if slices.ContainsFunc(declared, func(t target) bool { return t.place == by.place }) {
			continue
		}
		last := len(users) - 1
		if last < 0 || users[last].Path != q.rel(use.file) || users[last].Begins != by.start.Line+1 {
			row := q.coded(serving[use.file], by, by.start.Line)
			row.Unchecked = append(row.Unchecked, unoutlined[use.file]...)
			users = append(users, row)
			last++
		}
		users[last].Uses = append(users[last].Uses, Use{Line: use.at.Line + 1, Column: use.at.Character + 1, Of: of[use]})
	}
	return users, unchecked, strings.Join(checked, "; "), nil
}
