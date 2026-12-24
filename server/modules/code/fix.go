package code

import (
	"context"
	"encoding/json/jsontext"
	"encoding/json/v2"
	"fmt"
	"slices"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/internal/abs"
	"github.com/interfaces-lab/nyte/server/modules/language"
)

type (
	fixParams struct {
		api.Object
		Folder abs.Path `json:"folder"`
		Path   string   `json:"path,omitzero" jsonschema:"the file a finding is in, or with no line a file or a folder to fix all in; the whole folder when absent"`
		Line   int      `json:"line,omitzero" jsonschema:"where the finding starts, as code.check lists it, counted from 1; absent to fix all in path"`
		Column int      `json:"column,omitzero" jsonschema:"counted from 1, in UTF-16 units"`
		Code   string   `json:"code,omitzero" jsonschema:"the finding's code or its source, as code.check lists them, where several findings are at the place"`
		chosen
		planParams
	}
	filesParams struct {
		api.Object
		Folder abs.Path `json:"folder"`
		Paths  []string `json:"paths,omitzero" jsonschema:"files and folders, relative to folder; the whole folder when there are none"`
		planParams
	}
)

// settled has a provider finish working out what it finds in files it is
// shown, where its row says how. gopls answers what an analyzer finds at
// once and has a fix for it only after that.
func (q *query) settled(server *language.Server, files []string) error {
	row := server.Operation("settle")
	if row.Command == "" || !server.Offers(commands.method, commands.capability) {
		return nil
	}
	uris := make([]any, len(files))
	for i, file := range files {
		uris[i] = language.URI(file)
	}
	arguments, err := filled(row.Arguments, map[string]any{"uris": uris})
	if err != nil {
		return fmt.Errorf("the arguments of %s are not JSON: %w", row.Command, err)
	}
	_, err = server.Request(q.ctx, commands.method, command{Command: row.Command, Arguments: arguments})
	return err
}

// finds is what a provider finds at a place of a file it is shown, as it
// wrote the findings, with where the first of them is and what a row of
// code.check names it by. The findings are those that start at the place, or
// else those the place is in, and with a code only those that have it.
// because is why the provider was not asked, or what it said when it
// refused; there are none, and no because, where it finds nothing there.
func (q *query) finds(server *language.Server, file string, at position, code string) (picked []jsontext.Value, where span, about, because string, err error) {
	if !server.Pulls(file) {
		return nil, span{}, "", server.Name() + " is not asked what it finds in a file of this kind", nil
	}
	if err := server.Show(file); err != nil {
		return nil, span{}, "", "", err
	}
	err = q.settled(server, []string{file})
	var items []jsontext.Value
	if err == nil {
		items, because, err = q.pulled(server, file)
	}
	if refused(err) {
		because, err = said(err), nil
	}
	if err != nil || because != "" {
		return nil, span{}, "", because, err
	}
	var around []jsontext.Value
	for _, raw := range items {
		var item struct {
			Range   span           `json:"range"`
			Code    jsontext.Value `json:"code"`
			Source  string         `json:"source"`
			Message string         `json:"message"`
		}
		if err := json.Unmarshal(raw, &item); err != nil {
			return nil, span{}, "", "", fmt.Errorf("%s answered for %s with what isn't a diagnostic: %w", server.Name(), q.rel(file), err)
		}
		named := string(item.Code)
		if item.Code.Kind() == '"' {
			_ = json.Unmarshal(item.Code, &named)
		}
		from, here, to := place{at: item.Range.Start}, place{at: at}, place{at: item.Range.End}
		// A provider names what found a thing as its code, or as its source
		// with a code all its findings share, as gopls names an analyzer.
		if code != "" && named != code && item.Source != code || comparePlaces(from, here) > 0 || comparePlaces(here, to) > 0 {
			continue
		}
		name := item.Source
		switch {
		case named == "" || named == item.Source || named == server.Uncoded():
		case name == "":
			name = named
		default:
			name += "(" + named + ")"
		}
		if len(around) == 0 {
			where, about = item.Range, name
		}
		if around = append(around, raw); from == here {
			if len(picked) == 0 {
				where, about = item.Range, name
			}
			picked = append(picked, raw)
		}
	}
	if picked == nil {
		picked = around
	}
	return picked, where, about, "", nil
}

// whole is the range of all of a file's text, as its provider is shown it.
func (q *query) whole(server *language.Server, file string) (span, error) {
	lines, err := q.lines(server, file)
	if err != nil {
		return span{}, err
	}
	return span{End: position{Line: len(lines) - 1, Character: units(lines[len(lines)-1])}}, nil
}

// sweep is an operation done to each of several files, whose edits are one
// edit: able says a provider offers it, and fits, where it is there, that
// it does for a file; ready is called once for a provider with all its
// files, shown; and each answers with the edit for one file, or none where
// the file is as it should be, or why the file was not done.
type sweep struct {
	name  string
	able  func(*language.Server) bool
	fits  func(*language.Server, string) bool
	ready func(*language.Server, []string) error
	each  func(*language.Server, string) (*language.Edit, string, error)
}

// across does a sweep over the files a call names: each file goes to the
// provider that serves it, the edits are joined, planned as one and answered
// or applied. A file whose provider does not offer the operation is outside
// every scope but one that names it. What was not done is in the query's
// gaps.
func (q *query) across(paths []string, wanted planParams, s sweep) (changed, error) {
	files, given, err := q.scope(paths)
	if err != nil {
		return changed{}, err
	}
	type asked struct {
		file   string
		server *language.Server
	}
	var (
		order    []*language.Server
		readers  = map[language.ProviderKey]*language.Server{}
		asks     []asked
		by       = map[*language.Server][]string{}
		unserved = map[language.ProviderKey]Answer{}
		unread   = map[string][]string{}
	)
	for _, file := range files {
		if language.Named(file) == "" {
			if given[file] {
				unread["no language server serves it"] = append(unread["no language server serves it"], file)
			}
			continue
		}
		key, err := q.providerKey(file)
		if err != nil {
			return changed{}, err
		}
		// What a provider doesn't do it for is outside every scope but one
		// that names it.
		if because, ok := unserved[key]; ok {
			if given[file] {
				unread[because.Reason] = append(unread[because.Reason], file)
			}
			continue
		}
		server, ok := readers[key]
		if !ok {
			server, err = q.serve(file)
			because, missing := unavailableAnswer(err)
			if err != nil && !missing {
				return changed{}, err
			}
			if !missing && !s.able(server) {
				because, missing = q.unoffered(server, s.name), true
			}
			if missing {
				if unserved[key] = because; given[file] {
					unread[because.Reason] = append(unread[because.Reason], file)
				}
				continue
			}
			readers[key], order = server, append(order, server)
		}
		switch {
		case s.fits != nil && !s.fits(server, file):
			if given[file] {
				why := fmt.Sprintf("%s has no %s for a file of this kind", server.Name(), s.name)
				unread[why] = append(unread[why], file)
			}
		case len(by[server]) >= limit(server):
			why := fmt.Sprintf("over the %d files a call takes up with %s", limit(server), server.Name())
			unread[why] = append(unread[why], file)
		default:
			asks, by[server] = append(asks, asked{file, server}), append(by[server], file)
		}
	}
	// With no file to do it to, for one provider's reason, the provider is
	// what the answer is about.
	for why, files := range unread {
		q.skipFiles("", files, why)
	}
	result := changed{Changes: []Change{}}
	if len(asks) == 0 {
		result.Answer = q.unavailable("", fmt.Sprintf("no file in the paths is one a language server has %s for", s.name))
		if because, ok := singleUnserved(unserved); ok {
			result.Answer = q.unavailable(because.Provider, because.Reason)
		} else if len(q.gaps) > 0 {
			result.Answer = q.answer("", "no file")
		}
		return result, nil
	}

	for _, server := range order {
		if err := server.Show(by[server]...); err != nil {
			return changed{}, err
		}
		if s.ready == nil {
			continue
		}
		if err := s.ready(server, by[server]); refused(err) {
			q.skipFiles("", by[server], said(err))
			asks = slices.DeleteFunc(asks, func(ask asked) bool { return ask.server == server })
		} else if err != nil {
			return changed{}, err
		}
	}
	joined, err := language.ReadEdit(jsontext.Value(`{"changes": {}}`))
	if err != nil {
		return changed{}, err
	}
	done, refusals := 0, map[string][]string{}
	for _, ask := range asks {
		edit, why, err := s.each(ask.server, ask.file)
		switch {
		case err != nil:
			return changed{}, err
		case why != "":
			refusals[why] = append(refusals[why], ask.file)
			continue
		case edit != nil:
			if err := joined.Join(edit); err != nil {
				return changed{}, &api.Error{Code: api.CodeConflict, Message: err.Error() + "; nothing was changed"}
			}
		}
		done++
	}
	for why, files := range refusals {
		q.skipFiles("", files, why)
	}
	if len(asks) == 0 {
		result.Answer = q.answer("", "no file")
		return result, nil
	}
	// One provider's handle plans and applies the edit for all: an edit is
	// applied to the files and the documents, whoever serves them.
	server, provider := asks[0].server, asks[0].server.Name()
	if len(readers) > 1 {
		provider = ""
	}
	made, err := q.plan(server, joined)
	if err != nil {
		return changed{}, err
	}
	result.ID, result.Unchanged = made.id, done-len(made.changes)
	result.Answer = q.answer(provider, fmt.Sprintf("%s: %d to change, %d as they are", count(done, "file"), len(made.changes), result.Unchanged))
	result.Changes, result.Applied, err = q.carry(server, made, wanted, result.Answer)
	return result, err
}

func (c *Code) fix(ctx context.Context, _ api.Owner, p fixParams) (changed, error) {
	q := c.ask(ctx, string(p.Folder))
	defer q.done()
	if p.Line == 0 && p.Column == 0 {
		if p.Code != "" || p.Kind != "" || p.Title != "" {
			return changed{}, &api.Error{Code: api.CodeBadRequest, Message: "code, kind and title choose among the fixes for one finding; give its line and column, or leave them out to fix all in the path"}
		}
		// Everything a provider fixes in one go is one action for a file,
		// which it is asked for with all it finds there.
		var paths []string
		if p.Path != "" {
			paths = []string{p.Path}
		}
		return q.across(paths, p.planParams, sweep{
			name:  "fix",
			able:  func(server *language.Server) bool { return server.Operation("fix.all").Kinds != nil },
			fits:  (*language.Server).Pulls,
			ready: q.settled,
			each: func(server *language.Server, file string) (*language.Edit, string, error) {
				findings, refusal, err := q.pulled(server, file)
				if err != nil || refusal != "" {
					return nil, refusal, err
				}
				if findings == nil {
					findings = []jsontext.Value{}
				}
				all, err := q.whole(server, file)
				if err != nil {
					return nil, "", err
				}
				return q.one(doing{server: server, file: file, at: all, row: server.Operation("fix.all"), findings: findings})
			},
		})
	}
	s, err := q.spot(placeParams{Folder: p.Folder, Path: p.Path, Line: p.Line, Column: p.Column})
	if because, ok := unavailableAnswer(err); ok {
		return changed{Changes: []Change{}, Answer: because}, nil
	}
	if err != nil {
		return changed{}, err
	}
	file, server, at := s.file, s.server, s.at
	if server.Operation("fix").Kinds == nil {
		return changed{Changes: []Change{}, Answer: q.unoffered(server, "fix")}, nil
	}
	findings, where, about, none, err := q.finds(server, file, at.Start, p.Code)
	switch {
	case err != nil:
		return changed{}, err
	case none != "":
		return changed{Changes: []Change{}, Answer: q.unavailable(server.Name(), none)}, nil
	case findings == nil && p.Code != "":
		return q.none(server, fmt.Sprintf("%s finds nothing with the code %s at %s; code.check lists what it finds", server.Name(), p.Code, q.where(file, span{at.Start, at.Start}))), nil
	case findings == nil:
		return q.none(server, fmt.Sprintf("%s finds nothing at %s; code.check lists what it finds", server.Name(), q.where(file, span{at.Start, at.Start}))), nil
	}
	return q.perform(doing{server: server, file: file, at: where, row: server.Operation("fix"), chosen: p.chosen, findings: findings, about: about}, p.planParams)
}

// unparsed is what a provider finds in the way of parsing a file, where its
// row says how it names that. When items is non-nil it reuses those diagnostics
// instead of pulling them again. It is empty for a file it parses, and for one
// it says nothing about.
func (q *query) unparsed(server *language.Server, file string, items []jsontext.Value) (string, error) {
	if server.Unparsed() == "" || !server.Pulls(file) {
		return "", nil
	}
	if items == nil {
		var (
			refusal string
			err     error
		)
		if items, refusal, err = q.pulled(server, file); err != nil || refusal != "" {
			return refusal, err
		}
	}
	for _, raw := range items {
		var item struct {
			Range   span   `json:"range"`
			Source  string `json:"source"`
			Message string `json:"message"`
		}
		if err := json.Unmarshal(raw, &item); err != nil {
			return "", fmt.Errorf("%s answered for %s with what isn't a diagnostic: %w", server.Name(), q.rel(file), err)
		}
		if item.Source == server.Unparsed() {
			return fmt.Sprintf("%s: %d:%d: %s", server.Name(), item.Range.Start.Line+1, item.Range.Start.Character+1, firstLine(item.Message)), nil
		}
	}
	return "", nil
}

// one is the edit a provider makes for one file of a sweep: none where it
// offers no action there and the file is as it should be, and otherwise the
// edit or why there is none.
func (q *query) one(d doing) (*language.Edit, string, error) {
	edit, stopped, err := q.made(&d)
	switch {
	case err != nil || stopped == nil:
		return edit, "", err
	case stopped.nothing:
		why, err := q.unparsed(d.server, d.file, d.findings)
		return nil, why, err
	}
	return nil, stopped.Answer.Reason, nil
}

func (c *Code) format(ctx context.Context, _ api.Owner, p filesParams) (changed, error) {
	q := c.ask(ctx, string(p.Folder))
	defer q.done()
	return q.across(p.Paths, p.planParams, sweep{
		name: "format",
		able: func(server *language.Server) bool {
			return server.Formatting() != nil && server.Offers(formats, "documentFormattingProvider")
		},
		each: func(server *language.Server, file string) (*language.Edit, string, error) {
			text, err := server.Text(file)
			if err != nil {
				return nil, "", err
			}
			answer, err := server.Request(q.ctx, formats, map[string]any{"textDocument": map[string]string{"uri": language.URI(file)}, "options": indented(text, server.Formatting())})
			if refused(err) {
				return nil, said(err), nil
			}
			if err != nil || answer.Kind() != '[' {
				return nil, "", err
			}
			raw, err := json.Marshal(map[string]any{"changes": map[string]jsontext.Value{language.URI(file): answer}})
			if err != nil {
				return nil, "", err
			}
			edit, err := language.ReadEdit(raw)
			return edit, "", err
		},
	})
}

func (c *Code) imports(ctx context.Context, _ api.Owner, p filesParams) (changed, error) {
	q := c.ask(ctx, string(p.Folder))
	defer q.done()
	return q.across(p.Paths, p.planParams, sweep{
		name: "imports",
		able: func(server *language.Server) bool { return server.Operation("imports").Kinds != nil },
		each: func(server *language.Server, file string) (*language.Edit, string, error) {
			all, err := q.whole(server, file)
			if err != nil {
				return nil, "", err
			}
			return q.one(doing{server: server, file: file, at: all, row: server.Operation("imports")})
		},
	})
}
