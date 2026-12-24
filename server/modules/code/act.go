package code

import (
	"cmp"
	"context"
	"encoding/json/jsontext"
	"encoding/json/v2"
	"fmt"
	"maps"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/internal/abs"
	"github.com/interfaces-lab/nyte/server/internal/text"
	"github.com/interfaces-lab/nyte/server/modules/language"
	"github.com/interfaces-lab/nyte/server/workspace"
)

var (
	acts      = operation{"actions", "textDocument/codeAction", "codeActionProvider"}
	commands  = operation{"commands", "workspace/executeCommand", "executeCommandProvider"}
	formats   = "textDocument/formatting"
	resolving = "codeAction/resolve"
	// questions is how a provider is asked what a command needs to know
	// before it runs, and lookups how it is asked what a name it would take
	// could be: the requests gopls answers, which LSP does not have yet.
	questions, lookups = "command/resolve", "interactive/listEnum"
	// rounds is how often a provider is asked what a command still needs.
	rounds = 8
)

// reachWithin is how long a command that reaches the network has to answer.
const reachWithin = 2 * time.Minute

// formattingOptions returns the formatting options for text: tabs when more
// lines begin with a tab than with spaces, else the most common indent step.
// Text with no indented line falls back to otherwise.
func formattingOptions(text string, otherwise jsontext.Value) any {
	var (
		tabs, spaces int
		steps        = map[int]int{}
		before       = 0
	)
	for line := range strings.SplitSeq(text, "\n") {
		if strings.TrimSpace(line) == "" {
			continue
		}
		width := len(line) - len(strings.TrimLeft(line, " "))
		switch {
		case strings.HasPrefix(line, "\t"):
			tabs++
		case width > 0:
			spaces++
		}
		if width > before {
			steps[width-before]++
		}
		before = width
	}
	if tabs == 0 && spaces == 0 {
		return otherwise
	}
	size := 0
	for step, lines := range steps {
		if lines > steps[size] || lines == steps[size] && step < size {
			size = step
		}
	}
	if tabs > spaces || size == 0 {
		size = 8
	}
	return map[string]any{"tabSize": size, "insertSpaces": tabs <= spaces}
}

// Action is one thing a provider offers to do to the code at a place.
type Action struct {
	Kind     string  `json:"kind,omitzero" jsonschema:"the provider's kind for it, as LSP names the kinds of code actions, such as refactor.extract.function; absent for one it gives no kind"`
	Title    string  `json:"title" jsonschema:"the provider's words for it"`
	Disabled string  `json:"disabled,omitzero" jsonschema:"why the provider lists it and will not do it here, in its words"`
	Fixes    string  `json:"fixes,omitzero" jsonschema:"for a fix, the message of the finding the provider says it fixes; absent when it names none"`
	Inputs   []Input `json:"inputs,omitzero" jsonschema:"what the provider asks before it does it"`
}

// Input is something a provider asks before it does what it was asked to.
type Input struct {
	Name        string   `json:"name" jsonschema:"the param that answers it: one of the method's own, or a name in inputs"`
	Description string   `json:"description,omitzero" jsonschema:"the provider's words for what it asks"`
	Kind        string   `json:"kind,omitzero" jsonschema:"string; file, a path relative to folder; enum, one of options; or lazyEnum, a name the provider looks up, which may be given short when only one thing has it"`
	Required    bool     `json:"required,omitzero"`
	Default     string   `json:"default,omitzero" jsonschema:"what the provider suggests"`
	Options     []string `json:"options,omitzero" jsonschema:"what an enum takes, or the names a short name matched when it matched several"`
	Error       string   `json:"error,omitzero" jsonschema:"what is wrong with the answer given, in the provider's words where it said so; absent in a list of what an action asks"`
}

type (
	placeParams struct {
		api.Object
		Folder    abs.Path `json:"folder"`
		Path      string   `json:"path" jsonschema:"the file, relative to folder"`
		Line      int      `json:"line" jsonschema:"where the range starts, counted from 1"`
		Column    int      `json:"column" jsonschema:"counted from 1, in UTF-16 units"`
		EndLine   int      `json:"end_line,omitzero" jsonschema:"where the range ends; with end_column, the place just after its last character. Absent for a place alone"`
		EndColumn int      `json:"end_column,omitzero"`
	}
	chosen struct {
		Kind  string `json:"kind,omitzero" jsonschema:"the kind of the action to take: that kind, or one under it and a dot"`
		Title string `json:"title,omitzero" jsonschema:"the title of the action to take, in full, where several have the kind"`
	}
	actionsParams struct {
		placeParams
		Kinds []string `json:"kinds,omitzero" jsonschema:"list only actions of these kinds and the kinds under them, such as refactor or source.organizeImports"`
	}
	actParams struct {
		placeParams
		chosen
		planParams
		Inputs map[string]string `json:"inputs,omitzero" jsonschema:"answers to what the action asks, by name"`
	}
	actionsResult struct {
		api.Object
		Actions []Action `json:"actions" jsonschema:"sorted by kind, then title"`
		Answer  Answer   `json:"answer"`
	}
	// changed is what every method that asks a provider to change code
	// answers.
	changed struct {
		api.Object
		Changes []Change `json:"changes" jsonschema:"one for each file the edit changes, sorted by path"`
		Applied bool     `json:"applied" jsonschema:"the changes were made"`
		ID      string   `json:"id,omitzero" jsonschema:"names the edit by what it changes: the same files and texts give the same id"`
		Actions []Action `json:"actions,omitzero" jsonschema:"when answer is unavailable because more than one action matches, or none of those there is the one named: the actions there, none of which was taken"`
		Inputs  []Input  `json:"inputs,omitzero" jsonschema:"when answer is unavailable because the provider asked for what the call did not give, or refused what it gave: each such input"`
		Leaves  string   `json:"leaves,omitzero" jsonschema:"what the provider is known to leave undone when it does this, whether or not it shows in this edit"`
		Result  api.JSON `json:"result,omitzero" jsonschema:"what the provider's command answered, when that is not an edit"`
		// Unchanged is counted by the methods that take several files.
		Unchanged int    `json:"unchanged,omitzero" jsonschema:"for a call about several files: how many of them the provider was asked about and leaves as they are"`
		Answer    Answer `json:"answer"`
		// nothing says the provider offered no action where it was asked, or
		// one that does nothing.
		nothing bool
	}
)

type (
	// span is a range of a text, as LSP writes one.
	span struct {
		Start position `json:"start"`
		End   position `json:"end"`
	}
	// offer is an action as its provider listed it.
	offer struct {
		Action
		raw     jsontext.Value
		edit    jsontext.Value
		command *command
	}
	command struct {
		Command   string           `json:"command"`
		Arguments []jsontext.Value `json:"arguments,omitzero"`
		Answers   []formAnswer     `json:"formAnswers,omitzero"`
	}
	formAnswer struct {
		ID    string `json:"id"`
		Value string `json:"value"`
	}
	formField struct {
		ID          string `json:"id"`
		Description string `json:"description"`
		Type        *struct {
			Kind    string `json:"kind"`
			Entries []struct {
				Value string `json:"value"`
			} `json:"entries"`
			Source string         `json:"source"`
			Config jsontext.Value `json:"config"`
		} `json:"type"`
		Required bool           `json:"required"`
		Default  jsontext.Value `json:"default"`
		Error    string         `json:"error"`
	}
	// spread is which uses of a symbol an operation on it changes.
	spread uint8
	// doing is one operation asked of a provider: where, how its row says
	// it is carried out, and what the caller gave for it.
	doing struct {
		server *language.Server
		file   string
		at     span
		// row is how the provider's row carries it out. Where several of the
		// row's operations could, they are rows, and row is then the one
		// that has the kind of the action taken.
		row  language.Operation
		rows []language.Operation
		// kinds are the kinds of action asked for, those of row and rows
		// when it is nil. among narrows them to those the caller asked for,
		// and chosen names the one action to take.
		kinds, among []string
		chosen
		// findings are what the provider finds at the place, as it wrote
		// them, which it is told with the question: it offers a fix for a
		// finding only then.
		findings []jsontext.Value
		// about names the finding the action is a fix for, for an answer
		// that says the provider offers none.
		about string
		// inputs answer what the provider asks, lists those of its
		// questions that come numbered, values fill the arguments of the
		// row's command, and name is what to call what it makes.
		inputs map[string]string
		lists  map[string][]string
		values map[string]any
		name   string
		// uses is every use of the symbol the operation is on, where spread
		// says they change with it.
		uses   *used
		spread spread
		// already says the code is as was asked, so an edit that changes
		// nothing is what was asked for. Any other says the provider passed
		// over something.
		already bool
	}
)

const (
	// toEvery changes every use of the symbol, as a change of its
	// parameters does.
	toEvery spread = iota
	// toSome changes the uses or none of them, as a move does: it changes
	// them when they then reach the symbol another way.
	toSome
)

type spot struct {
	file   string
	server *language.Server
	at     span
}

// spot is the file and the range a call names by path, line and column.
func (q *query) spot(p placeParams) (spot, error) {
	if p.EndLine == 0 && p.EndColumn == 0 {
		p.EndLine, p.EndColumn = p.Line, p.Column
	}
	if !filepath.IsLocal(p.Path) || p.Line < 1 || p.Column < 1 || p.EndLine < p.Line || p.EndColumn < 1 || p.EndLine == p.Line && p.EndColumn < p.Column {
		return spot{}, &api.Error{Code: api.CodeBadRequest, Message: "give a path inside the folder, a line and a column counted from 1, and an end, when there is one, at or after them"}
	}
	file := filepath.Join(q.folder, p.Path)
	server, err := q.serve(file)
	if err != nil {
		return spot{}, err
	}
	if err := q.present(file); err != nil {
		return spot{}, err
	}
	lines, err := q.lines(server, file)
	if err != nil {
		return spot{}, err
	}
	at := span{Start: position{Line: p.Line - 1, Character: p.Column - 1}, End: position{Line: p.EndLine - 1, Character: p.EndColumn - 1}}
	for _, end := range []position{at.Start, at.End} {
		if end.Line >= len(lines) || end.Character > units(lines[end.Line]) {
			return spot{}, &api.Error{Code: api.CodeBadRequest, Message: fmt.Sprintf("%s has %s, and nothing at %d:%d", q.rel(file), count(len(lines), "line"), end.Line+1, end.Character+1)}
		}
	}
	return spot{file: file, server: server, at: at}, nil
}

// where writes a range as a call gives one.
func (q *query) where(file string, at span) string {
	if at.Start == at.End {
		return fmt.Sprintf("%s:%d:%d", q.rel(file), at.Start.Line+1, at.Start.Character+1)
	}
	return fmt.Sprintf("%s:%d:%d-%d:%d", q.rel(file), at.Start.Line+1, at.Start.Character+1, at.End.Line+1, at.End.Character+1)
}

// offered asks a provider for the actions it offers at a range, of the
// kinds given, or of every kind when none is given. They are sorted by kind
// and title, each once.
func (q *query) offered(server *language.Server, file string, at span, kinds []string, findings []jsontext.Value) ([]offer, error) {
	// A provider may list nothing unless a kind is asked for, as tsc --lsp
	// does, and may leave out, when all the kinds it names are asked for, a
	// kind it does not name, as gopls does. The empty kind is over every
	// kind. So without kinds it is asked twice: with no kind, and with that.
	only := [][]string{kinds}
	if len(kinds) == 0 {
		only = [][]string{nil, {""}}
	}
	var found []offer
	for _, kinds := range only {
		actionCtx := map[string]any{"diagnostics": slices.Concat([]jsontext.Value{}, findings), "triggerKind": 1}
		if kinds != nil {
			actionCtx["only"] = kinds
		}
		var answer jsontext.Value
		err := q.askShowingOnRefusal(server, file, func() (err error) {
			answer, err = server.Request(q.ctx, acts.method, map[string]any{"textDocument": map[string]string{"uri": language.URI(file)}, "range": at, "context": actionCtx})
			return err
		})
		if err != nil {
			return nil, err
		}
		var listed []jsontext.Value
		if answer.Kind() == '[' {
			if err := json.Unmarshal(answer, &listed); err != nil {
				return nil, fmt.Errorf("%s answered %s with what isn't a list of actions: %w", server.Name(), acts.method, err)
			}
		}
		for _, raw := range listed {
			each, err := parseOffer(raw)
			if err != nil {
				return nil, fmt.Errorf("%s answered %s with what isn't a list of actions: %w", server.Name(), acts.method, err)
			}
			if !slices.ContainsFunc(found, func(have offer) bool { return string(have.raw) == string(raw) }) {
				found = append(found, each)
			}
		}
	}
	slices.SortStableFunc(found, func(a, b offer) int { return cmp.Or(cmp.Compare(a.Kind, b.Kind), cmp.Compare(a.Title, b.Title)) })
	return found, nil
}

func parseOffer(raw jsontext.Value) (offer, error) {
	// Canonicalize, so the same action from both requests compares equal byte for byte.
	if err := raw.Canonicalize(); err != nil {
		return offer{}, err
	}
	// An action is a code action, or a command alone, whose command is its name.
	var item struct {
		Title    string `json:"title"`
		Kind     string `json:"kind"`
		Disabled *struct {
			Reason string `json:"reason"`
		} `json:"disabled"`
		Edit        jsontext.Value   `json:"edit"`
		Command     jsontext.Value   `json:"command"`
		Arguments   []jsontext.Value `json:"arguments"`
		Diagnostics []struct {
			Message string `json:"message"`
		} `json:"diagnostics"`
	}
	if err := json.Unmarshal(raw, &item); err != nil {
		return offer{}, err
	}
	each := offer{Kind: item.Kind, Title: item.Title, raw: raw, edit: item.Edit}
	if item.Disabled != nil {
		each.Disabled = cmp.Or(item.Disabled.Reason, "disabled")
	}
	if len(item.Diagnostics) > 0 {
		each.Fixes = firstLine(item.Diagnostics[0].Message)
	}
	switch item.Command.Kind() {
	case '"':
		each.command = &command{Arguments: item.Arguments}
		if err := json.Unmarshal(item.Command, &each.command.Command); err != nil {
			return offer{}, err
		}
	case '{':
		each.command = &command{}
		if err := json.Unmarshal(item.Command, each.command); err != nil {
			return offer{}, err
		}
	}
	return each, nil
}

// under says a kind is the kind asked for, or one under it and a dot.
func under(kind, asked string) bool {
	return asked == "" || kind == asked || strings.HasPrefix(kind, asked+".")
}

// interactive says a provider answers what a command needs to know.
func interactive(server *language.Server) bool {
	var kinds []string
	_ = json.Unmarshal(server.Capability("experimental.interactiveResolveProvider.kinds"), &kinds)
	return slices.Contains(kinds, "command")
}

// asks is what a provider says a command still needs to know, given the
// answers it has. A provider that says no such thing needs nothing.
func (q *query) asks(server *language.Server, run command) ([]formField, error) {
	if !interactive(server) {
		return nil, nil
	}
	// A provider may run the command to see whether the answers do. An edit
	// it then sends is collected and dropped.
	answer, _, err := server.Collect(q.ctx, questions, run)
	if err != nil {
		return nil, err
	}
	var resolved struct {
		Fields []formField `json:"formFields"`
	}
	if err := json.Unmarshal(answer, &resolved); err != nil {
		return nil, fmt.Errorf("%s answered %s with what isn't a command: %w", server.Name(), questions, err)
	}
	return resolved.Fields, nil
}

// input is a question as an answer lists it, under the name of the param
// that answers it.
func input(field formField, name string) Input {
	asked := Input{Name: name, Description: field.Description, Required: field.Required}
	if field.Type != nil {
		asked.Kind = field.Type.Kind
		for _, entry := range field.Type.Entries {
			asked.Options = append(asked.Options, entry.Value)
		}
	}
	_ = json.Unmarshal(field.Default, &asked.Default)
	return asked
}

// follows is the row's operation that has a kind of action, which says what
// an action of the kind asks is called and what is done after it. It is
// empty when no operation has the kind.
func follows(server *language.Server, kind string) language.Operation {
	for _, name := range server.Operations("") {
		if row := server.Operation(name); slices.Contains(row.Kinds, kind) {
			return row
		}
	}
	return language.Operation{}
}

// listed is the actions as an answer lists them, each with what it asks.
func (q *query) listed(server *language.Server, offers []offer) ([]Action, error) {
	actions := make([]Action, len(offers))
	for i, each := range offers {
		row := follows(server, each.Kind)
		actions[i] = each.Action
		if each.command == nil {
			continue
		}
		fields, err := q.asks(server, *each.command)
		if refused(err) {
			continue
		}
		if err != nil {
			return nil, err
		}
		for _, field := range fields {
			actions[i].Inputs = append(actions[i].Inputs, input(field, cmp.Or(row.Answers[field.ID], field.ID)))
		}
	}
	return actions, nil
}

// answered answers what a provider asks before it runs a command, from what
// the caller gave. The provider keeps nothing between two rounds, so each
// round has every answer. It answers the command with its answers, or what
// was asked that the caller did not give or gave wrongly.
func (q *query) answered(d doing, run command) (command, []Input, error) {
	var (
		server  = d.server
		answers = map[string]string{}
		looked  = map[string]bool{}
		used    = map[string]bool{}
		taken   = map[string]int{}
		wrong   []Input
	)
	for range rounds {
		run.Answers = nil
		for _, id := range slices.Sorted(maps.Keys(answers)) {
			run.Answers = append(run.Answers, formAnswer{ID: id, Value: answers[id]})
		}
		fields, err := q.asks(server, run)
		if err != nil {
			return command{}, nil, err
		}
		more := false
		for _, field := range fields {
			name, given, has, nth := inputFor(d, field)
			if _, listed := d.lists[name]; listed {
				taken[name] = max(taken[name], nth+1)
			}
			used[name] = true
			asked := input(field, name)
			_, sent := answers[field.ID]
			switch {
			case !has && field.Required:
				asked.Error = "not given"
				wrong = append(wrong, asked)
			case !has:
			case sent && field.Error == "":
			case sent && asked.Kind == "lazyEnum" && !looked[field.ID]:
				looked[field.ID] = true
				options, err := q.expandShortName(server, field, given)
				if err != nil {
					return command{}, nil, err
				}
				asked.Options = options
				if len(options) == 1 {
					answers[field.ID], more = options[0], true
					continue
				}
				asked.Error = field.Error
				if len(options) > 1 {
					asked.Error = fmt.Sprintf("%s names %s; give one in full", given, count(len(options), "thing"))
				}
				wrong = append(wrong, asked)
			case sent:
				asked.Error = field.Error
				wrong = append(wrong, asked)
			case asked.Kind == "file" && !filepath.IsLocal(given):
				asked.Error = "give a path inside the folder"
				wrong = append(wrong, asked)
			case asked.Kind == "file":
				answers[field.ID], more = language.URI(filepath.Join(q.folder, given)), true
			case asked.Kind == "enum" && !slices.Contains(asked.Options, given):
				asked.Error = given + " is not one of the options"
				wrong = append(wrong, asked)
			default:
				answers[field.ID], more = given, true
			}
		}
		if len(wrong) > 0 || !more {
			break
		}
	}
	for _, name := range slices.Sorted(maps.Keys(d.lists)) {
		if n := len(d.lists[name]); used[name] && n > taken[name] {
			wrong = append(wrong, Input{Name: name, Error: fmt.Sprintf("%s asks for %d of these here, and %d were given", server.Name(), taken[name], n)})
		}
	}
	return run, append(wrong, unasked(server, d.inputs, d.lists, used)...), nil
}

func inputFor(d doing, field formField) (name, given string, has bool, nth int) {
	name = cmp.Or(d.row.Answers[field.ID], field.ID)
	given, has = d.inputs[name]
	// A question asked again comes numbered, as typeParam1 after
	// typeParam, and takes the next of the list that answers the first.
	if first := strings.TrimRight(field.ID, "0123456789"); d.row.Answers[field.ID] == "" && d.row.Answers[first] != "" {
		name = d.row.Answers[first]
		nth, _ = strconv.Atoi(field.ID[len(first):])
	}
	if list, listed := d.lists[name]; listed {
		if has = nth < len(list); has {
			given = list[nth]
		}
	}
	return name, given, has, nth
}

// expandShortName looks up candidates for a lazyEnum value that the provider
// rejected, keeping entries that end in given after a non-identifier rune.
func (q *query) expandShortName(server *language.Server, field formField, given string) ([]string, error) {
	answer, err := server.Request(q.ctx, lookups, map[string]any{"source": field.Type.Source, "config": field.Type.Config, "query": given})
	if err != nil && !refused(err) {
		return nil, err
	}
	var entries []struct {
		Value string `json:"value"`
	}
	_ = json.Unmarshal(answer, &entries)
	var options []string
	for _, entry := range entries {
		before, ends := strings.CutSuffix(entry.Value, given)
		if last, _ := utf8.DecodeLastRuneInString(before); ends && before != "" && !isNameRune(last) {
			options = append(options, entry.Value)
		}
	}
	slices.Sort(options)
	return slices.Compact(options), nil
}

// unasked is each thing the caller gave that the provider did not ask for.
func unasked(server *language.Server, inputs map[string]string, lists map[string][]string, used map[string]bool) []Input {
	var wrong []Input
	for _, name := range slices.Sorted(maps.Keys(inputs)) {
		if !used[name] {
			wrong = append(wrong, Input{Name: name, Error: server.Name() + " asks for no such thing here"})
		}
	}
	for _, name := range slices.Sorted(maps.Keys(lists)) {
		if !used[name] && len(lists[name]) > 0 {
			wrong = append(wrong, Input{Name: name, Error: server.Name() + " asks for no such thing here"})
		}
	}
	return wrong
}

// filled is the arguments of a row's command, with each ${name} in them
// replaced by the value of that name, and what holds a name with no value
// left out.
func filled(arguments string, values map[string]any) ([]jsontext.Value, error) {
	var template []any
	if err := json.Unmarshal([]byte(arguments), &template); err != nil {
		return nil, err
	}
	absent := new(int)
	var fill func(value any) any
	fill = func(value any) any {
		switch value := value.(type) {
		case string:
			if name, ok := strings.CutPrefix(value, "${"); ok && strings.HasSuffix(name, "}") && !strings.Contains(name, "${") {
				if given, has := values[strings.TrimSuffix(name, "}")]; has {
					return given
				}
				return absent
			}
		case map[string]any:
			for key, inside := range value {
				if value[key] = fill(inside); value[key] == any(absent) {
					delete(value, key)
				}
			}
		case []any:
			kept := value[:0]
			for _, inside := range value {
				if inside = fill(inside); inside != any(absent) {
					kept = append(kept, inside)
				}
			}
			return kept
		}
		return value
	}
	var made []jsontext.Value
	for _, argument := range fill(template).([]any) {
		raw, err := json.Marshal(argument, json.Deterministic(true))
		if err != nil {
			return nil, err
		}
		made = append(made, raw)
	}
	return made, nil
}

// refusalLines joins non-empty lines from err with semicolons. gopls puts
// what a rename would do on the first line and what blocks it on later lines.
func refusalLines(err error) string {
	var parts []string
	for line := range strings.Lines(err.Error()) {
		if words := strings.Join(strings.Fields(line), " "); words != "" {
			parts = append(parts, words)
		}
	}
	return text.Truncate(strings.Join(parts, "; "), textLimit)
}

// refusalText collapses err onto one line.
func refusalText(err error) string {
	return text.Truncate(strings.Join(strings.Fields(err.Error()), " "), textLimit)
}

// none is the answer for an operation that changed nothing, for the reason
// given.
func (q *query) none(server *language.Server, reason string) changed {
	return changed{Answer: q.unavailable(server.Name(), reason)}
}

// unchanged is the answer for an operation the code already is as asked for.
// It is a plan of no change, which is not the one a caller expects that
// planned some.
func (q *query) unchanged(server *language.Server, wanted planParams) (changed, error) {
	made, err := q.plan(server, &language.Edit{})
	if err != nil {
		return changed{}, err
	}
	result := changed{ID: made.id, Answer: q.answer(server.Name(), "nothing is to change")}
	result.Changes, result.Applied, err = q.carry(server, made, wanted, result.Answer)
	return result, err
}

// ran runs a command of a provider's row and answers with its result and
// the edits it sent, which are collected and not applied. The provider is
// first shown the files beside the one the command is about that the row
// names: it may write one it is not shown itself. A command that reaches the
// network is told to stop when it has not answered in time. because is why
// the command did nothing, in the provider's words where it refused.
func (q *query) ran(server *language.Server, row language.Operation, file string, run command) (answer jsontext.Value, sent []*language.Edit, because string, err error) {
	for _, name := range row.Shows {
		beside := filepath.Join(filepath.Dir(file), name)
		if _, missing := os.Stat(beside); missing != nil && !slices.Contains(q.code.files.Open(q.folder), q.rel(beside)) {
			return nil, nil, fmt.Sprintf("%s is not there, and %s writes it itself when it is not shown it, so %s was not run; make the file, which may be empty", q.rel(beside), server.Name(), run.Command), nil
		}
		if err := server.Show(beside); err != nil {
			return nil, nil, "", err
		}
	}
	ctx, stop := context.WithCancel(q.ctx)
	defer stop()
	if row.Reaches != "" {
		late := q.code.after(reachWithin)
		go func() {
			select {
			case <-late:
				stop()
			case <-ctx.Done():
			}
		}()
	}
	answer, sent, err = server.Collect(ctx, commands.method, run)
	switch {
	case refused(err):
		return nil, nil, refusalText(err), nil
	case err != nil && ctx.Err() != nil && q.ctx.Err() == nil:
		return nil, nil, fmt.Sprintf("%s did not finish %s within %d s and was told to stop; it reaches %s", server.Name(), run.Command, int(reachWithin.Seconds()), row.Reaches), nil
	}
	return answer, sent, "", err
}

type madeEdit struct {
	edit    *language.Edit
	row     language.Operation
	already bool
}

// perform is the one path every operation that changes code takes. It finds
// the provider's action for it, or the row's command; lists what matched
// when that is not one thing; has the provider make the edit, answering what
// it asks from what the caller gave; takes the edit from wherever the
// provider puts it; does to the text the edit leaves what the row says comes
// after, each step on the text the last one left; and plans the whole as one
// edit, which is answered or applied. Whatever stops it changes nothing.
func (q *query) perform(d doing, wanted planParams) (changed, error) {
	m, stopped, err := q.made(d)
	if err != nil {
		return changed{}, err
	}
	if stopped != nil {
		return *stopped, nil
	}
	return q.finished(d, m, wanted)
}

// made returns the edit the provider produced for d, or a terminal answer.
func (q *query) made(d doing) (madeEdit, *changed, error) {
	server, row := d.server, d.row
	// A provider is asked to change a file it is shown, as an editor that
	// has the file open asks it. gopls answers for a file it is not shown
	// by what it happens to have worked out before, and so not always
	// alike: it takes what a declaration needs along on a move, or not.
	if err := server.Show(d.file); err != nil {
		return madeEdit{}, nil, err
	}
	var (
		edit    *language.Edit
		run     command
		stopped *changed
		err     error
	)
	if row.Command != "" {
		run, stopped, err = q.commandOf(d)
	} else {
		var picked offer
		picked, row, stopped, err = q.pickAction(d)
		if err == nil && stopped == nil {
			edit, run, stopped, err = q.actionEdit(server, picked)
		}
	}
	if err != nil || stopped != nil {
		return madeEdit{}, stopped, err
	}
	if d.name != "" && !slices.Contains(row.Then, "rename") {
		return madeEdit{}, new(q.none(server, server.Name()+" names what this makes itself, and nothing says how to rename it; leave name out")), nil
	}
	if edit != nil {
		if wrong := unasked(server, d.inputs, d.lists, nil); len(wrong) > 0 {
			return madeEdit{}, new(q.inputsNeeded(server, wrong)), nil
		}
		return madeEdit{edit: edit, row: row, already: d.already}, nil, nil
	}
	run, stopped, err = q.answerInputs(d, row, run)
	if err != nil || stopped != nil {
		return madeEdit{}, stopped, err
	}
	return q.runForEdit(d, row, run)
}

func (q *query) inputsNeeded(server *language.Server, wrong []Input) changed {
	because := q.none(server, fmt.Sprintf("%s needs %s that the call does not give, or gives as it does not take it; inputs says which", server.Name(), count(len(wrong), "input")))
	because.Inputs = wrong
	return because
}

func (q *query) commandOf(d doing) (command, *changed, error) {
	if !d.server.Offers(commands.method, commands.capability) {
		return command{}, &changed{Answer: q.lacks(d.server, commands)}, nil
	}
	args, err := filled(d.row.Arguments, d.values)
	if err != nil {
		return command{}, nil, fmt.Errorf("the arguments of %s are not JSON: %w", d.row.Command, err)
	}
	return command{Command: d.row.Command, Arguments: args}, nil, nil
}

func (q *query) pickAction(d doing) (offer, language.Operation, *changed, error) {
	server := d.server
	if !server.Offers(acts.method, acts.capability) {
		return offer{}, language.Operation{}, &changed{Answer: q.lacks(server, acts)}, nil
	}
	if why := server.Withholds(d.Kind); why != "" {
		return offer{}, language.Operation{}, new(q.none(server, why)), nil
	}
	rows, kinds := d.rows, d.kinds
	if rows == nil {
		rows = []language.Operation{d.row}
	}
	if kinds == nil {
		for _, each := range rows {
			kinds = append(kinds, each.Kinds...)
		}
	}
	there, err := q.offered(server, d.file, d.at, kinds, d.findings)
	if err != nil {
		return offer{}, language.Operation{}, nil, err
	}
	// A provider answers for the kinds asked for and may add others.
	there = slices.DeleteFunc(there, func(each offer) bool {
		return !slices.ContainsFunc(kinds, func(kind string) bool { return under(each.Kind, kind) })
	})
	asked := kinds
	switch {
	case d.Kind != "":
		asked = []string{d.Kind}
	case d.among != nil:
		asked = d.among
	}
	matching := slices.DeleteFunc(slices.Clone(there), func(each offer) bool {
		return !slices.ContainsFunc(asked, func(kind string) bool { return under(each.Kind, kind) }) || d.Title != "" && each.Title != d.Title
	})
	at := q.where(d.file, d.at)
	if d.about != "" {
		at += " for " + d.about
	}
	switch {
	case len(there) == 0:
		because := q.none(server, fmt.Sprintf("%s offers no action of kind %s at %s", server.Name(), strings.Join(asked, " or "), at))
		because.nothing = true
		return offer{}, language.Operation{}, &because, nil
	case len(matching) != 1:
		because := q.none(server, fmt.Sprintf("%s offers no action of kind %s at %s; actions has what it offers there", server.Name(), strings.Join(asked, " or "), at))
		if d.Title != "" {
			because.Answer.Reason = fmt.Sprintf("%s offers no action of kind %s with the title %q at %s; actions has what it offers there", server.Name(), strings.Join(asked, " or "), d.Title, at)
		}
		if len(matching) > 1 {
			because.Answer.Reason = fmt.Sprintf("%s offers %s that match at %s; name one by kind, and by title where several have the kind", server.Name(), count(len(matching), "action"), at)
			there = matching
		}
		if because.Actions, err = q.listed(server, there); err != nil {
			return offer{}, language.Operation{}, nil, err
		}
		return offer{}, language.Operation{}, &because, nil
	}
	picked := matching[0]
	if picked.Disabled != "" {
		return offer{}, language.Operation{}, new(q.none(server, fmt.Sprintf("%s: %s", server.Name(), picked.Disabled))), nil
	}
	row := language.Operation{}
	if idx := slices.IndexFunc(rows, func(each language.Operation) bool { return slices.Contains(each.Kinds, picked.Kind) }); idx >= 0 {
		row = rows[idx]
	}
	return picked, row, nil, nil
}

func (q *query) actionEdit(server *language.Server, picked offer) (*language.Edit, command, *changed, error) {
	// The edit is in the action, or the provider resolves the action to it,
	// or it comes from running the action's command.
	raw, resolves := picked.edit, string(server.Capability("codeActionProvider.resolveProvider")) == "true"
	if raw.Kind() != '{' && picked.command == nil && resolves {
		var resolved struct {
			Edit    jsontext.Value `json:"edit"`
			Command *command       `json:"command"`
		}
		answer, err := server.Request(q.ctx, resolving, picked.raw)
		if err == nil {
			err = json.Unmarshal(answer, &resolved)
		}
		if refused(err) {
			return nil, command{}, new(q.none(server, refusalText(err))), nil
		}
		if err != nil {
			return nil, command{}, nil, err
		}
		raw, picked.command = resolved.Edit, resolved.Command
	}
	var (
		edit *language.Edit
		err  error
	)
	if raw.Kind() == '{' {
		if edit, err = language.ReadEdit(raw); err != nil {
			return nil, command{}, nil, err
		}
	}
	if edit == nil || edit.Empty() {
		if picked.command == nil {
			because := q.none(server, fmt.Sprintf("%s answered no edit and no command for %q", server.Name(), picked.Title))
			because.nothing = true
			return nil, command{}, &because, nil
		}
		return nil, *picked.command, nil, nil
	}
	return edit, command{}, nil, nil
}

func (q *query) answerInputs(d doing, row language.Operation, run command) (command, *changed, error) {
	d.row = row
	run, wrong, err := q.answered(d, run)
	if refused(err) {
		return command{}, new(q.none(d.server, refusalText(err))), nil
	}
	if err != nil {
		return command{}, nil, err
	}
	if len(wrong) > 0 {
		return command{}, new(q.inputsNeeded(d.server, wrong)), nil
	}
	return run, nil, nil
}

func (q *query) runForEdit(d doing, row language.Operation, run command) (madeEdit, *changed, error) {
	server := d.server
	answer, sent, because, err := q.ran(server, row, d.file, run)
	if err != nil {
		return madeEdit{}, nil, err
	}
	if because != "" {
		return madeEdit{}, new(q.none(server, because)), nil
	}
	// A command answers with its edit, or sends it.
	result := changed{Leaves: row.Leaves}
	var keys map[string]jsontext.Value
	if _ = json.Unmarshal(answer, &keys); keys["documentChanges"] != nil || keys["changes"] != nil {
		answered, err := language.ReadEdit(answer)
		if err != nil {
			return madeEdit{}, nil, err
		}
		sent = append(sent, answered)
	} else if answer.Kind() != 'n' && answer.Kind() != 0 {
		result.Result = api.JSON(answer)
	}
	switch len(sent) {
	case 0:
		if result.Result == nil && row.Already {
			return madeEdit{edit: &language.Edit{}, row: row, already: true}, nil, nil
		}
		if result.Result == nil {
			return madeEdit{}, new(q.none(server, fmt.Sprintf("%s ran %s and answered no edit", server.Name(), run.Command))), nil
		}
		result.Answer = q.answer(server.Name(), fmt.Sprintf("%s ran %s", server.Name(), run.Command))
		return madeEdit{}, &result, nil
	case 1:
		return madeEdit{edit: sent[0], row: row, already: d.already}, nil, nil
	default:
		return madeEdit{}, new(q.none(server, fmt.Sprintf("%s sent %d edits for %s, each for the text as it is, which do not make one edit", server.Name(), len(sent), run.Command))), nil
	}
}

// finished applies follow-up steps from m.row to the planned text and plans
// the combined edit, which is answered or applied.
func (q *query) finished(d doing, m madeEdit, wanted planParams) (changed, error) {
	server, row, edit := d.server, m.row, m.edit
	result := changed{Leaves: row.Leaves}
	// What follows is done to the text the edit leaves, which the provider
	// is shown in place of the files while it is asked.
	planned, err := server.Plan(edit)
	if err != nil {
		return changed{}, err
	}
	reached, supposed := planned, false
	for _, step := range row.Then {
		var (
			more    *language.Edit
			stopped *changed
		)
		switch {
		case step == "rename" && d.name != "":
			more, stopped, err = q.renameMade(server, planned, row.Placeholder, d.name)
		case step == "format":
			more, stopped, err = q.formatPlanned(server, planned)
		default:
			continue
		}
		if err != nil {
			return changed{}, err
		}
		if stopped != nil {
			return *stopped, nil
		}
		supposed = true
		if planned, err = server.Further(planned, more); err != nil {
			return changed{}, err
		}
	}
	if supposed {
		edit, planned = language.EditFromPlanned(planned, rewritten)
	}
	made := q.buildPlan(edit, planned)
	if len(made.changes) == 0 && m.already {
		return q.unchanged(server, wanted)
	}
	if len(made.changes) == 0 {
		return q.none(server, server.Name()+" answered an edit that changes nothing"), nil
	}

	checked := ""
	if d.uses != nil {
		checked = d.uses.checked
		q.skipUntouchedUses(server, d.uses, d.spread, reached)
	}
	result.ID, result.Answer = made.id, q.answer(server.Name(), checked)
	result.Changes, result.Applied, err = q.carry(server, made, wanted, result.Answer)
	return result, err
}

func supposedTexts(server *language.Server, planned []language.Planned) map[string]string {
	texts := map[string]string{}
	for _, file := range planned {
		if !file.Gone && server.Language(file.File) != "" && server.Within(file.File) {
			texts[file.File] = file.After
		}
	}
	return texts
}

func (q *query) renameMade(server *language.Server, planned []language.Planned, placeholder, newName string) (*language.Edit, *changed, error) {
	// What the provider named is the one new name matching placeholder.
	pattern, err := regexp.Compile(placeholder)
	if err != nil {
		return nil, nil, err
	}
	var (
		names []string
		at    place
	)
	for _, file := range planned {
		before := strings.Split(file.Before, "\n")
		for n, line := range strings.Split(file.After, "\n") {
			for from := 0; from < len(line); {
				name := wordAt(line[from:], 0)
				if name == "" {
					_, size := utf8.DecodeRuneInString(line[from:])
					from += size
					continue
				}
				if pattern.MatchString(name) && len(occurrences(before, name)) == 0 && !slices.Contains(names, name) {
					if names = append(names, name); len(names) == 1 {
						at = place{file: file.File, at: position{Line: n, Character: units(line[:from])}}
					}
				}
				from += len(name)
			}
		}
	}
	if len(names) != 1 {
		return nil, new(q.none(server, fmt.Sprintf("the edit %s answered brings %s that match %s, so what to name %s can't be told; leave name out", server.Name(), count(len(names), "new name"), placeholder, newName))), nil
	}
	var further jsontext.Value
	err = server.Suppose(q.ctx, supposedTexts(server, planned), func(ctx context.Context) error {
		where := map[string]any{"textDocument": map[string]string{"uri": language.URI(at.file)}, "position": at.at}
		if string(server.Capability("renameProvider.prepareProvider")) == "true" {
			able, err := server.Request(ctx, "textDocument/prepareRename", where)
			if err != nil {
				return err
			}
			if able.Kind() == 'n' {
				return &api.Error{Code: api.CodeBadRequest, Message: fmt.Sprintf("%s renames nothing where it wrote %s", server.Name(), names[0])}
			}
		}
		where["newName"] = newName
		further, err = server.Request(ctx, renames.method, where)
		return err
	})
	if refused(err) {
		return nil, new(q.none(server, refusalText(err))), nil
	}
	if err != nil {
		return nil, nil, err
	}
	more, err := language.ReadEdit(further)
	return more, nil, err
}

func (q *query) formatPlanned(server *language.Server, planned []language.Planned) (*language.Edit, *changed, error) {
	shown := supposedTexts(server, planned)
	edits := map[string]jsontext.Value{}
	err := server.Suppose(q.ctx, shown, func(ctx context.Context) error {
		for _, file := range slices.Sorted(maps.Keys(shown)) {
			answer, err := server.Request(ctx, formats, map[string]any{"textDocument": map[string]string{"uri": language.URI(file)}, "options": formattingOptions(shown[file], server.Formatting())})
			if err != nil {
				return err
			}
			if answer.Kind() == '[' {
				edits[language.URI(file)] = answer
			}
		}
		return nil
	})
	if refused(err) {
		return nil, new(q.none(server, refusalText(err))), nil
	}
	if err != nil {
		return nil, nil, err
	}
	further, err := json.Marshal(map[string]any{"changes": edits}, json.Deterministic(true))
	if err != nil {
		return nil, nil, err
	}
	more, err := language.ReadEdit(further)
	return more, nil, err
}

// skipUntouchedUses records uses that the provider's edit left unchanged.
// For toEvery, a use counts as changed when an edit span starts between it and
// the next use; for toSome, an apart use counts as left when its file has no
// edit span.
func (q *query) skipUntouchedUses(server *language.Server, uses *used, kind spread, reached []language.Planned) {
	var kept []string
	for i, use := range uses.places {
		var spans []workspace.Span
		if at := slices.IndexFunc(reached, func(file language.Planned) bool { return file.File == use.file }); at >= 0 {
			spans = reached[at].Spans
		}
		var touched bool
		switch kind {
		case toEvery:
			touched = slices.ContainsFunc(spans, func(span workspace.Span) bool {
				from := place{file: use.file, at: position(span.Start)}
				return comparePlaces(use, from) <= 0 && (i+1 == len(uses.places) || comparePlaces(from, uses.places[i+1]) < 0)
			})
		case toSome:
			if !slices.Contains(uses.apart, use) {
				continue
			}
			touched = len(spans) > 0
		}
		if !touched && !slices.Contains(uses.declared, use) && !slices.Contains(kept, use.file) {
			kept = append(kept, use.file)
		}
	}
	if len(kept) > 0 {
		q.skipFiles("uses in ", kept, "the edit "+server.Name()+" answers leaves them as they are")
	}
}

// rewritten returns the LSP edits that turn before into after: one for each
// run of lines that differ.
func rewritten(before, after string) []language.TextEdit {
	a, b := slices.Collect(strings.Lines(before)), slices.Collect(strings.Lines(after))
	// The place before line n of the text before, which past its last line
	// is the end of that line when no line break ends it.
	start := func(n int) workspace.Position {
		if n == len(a) && n > 0 && !strings.HasSuffix(a[n-1], "\n") {
			return workspace.Position{Line: n - 1, Character: units(a[n-1])}
		}
		return workspace.Position{Line: n}
	}
	edits := []language.TextEdit{}
	steps := script(a, b)
	for at, i, j := 0, 0, 0; at < len(steps); {
		if steps[at] == ' ' {
			at, i, j = at+1, i+1, j+1
			continue
		}
		from, text := i, ""
		for ; at < len(steps) && steps[at] != ' '; at++ {
			if steps[at] == '-' {
				i++
			} else {
				text, j = text+b[j], j+1
			}
		}
		edits = append(edits, language.TextEdit{Range: workspace.Span{Start: start(from), End: start(i)}, NewText: text})
	}
	return edits
}

func (c *Code) actions(ctx context.Context, _ api.Owner, p actionsParams) (actionsResult, error) {
	q := c.ask(ctx, string(p.Folder))
	defer q.done()
	s, err := q.spot(p.placeParams)
	if because, ok := unavailableAnswer(err); ok {
		return actionsResult{Answer: because}, nil
	}
	if err != nil {
		return actionsResult{}, err
	}
	file, server, at := s.file, s.server, s.at
	if !server.Offers(acts.method, acts.capability) {
		return actionsResult{Answer: q.lacks(server, acts)}, nil
	}
	// It is asked as it is asked to act: about a file it is shown.
	if err := server.Show(file); err != nil {
		return actionsResult{}, err
	}
	there, err := q.offered(server, file, at, p.Kinds, nil)
	if err != nil {
		return actionsResult{}, err
	}
	if len(p.Kinds) > 0 {
		there = slices.DeleteFunc(there, func(each offer) bool {
			return !slices.ContainsFunc(p.Kinds, func(kind string) bool { return under(each.Kind, kind) })
		})
	}
	var result actionsResult
	if len(there) > 0 {
		if result.Actions, err = q.listed(server, there); err != nil {
			return actionsResult{}, err
		}
	}
	result.Answer = q.answer(server.Name(), count(len(result.Actions), "action"))
	return result, nil
}

func (c *Code) act(ctx context.Context, _ api.Owner, p actParams) (changed, error) {
	if p.Kind == "" {
		return changed{}, &api.Error{Code: api.CodeBadRequest, Message: "kind is empty; give the kind of an action code.actions lists"}
	}
	q := c.ask(ctx, string(p.Folder))
	defer q.done()
	s, err := q.spot(p.placeParams)
	if because, ok := unavailableAnswer(err); ok {
		return changed{Answer: because}, nil
	}
	if err != nil {
		return changed{}, err
	}
	file, server, at := s.file, s.server, s.at
	// What follows the action is what the row says follows the operation
	// that has its kind.
	rows := []language.Operation{}
	for _, name := range server.Operations("") {
		rows = append(rows, server.Operation(name))
	}
	return q.perform(doing{server: server, file: file, at: at, rows: rows, kinds: []string{p.Kind}, chosen: p.chosen, inputs: p.Inputs}, p.planParams)
}
