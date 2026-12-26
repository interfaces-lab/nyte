package language

import (
	"cmp"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json/v2"
	"fmt"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"time"
	"unicode"
	"unicode/utf16"

	"github.com/google/jsonschema-go/jsonschema"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/internal/abs"
	"github.com/interfaces-lab/nyte/server/workspace"
)

// usesLimit is how many files that have a name a call looks at, and how many
// uses it lists. An answer cut at either is partial. shownFor is how long the
// files a call had a server shown stay shown, at most.
const (
	usesLimit = 1000
	shownFor  = 2 * time.Minute
)

type Coverage string

const (
	Complete    Coverage = "complete"
	Partial     Coverage = "partial"
	Unavailable Coverage = "unavailable"
)

func (Coverage) JSONSchema() *jsonschema.Schema {
	return &jsonschema.Schema{Type: "string", Enum: []any{Complete, Partial, Unavailable}}
}

type (
	placeParams struct {
		api.Object
		Folder abs.Path `json:"folder"`
		Path   string   `json:"path"`
		Line   int      `json:"line" jsonschema:"counted from 1"`
		Column int      `json:"column" jsonschema:"counted from 1, in UTF-16 units; anywhere in the name, or just after it"`
	}
	newNameParams struct {
		placeParams
		NewName string `json:"new_name"`
		Expect  string `json:"expect,omitzero" jsonschema:"the id of a partial answer: apply the edit if it is still that one"`
	}
	// Checked ends an answer about a name: how much of the code it is for.
	Checked struct {
		Others    []string `json:"others" jsonschema:"the files that have the name in their text and are not in the answer, relative to folder, in path order"`
		Unchecked []string `json:"unchecked,omitzero" jsonschema:"those of others where the name may be the one asked about: the server reads it from a copy of its package that the search does not, or does not know it"`
		State     Coverage `json:"state"`
		Why       string   `json:"why,omitzero" jsonschema:"what a partial answer did not check, or why an unavailable one has nothing"`
	}
	Use struct {
		Path   string `json:"path" jsonschema:"relative to folder, with slashes; absolute when the file is outside it"`
		Line   int    `json:"line" jsonschema:"counted from 1"`
		Column int    `json:"column" jsonschema:"counted from 1, in UTF-16 units"`
		Text   string `json:"text" jsonschema:"that line, without the space around it, cut at 400 bytes"`
	}
	used struct {
		api.Object
		Uses []Use `json:"uses" jsonschema:"sorted by path, line and column"`
		Checked
	}
	renamed struct {
		api.Object
		Applied bool   `json:"applied" jsonschema:"the changes were made"`
		ID      string `json:"id,omitzero" jsonschema:"names the edit by what it changes: the same files and texts give the same id"`
		Files   int    `json:"files" jsonschema:"how many files the edit changes"`
		Places  int    `json:"places" jsonschema:"how many places in them"`
		Checked
	}
)

// spot is a place in a file as a request to a server says it.
func spot(file string, line, character int) map[string]any {
	return map[string]any{"textDocument": map[string]any{"uri": fileURI(file)}, "position": workspace.Position{Line: line, Character: character}}
}

// place reads the name written at a place and serves its file. The first
// usesLimit of the files under the server's root that have the name are the
// answer's others until check takes what it finds from them, and a server
// that answers only for what it is shown is shown those it serves.
func (l *Language) place(ctx context.Context, p placeParams) (s *Server, c Checked, name string, at map[string]any, err error) {
	shared, err := l.files.Text(string(p.Folder), p.Path, "")
	if err != nil {
		return nil, c, "", nil, err
	}
	var line []uint16
	if lines := strings.Split(shared.Text, "\n"); p.Line >= 1 && p.Line <= len(lines) {
		line = utf16.Encode([]rune(lines[p.Line-1]))
	}
	named := func(unit uint16) bool {
		return unit == '_' || unicode.IsLetter(rune(unit)) || unicode.IsDigit(rune(unit))
	}
	from := min(max(p.Column-1, 0), len(line))
	to := from
	for from > 0 && named(line[from-1]) {
		from--
	}
	for to < len(line) && named(line[to]) {
		to++
	}
	if name = string(utf16.Decode(line[from:to])); name == "" {
		return nil, c, "", nil, &api.Error{Code: api.CodeBadRequest, Message: fmt.Sprintf("no name is written at %s:%d:%d", p.Path, p.Line, p.Column)}
	}
	if s, err = l.Serve(ctx, string(p.Folder), p.Path); err != nil {
		return nil, c, "", nil, err
	}
	files, err := workspace.Mentioning(ctx, s.Root(), workspace.Mention{Text: name, CaseSensitive: true, WholeWord: true})
	c.State = Complete
	var show []string
	for _, path := range files[:min(len(files), usesLimit)] {
		file := filepath.Join(s.Root(), path)
		c.Others = append(c.Others, s.rel(file))
		if !s.LoadsRoot() && s.Language(path) != "" {
			show = append(show, file)
		}
	}
	if over := len(files) - len(c.Others); over > 0 {
		c.State, c.Why = Partial, fmt.Sprintf("%d of the %d files that have %s, after %s", over, len(files), name, c.Others[len(c.Others)-1])
	}
	if err := cmp.Or(err, s.Show(show...)); err != nil {
		s.Release()
		return nil, c, "", nil, err
	}
	return s, c, name, spot(filepath.Join(s.folder, p.Path), p.Line-1, p.Column-1), nil
}

// keep releases the server later, so that the files it was shown for a
// question stay shown and the question asked again is answered from what the
// server has loaded: until the next question's server is kept, or for
// shownFor. Such a file that changes on disk is shown again as it is then,
// by changedOnDisk, so a server whose folder isn't watched is released now.
func (s *Server) keep() {
	s.in.mu.Lock()
	last, watched := s.in.kept, s.in.watch != nil
	s.in.kept = s
	s.in.mu.Unlock()
	if watched {
		time.AfterFunc(shownFor, s.Release)
	} else {
		s.Release()
	}
	if last != nil {
		last.Release()
	}
}

// check takes the files of an answer from its others, and asks a server
// that answers only for what it is shown where the name leads in each of the
// rest that it serves: at each place it is written at, until one makes the
// file unchecked or places of them have led anywhere. A file is unchecked
// when the name leads to the file the asked name is declared in;
// out of the files that have the name into that file's package, as to a
// built copy of it; or to the file itself where the server has nothing to
// say of it, as at an import it can't follow. The server lists no such use.
// The path of an import has the name when a file is named after what it
// declares. It leads to the file, not to a place in it, and is no use.
// A file is unchecked too when the server fails to answer for it, and every
// file when it does not say where the asked name is declared.
func (s *Server) check(ctx context.Context, c Checked, name string, at map[string]any, places int, in func(file string) bool) Checked {
	had := slices.Clone(c.Others)
	if c.Others = slices.DeleteFunc(c.Others, in); s.LoadsRoot() {
		return c
	}
	leads := func(at map[string]any) (to string, whole bool, err error) {
		raw, err := s.Request(ctx, "textDocument/definition", at)
		var places []struct {
			URI         string         `json:"uri"`
			Range       workspace.Span `json:"range"`
			Target      string         `json:"targetUri"`
			TargetRange workspace.Span `json:"targetSelectionRange"`
		}
		if err != nil || json.Unmarshal(raw, &places) != nil || len(places) == 0 {
			return "", false, err
		}
		to, _ = uriPath(cmp.Or(places[0].URI, places[0].Target))
		return to, cmp.Or(places[0].Range, places[0].TargetRange) == workspace.Span{}, nil
	}
	declared, path, failed := leads(at)
	if failed == nil && declared == "" {
		failed = fmt.Errorf("%s does not say where it is declared", s.Name())
	}
	home, word := s.Package(declared), regexp.MustCompile(`\b`+regexp.QuoteMeta(name)+`\b`)
	apart := func(file string) (bool, error) {
		text, _ := s.Text(file)
		led := 0
		for _, found := range word.FindAllStringIndex(text, -1) {
			before := text[:found[0]]
			here := spot(file, strings.Count(before, "\n"), len(utf16.Encode([]rune(before[strings.LastIndexByte(before, '\n')+1:]))))
			to, whole, err := leads(here)
			if whole && !path {
				continue
			}
			is := to == declared || !slices.Contains(had, s.rel(to)) && s.Package(to) == home && strings.HasPrefix(to, home)
			if err == nil && to == file {
				said, failed := s.Request(ctx, "textDocument/hover", here)
				is, err = said.Kind() == 'n', failed
			}
			if to != "" {
				led++
			}
			if is || err != nil || led == places {
				return is || err != nil, err
			}
		}
		return false, nil
	}
	for _, other := range c.Others {
		file := filepath.Join(s.folder, other)
		if s.Language(file) == "" {
			continue
		}
		is, err := true, failed
		if declared != "" {
			is, err = apart(file)
		}
		if failed = cmp.Or(failed, err); is {
			c.Unchecked = append(c.Unchecked, other)
		}
	}
	if len(c.Unchecked) > 0 {
		why := fmt.Sprintf("%d files where %s may be this name, read from a copy of its package or unknown to %s, as %s", len(c.Unchecked), name, s.Name(), c.Unchecked[0])
		if failed != nil {
			why = fmt.Sprintf("%d files where %s was not told from this name, as %s: %v", len(c.Unchecked), name, c.Unchecked[0], failed)
		}
		c.State, c.Why = Partial, strings.TrimPrefix(c.Why+"; "+why, "; ")
	}
	return c
}

// rel is a file's path as an answer names it.
func (s *Server) rel(file string) string {
	if rel, ok := strings.CutPrefix(file, s.folder+string(filepath.Separator)); ok {
		return filepath.ToSlash(rel)
	}
	return file
}

func (l *Language) uses(ctx context.Context, _ api.Owner, p placeParams) (used, error) {
	s, c, name, at, err := l.place(ctx, p)
	if err != nil {
		return used{State: Unavailable, Why: err.Error()}, ctx.Err()
	}
	defer s.keep()
	raw, err := s.Request(ctx, "textDocument/references", map[string]any{"textDocument": at["textDocument"], "position": at["position"], "context": map[string]any{"includeDeclaration": true}})
	if err != nil {
		return used{State: Unavailable, Why: err.Error()}, ctx.Err()
	}
	var places []struct {
		URI   string         `json:"uri"`
		Range workspace.Span `json:"range"`
	}
	if err := json.Unmarshal(raw, &places); err != nil {
		return used{}, err
	}
	var uses []Use
	for _, place := range places {
		file, _ := uriPath(place.URI)
		uses = append(uses, Use{Path: s.rel(file), Line: place.Range.Start.Line + 1, Column: place.Range.Start.Character + 1})
	}
	slices.SortFunc(uses, func(a, b Use) int {
		return cmp.Or(cmp.Compare(a.Path, b.Path), cmp.Compare(a.Line, b.Line), cmp.Compare(a.Column, b.Column))
	})
	uses = slices.Compact(uses)
	if over := len(uses) - usesLimit; over > 0 {
		uses = uses[:usesLimit]
		c.State, c.Why = Partial, strings.TrimPrefix(fmt.Sprintf("%s; %d of the %d uses, after %s:%d", c.Why, over, usesLimit+over, uses[usesLimit-1].Path, uses[usesLimit-1].Line), "; ")
	}
	var lines []string
	for i, use := range uses {
		if i == 0 || use.Path != uses[i-1].Path {
			file := use.Path
			if !filepath.IsAbs(file) {
				file = filepath.Join(s.folder, file)
			}
			text, _ := s.Text(file)
			lines = strings.Split(text, "\n")
		}
		if use.Line <= len(lines) {
			text := strings.TrimSpace(lines[use.Line-1])
			uses[i].Text = strings.ToValidUTF8(text[:min(len(text), 400)], "")
		}
	}
	return used{Uses: uses, Checked: s.check(ctx, c, name, at, 1, func(file string) bool {
		return slices.ContainsFunc(uses, func(use Use) bool { return use.Path == file })
	})}, nil
}

func (l *Language) rename(ctx context.Context, _ api.Owner, p newNameParams) (renamed, error) {
	s, c, name, at, err := l.place(ctx, p.placeParams)
	if err != nil {
		return renamed{State: Unavailable, Why: err.Error()}, ctx.Err()
	}
	defer s.keep()
	raw, err := s.Request(ctx, "textDocument/rename", map[string]any{"textDocument": at["textDocument"], "position": at["position"], "newName": p.NewName})
	if err != nil {
		return renamed{State: Unavailable, Why: err.Error()}, ctx.Err()
	}
	edit, err := ReadEdit(raw)
	if err != nil {
		return renamed{}, err
	}
	planned, err := s.Plan(edit)
	if err != nil {
		return renamed{}, err
	}
	// An edit is written, so each place a file has the name at is asked about.
	c = s.check(ctx, c, name, at, usesLimit, func(file string) bool {
		return slices.ContainsFunc(planned, func(change Planned) bool { return s.rel(change.File) == file })
	})
	result, sum := renamed{Files: len(planned), Checked: c}, sha256.New()
	for _, change := range planned {
		result.Places += len(change.Spans)
		fmt.Fprintf(sum, "%q %q\n", change.File, change.After)
	}
	result.ID = hex.EncodeToString(sum.Sum(nil)[:8])
	if len(planned) > 0 && (c.State == Complete || p.Expect == result.ID) {
		if err := s.Apply(ctx, edit, planned); err != nil {
			return renamed{}, err
		}
		result.Applied = true
	}
	return result, nil
}
