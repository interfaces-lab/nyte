package workspace

import (
	"cmp"
	"context"
	"errors"
	"fmt"
	"regexp"
	"slices"
	"strings"

	"github.com/google/jsonschema-go/jsonschema"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/internal/abs"
)

type replaceParams struct {
	api.Object
	Folder        abs.Path `json:"folder"`
	Query         string   `json:"query"`
	Regex         bool     `json:"regex,omitzero"`
	CaseSensitive bool     `json:"case_sensitive,omitzero"`
	Replacement   string   `json:"replacement"`
	Files         []Found  `json:"files" jsonschema:"the files and their matches as files.search sent them, less those the user left out"`
}

type replaced struct {
	api.Object
	Replaced int       `json:"replaced" jsonschema:"how many matches were replaced"`
	Files    int       `json:"files" jsonschema:"in how many files"`
	Skipped  []skipped `json:"skipped,omitzero" jsonschema:"the files left as they were, in the order they were sent"`
}

type skipped struct {
	Path    string     `json:"path"`
	Reason  skipReason `json:"reason"`
	Message string     `json:"message"`
}

// skipReason says why a file was left as it was.
type skipReason string

const (
	// skipChanged is a file whose text differs from what the search showed.
	skipChanged skipReason = "changed"
	// skipFailed is a file that couldn't be read or written, or where the query
	// doesn't match as the search said.
	skipFailed skipReason = "failed"
)

func (skipReason) JSONSchema() *jsonschema.Schema {
	return &jsonschema.Schema{Type: "string", Enum: []any{skipChanged, skipFailed}}
}

// replaceFound replaces the matches a search found, file by file. A file whose
// matches can't all be replaced is left as it was, and the others go on.
func (w *Workspace) replaceFound(ctx context.Context, _ api.Owner, p replaceParams) (replaced, error) {
	if p.Query == "" {
		return replaced{}, &api.Error{Code: api.CodeBadRequest, Message: "query is empty"}
	}
	expr := p.Query
	if !p.Regex {
		expr = regexp.QuoteMeta(expr)
	}
	if !p.CaseSensitive {
		expr = "(?i)" + expr
	}
	re, err := regexp.Compile(expr)
	if err != nil {
		return replaced{}, &api.Error{Code: api.CodeBadRequest, Message: "Invalid pattern for replacing: " + err.Error()}
	}
	t, _, done, err := w.opened(string(p.Folder))
	if err != nil {
		return replaced{}, err
	}
	defer done()
	var result replaced
	within := Unsettled(ctx)
	for _, file := range p.Files {
		count, err := w.replaceIn(within, t.root, file, p, re)
		refused, _ := errors.AsType[*api.Error](err)
		switch {
		case err == nil:
			result.Replaced += count
			result.Files++
		case refused != nil && (refused.Code == api.CodeConflict || refused.Code == api.CodeNotFound):
			result.Skipped = append(result.Skipped, skipped{Path: file.Path, Reason: skipChanged, Message: refused.Message})
		case ctx.Err() != nil:
			return replaced{}, ctx.Err()
		default:
			result.Skipped = append(result.Skipped, skipped{Path: file.Path, Reason: skipFailed, Message: err.Error()})
		}
	}
	return result, w.Settle(ctx, t.root)
}

// replaceIn replaces a file's matches in one change, if each line that has one
// is still as the search showed it, and answers with how many it replaced.
func (w *Workspace) replaceIn(ctx context.Context, folder string, found Found, p replaceParams, re *regexp.Regexp) (int, error) {
	defer w.Hold(folder, found.Path)()
	shared, err := w.Text(folder, found.Path, "")
	if err != nil {
		return 0, err
	}
	lines := strings.SplitAfter(shared.Text, "\n")
	edits := make([]Edit, 0, len(found.Matches))
	var on lineMatches
	for _, m := range found.Matches {
		if m.Line < 1 || m.Line > len(lines) || shown(lines[m.Line-1]) != m.Text {
			return 0, &api.Error{Code: api.CodeConflict, Message: fmt.Sprintf("line %d of %s changed since the search", m.Line, found.Path)}
		}
		line := strings.TrimRight(lines[m.Line-1], "\r\n")
		if len(line) > lineLimit {
			return 0, &api.Error{Code: api.CodeConflict, Message: fmt.Sprintf("line %d of %s is longer than the search shows, so whether it changed since can't be told", m.Line, found.Path)}
		}
		if on.number != m.Line {
			on = matchesIn(re, m.Line, line)
			on.crlf = strings.HasSuffix(lines[m.Line-1], "\r\n")
		}
		edit, ok := on.edit(p, re, m)
		if !ok {
			return 0, &api.Error{Code: api.CodeBadRequest, Message: fmt.Sprintf("the query doesn't match at line %d, column %d of %s as the search found", m.Line, m.Column, found.Path)}
		}
		edits = append(edits, edit)
	}
	// The edits go from the last in the text to the first, so that none moves another.
	slices.SortFunc(edits, func(a, b Edit) int {
		return cmp.Or(cmp.Compare(b.Range.Start.Line, a.Range.Start.Line), cmp.Compare(b.Range.Start.Character, a.Range.Start.Character))
	})
	edits = slices.CompactFunc(edits, func(a, b Edit) bool { return a.Range.Start == b.Range.Start })
	_, err = w.Change(ctx, folder, found.Path, shared.Version, edits, "replace")
	return len(edits), err
}

// lineMatches has the matches of a query in one line, with the column each
// begins at, counted from 1 in UTF-16 units as files.search counts them.
type lineMatches struct {
	number  int
	text    string
	at      [][]int
	columns []int
	// crlf says the line ends in \r\n, which a line break replacing a match writes too.
	crlf bool
}

func matchesIn(re *regexp.Regexp, number int, text string) lineMatches {
	l := lineMatches{number: number, text: text, at: re.FindAllStringSubmatchIndex(text, -1)}
	column, from := 1, 0
	for _, at := range l.at {
		column += units(text[from:at[0]])
		from = at[0]
		l.columns = append(l.columns, column)
	}
	return l
}

// edit replaces the match that begins at m's column: false when none does, or
// when it is of another length than the search found.
func (l lineMatches) edit(p replaceParams, re *regexp.Regexp, m Match) (Edit, bool) {
	i, ok := slices.BinarySearch(l.columns, m.Column)
	if !ok {
		return Edit{}, false
	}
	at := l.at[i]
	length := units(l.text[at[0]:at[1]])
	if length != m.Length {
		return Edit{}, false
	}
	text := p.Replacement
	if p.Regex {
		text = string(re.ExpandString(nil, p.Replacement, l.text, at))
	}
	if l.crlf {
		text = strings.ReplaceAll(strings.ReplaceAll(text, "\r\n", "\n"), "\n", "\r\n")
	}
	from := Position{Line: m.Line - 1, Character: m.Column - 1}
	return Edit{Range: &Span{Start: from, End: Position{Line: from.Line, Character: from.Character + length}}, Text: text}, true
}
