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

type matchedFindings struct {
	raw   []jsontext.Value
	where span
	about string
}

func (q *query) findingsAt(server *language.Server, file string, at position, code string) (matchedFindings, string, error) {
	if !server.Pulls(file) {
		return matchedFindings{}, server.Name() + " is not asked what it finds in a file of this kind", nil
	}
	if err := server.Show(file); err != nil {
		return matchedFindings{}, "", err
	}
	err := q.settled(server, []string{file})
	var (
		items   []jsontext.Value
		because string
	)
	if err == nil {
		items, because, err = q.pulled(server, file)
	}
	if refused(err) {
		because, err = refusalText(err), nil
	}
	if err != nil || because != "" {
		return matchedFindings{}, because, err
	}
	type candidate struct {
		raw  jsontext.Value
		rng  span
		name string
	}
	var containing, exact []candidate
	for _, raw := range items {
		var item rawDiagnostic
		if err := json.Unmarshal(raw, &item); err != nil {
			return matchedFindings{}, "", fmt.Errorf("%s answered for %s with what isn't a diagnostic: %w", server.Name(), q.rel(file), err)
		}
		named := item.codeString()
		from, here, to := place{at: item.Range.Start}, place{at: at}, place{at: item.Range.End}
		// Match by code or by source (gopls names analyzers as source with a shared code).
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
		c := candidate{raw: raw, rng: item.Range, name: name}
		containing = append(containing, c)
		if from == here {
			exact = append(exact, c)
		}
	}
	chosen := exact
	if len(chosen) == 0 {
		chosen = containing
	}
	if len(chosen) == 0 {
		return matchedFindings{}, "", nil
	}
	raws := make([]jsontext.Value, len(chosen))
	for i, c := range chosen {
		raws[i] = c.raw
	}
	return matchedFindings{raw: raws, where: chosen[0].rng, about: chosen[0].name}, "", nil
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

type serverFiles struct {
	server *language.Server
	files  []string
}

func groupByServer(asks []routed) []serverFiles {
	var groups []serverFiles
	index := map[*language.Server]int{}
	for _, ask := range asks {
		i, ok := index[ask.server]
		if !ok {
			i = len(groups)
			index[ask.server] = i
			groups = append(groups, serverFiles{server: ask.server})
		}
		groups[i].files = append(groups[i].files, ask.file)
	}
	return groups
}

func (q *query) across(paths []string, wanted planParams, s sweep) (changed, error) {
	files, given, err := q.scope(paths)
	if err != nil {
		return changed{}, err
	}
	var toRoute, unservedFiles []string
	for _, file := range files {
		if language.Named(file) == "" {
			if given[file] {
				unservedFiles = append(unservedFiles, file)
			}
			continue
		}
		toRoute = append(toRoute, file)
	}
	asks, unread, unserved, err := q.route(toRoute, routePolicy{
		supports: func(server *language.Server) *Answer {
			if !s.able(server) {
				return new(q.unoffered(server, s.name))
			}
			return nil
		},
		skipFile: func(server *language.Server, file string) (string, bool) {
			if s.fits != nil && !s.fits(server, file) {
				if given[file] {
					return fmt.Sprintf("%s has no %s for a file of this kind", server.Name(), s.name), true
				}
				return "", true
			}
			return "", false
		},
		limit:          limit,
		limitVerb:      "takes up",
		recordUnserved: func(file string) bool { return given[file] },
	})
	if err != nil {
		return changed{}, err
	}
	if len(unservedFiles) > 0 {
		unread["no language server serves it"] = unservedFiles
	}
	for why, skipped := range unread {
		q.skipFiles("", skipped, why)
	}
	var result changed
	if len(asks) == 0 {
		result.Answer = q.unavailable("", fmt.Sprintf("no file in the paths is one a language server has %s for", s.name))
		if because, ok := singleUnserved(unserved); ok {
			result.Answer = q.unavailable(because.Provider, because.Reason)
		} else if len(q.gaps) > 0 {
			result.Answer = q.answer("", "no file")
		}
		return result, nil
	}

	byServer := groupByServer(asks)
	for _, group := range byServer {
		if err := group.server.Show(group.files...); err != nil {
			return changed{}, err
		}
		if s.ready == nil {
			continue
		}
		if err := s.ready(group.server, group.files); refused(err) {
			q.skipFiles("", group.files, refusalText(err))
			asks = slices.DeleteFunc(asks, func(ask routed) bool { return ask.server == group.server })
		} else if err != nil {
			return changed{}, err
		}
	}
	joined := &language.Edit{}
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
	for why, skipped := range refusals {
		q.skipFiles("", skipped, why)
	}
	if len(asks) == 0 {
		result.Answer = q.answer("", "no file")
		return result, nil
	}
	// Any serving handle can plan and apply the combined edit to files and documents.
	server, provider := asks[0].server, asks[0].server.Name()
	if len(byServer) > 1 {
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
				return q.sweepEdit(doing{server: server, file: file, at: all, row: server.Operation("fix.all"), findings: findings})
			},
		})
	}
	s, err := q.spot(placeParams{Folder: p.Folder, Path: p.Path, Line: p.Line, Column: p.Column})
	if because, ok := unavailableAnswer(err); ok {
		return changed{Answer: because}, nil
	}
	if err != nil {
		return changed{}, err
	}
	file, server, at := s.file, s.server, s.at
	if server.Operation("fix").Kinds == nil {
		return changed{Answer: q.unoffered(server, "fix")}, nil
	}
	found, none, err := q.findingsAt(server, file, at.Start, p.Code)
	switch {
	case err != nil:
		return changed{}, err
	case none != "":
		return changed{Answer: q.unavailable(server.Name(), none)}, nil
	case found.raw == nil && p.Code != "":
		return q.none(server, fmt.Sprintf("%s finds nothing with the code %s at %s; code.check lists what it finds", server.Name(), p.Code, q.where(file, span{at.Start, at.Start}))), nil
	case found.raw == nil:
		return q.none(server, fmt.Sprintf("%s finds nothing at %s; code.check lists what it finds", server.Name(), q.where(file, span{at.Start, at.Start}))), nil
	}
	return q.perform(doing{server: server, file: file, at: found.where, row: server.Operation("fix"), chosen: p.chosen, findings: found.raw, about: found.about}, p.planParams)
}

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
		var item rawDiagnostic
		if err := json.Unmarshal(raw, &item); err != nil {
			return "", fmt.Errorf("%s answered for %s with what isn't a diagnostic: %w", server.Name(), q.rel(file), err)
		}
		if item.Source == server.Unparsed() {
			return fmt.Sprintf("%s: %d:%d: %s", server.Name(), item.Range.Start.Line+1, item.Range.Start.Character+1, firstLine(item.Message)), nil
		}
	}
	return "", nil
}

func (q *query) sweepEdit(d doing) (*language.Edit, string, error) {
	m, stopped, err := q.made(d)
	switch {
	case err != nil || stopped == nil:
		return m.edit, "", err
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
			answer, err := server.Request(q.ctx, formats, map[string]any{"textDocument": map[string]string{"uri": language.URI(file)}, "options": formattingOptions(text, server.Formatting())})
			if refused(err) {
				return nil, refusalText(err), nil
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
			return q.sweepEdit(doing{server: server, file: file, at: all, row: server.Operation("imports")})
		},
	})
}
