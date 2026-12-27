package language

import (
	"cmp"
	"context"
	"encoding/json/v2"
	"errors"
	"fmt"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"sync"
	"time"
	"unicode"
	"unicode/utf16"
	"unicode/utf8"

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
)

func inName(r rune) bool {
	return r == '_' || r == '$' || unicode.IsLetter(r) || unicode.IsDigit(r)
}

// written lists where a text has a name as a whole word, as byte offsets.
func written(text, name string) []int {
	var found []int
	for from := 0; ; {
		at := strings.Index(text[from:], name)
		if at < 0 {
			return found
		}
		at += from
		from = at + len(name)
		before, _ := utf8.DecodeLastRuneInString(text[:at])
		after, _ := utf8.DecodeRuneInString(text[from:])
		if !inName(before) && !inName(after) {
			found = append(found, at)
		}
	}
}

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
	named := func(unit uint16) bool { return inName(rune(unit)) }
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
		if !s.LoadsRoot() && s.Language(file) != "" {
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
// rest that it serves, at each place it is written at. A file is unchecked
// when the name leads to the file the asked name is declared in;
// out of the files that have the name into that file's package, as to a
// built copy of it; or to the file itself where the server has nothing to
// say of it, as at an import it can't follow. The server lists no such use.
// The path of an import has the name when a file is named after what it
// declares. It leads to the file, not to a place in it, and is no use.
// A file is unchecked too when the server fails to answer for it, and every
// file when it does not say where the asked name is declared. A server that loads
// its root is asked which files it loaded, and the rest are unchecked.
func (s *Server) check(ctx context.Context, c Checked, name string, at map[string]any, in func(file string) bool) Checked {
	had := slices.Clone(c.Others)
	c.Others = slices.DeleteFunc(c.Others, in)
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
		target := cmp.Or(places[0].Range, places[0].TargetRange)
		return to, target.Start == workspace.Position{} && target.End.Character == 0, nil
	}
	declared, path, failed := leads(at)
	if failed == nil && declared == "" {
		failed = fmt.Errorf("%s does not say where it is declared", s.Name())
	}
	home := s.Package(declared)
	apart := func(file string) (bool, error) {
		if s.LoadsRoot() {
			// It knows every use in the files it loaded, and is asked which those are.
			if _, err := s.Request(ctx, "workspace/executeCommand", map[string]any{
				"command": s.in.server.places.loaded, "arguments": []any{map[string]any{"URI": fileURI(file)}},
			}); err != nil || s.Package(file) == home {
				return err != nil, err
			}
			placed, err := s.Placed(ctx, file)
			return !placed, err
		}
		text, _ := s.Text(file)
		for _, at := range written(text, name) {
			before := text[:at]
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
			if is || err != nil {
				return true, err
			}
		}
		return false, nil
	}
	is, errs := make([]bool, len(c.Others)), make([]error, len(c.Others))
	var asking sync.WaitGroup
	most := make(chan struct{}, 16)
	for i, other := range c.Others {
		file := filepath.Join(s.folder, other)
		if s.Language(file) == "" {
			continue
		}
		most <- struct{}{}
		asking.Go(func() {
			if is[i] = true; declared != "" {
				is[i], errs[i] = apart(file)
			}
			<-most
		})
	}
	asking.Wait()
	for i, other := range c.Others {
		if failed = cmp.Or(failed, errs[i]); is[i] {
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
	type found struct {
		URI   string         `json:"uri"`
		Range workspace.Span `json:"range"`
	}
	find := func() (places []found, err error) {
		raw, err := s.Request(ctx, "textDocument/references", map[string]any{"textDocument": at["textDocument"], "position": at["position"], "context": map[string]any{"includeDeclaration": true}})
		if err == nil {
			err = json.Unmarshal(raw, &places)
		}
		return places, err
	}
	places, err := find()
	// A file that has it under another name is shown too, by that name or by that
	// of the module whose default it is, until no other name turns up.
	names, renamed := map[string]bool{name: true}, regexp.MustCompile(`^[\w$]+`+regexp.QuoteMeta(s.Aliased())+`([\w$]+)`)
	for more := s.Aliased() != ""; more && err == nil; {
		more = false
		for _, place := range places {
			file, _ := uriPath(place.URI)
			text, _ := s.Text(file)
			lines := strings.Split(text, "\n")
			if place.Range.Start.Line >= len(lines) {
				continue // It has changed since.
			}
			line := lines[place.Range.Start.Line]
			from := utf16.Encode([]rune(line))
			other := ""
			if as := renamed.FindStringSubmatch(string(utf16.Decode(from[min(place.Range.Start.Character, len(from)):]))); as != nil {
				other = as[1]
			}
			if other == "default" || strings.Contains(line, "export default ") || strings.Contains(line, "export { default }") {
				if other = strings.TrimSuffix(filepath.Base(file), filepath.Ext(file)); other == "index" {
					other = filepath.Base(filepath.Dir(file))
				}
			}
			if other == "" || names[other] {
				continue
			}
			names[other] = true
			paths, err := workspace.Mentioning(ctx, s.Root(), workspace.Mention{Text: other, CaseSensitive: true, WholeWord: true})
			if err != nil {
				return used{}, err
			}
			if over := len(paths) - usesLimit; over > 0 {
				paths = paths[:usesLimit]
				c.State, c.Why = Partial, strings.TrimPrefix(fmt.Sprintf("%s; %d of the files that have %s, another name of it", c.Why, over, other), "; ")
			}
			for _, path := range paths {
				file := filepath.Join(s.Root(), path)
				if s.Language(file) == "" {
					continue
				}
				if err := s.Show(file); err != nil && !errors.Is(err, errSpared) {
					return used{}, err
				}
				more = true
			}
		}
		if more {
			places, err = find()
		}
	}
	if _, died := errors.AsType[*DiedError](err); died {
		return used{}, err
	}
	if err != nil {
		return used{State: Unavailable, Why: err.Error()}, ctx.Err()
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
	return used{Uses: uses, Checked: s.check(ctx, c, name, at, func(file string) bool {
		return slices.ContainsFunc(uses, func(use Use) bool { return use.Path == file })
	})}, nil
}
