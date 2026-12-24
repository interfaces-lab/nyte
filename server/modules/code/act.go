package code

import (
	"cmp"
	"context"
	"encoding/json/jsontext"
	"encoding/json/v2"
	"fmt"
	"maps"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"unicode/utf8"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/internal/abs"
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

// Action is one thing a provider offers to do to the code at a place.
type Action struct {
	Kind     string  `json:"kind,omitzero" jsonschema:"the provider's kind for it, as LSP names the kinds of code actions, such as refactor.extract.function; absent for one it gives no kind"`
	Title    string  `json:"title" jsonschema:"the provider's words for it"`
	Disabled string  `json:"disabled,omitzero" jsonschema:"why the provider lists it and will not do it here, in its words"`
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
		Answer  Answer   `json:"answer"`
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
		// row is how the provider's row carries it out.
		row language.Operation
		// among narrows the row's kinds to those the caller asked for, and
		// chosen names the one action to take.
		among []string
		chosen
		// inputs answer what the provider asks, values fill the arguments
		// of the row's command, and name is what to call what it makes.
		inputs map[string]string
		values map[string]any
		name   string
		// uses is every use of the symbol the operation is on, where spread
		// says they change with it.
		uses   *used
		spread spread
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

// spot is the file and the range a call names by path, line and column.
func (q *query) spot(p placeParams) (string, *language.Server, span, *Answer, error) {
	if p.EndLine == 0 && p.EndColumn == 0 {
		p.EndLine, p.EndColumn = p.Line, p.Column
	}
	if !filepath.IsLocal(p.Path) || p.Line < 1 || p.Column < 1 || p.EndLine < p.Line || p.EndColumn < 1 || p.EndLine == p.Line && p.EndColumn < p.Column {
		return "", nil, span{}, nil, &api.Error{Code: api.CodeBadRequest, Message: "give a path inside the folder, a line and a column counted from 1, and an end, when there is one, at or after them"}
	}
	file := filepath.Join(q.folder, p.Path)
	server, err := q.serve(file)
	if because, ok := unavailable(err); ok {
		return "", nil, span{}, &because, nil
	}
	if err != nil {
		return "", nil, span{}, nil, err
	}
	lines, err := q.lines(server, file)
	if err != nil {
		return "", nil, span{}, nil, err
	}
	at := span{Start: position{Line: p.Line - 1, Character: p.Column - 1}, End: position{Line: p.EndLine - 1, Character: p.EndColumn - 1}}
	for _, end := range []position{at.Start, at.End} {
		if end.Line >= len(lines) || end.Character > units(lines[end.Line]) {
			return "", nil, span{}, nil, &api.Error{Code: api.CodeBadRequest, Message: fmt.Sprintf("%s has %s, and nothing at %d:%d", q.shown(file), count(len(lines), "line"), end.Line+1, end.Character+1)}
		}
	}
	return file, server, at, nil, nil
}

// where writes a range as a call gives one.
func (q *query) where(file string, at span) string {
	if at.Start == at.End {
		return fmt.Sprintf("%s:%d:%d", q.shown(file), at.Start.Line+1, at.Start.Character+1)
	}
	return fmt.Sprintf("%s:%d:%d-%d:%d", q.shown(file), at.Start.Line+1, at.Start.Character+1, at.End.Line+1, at.End.Character+1)
}

// offered asks a provider for the actions it offers at a range, of the
// kinds given, or of every kind when none is given. They are sorted by kind
// and title, each once.
func (q *query) offered(server *language.Server, file string, at span, kinds []string) ([]offer, error) {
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
		context := map[string]any{"diagnostics": []any{}, "triggerKind": 1}
		if kinds != nil {
			context["only"] = kinds
		}
		var answer jsontext.Value
		err := q.asked(server, file, func() (err error) {
			answer, err = server.Request(q.ctx, acts.method, map[string]any{"textDocument": map[string]string{"uri": language.URI(file)}, "range": at, "context": context})
			return err
		})
		if err != nil {
			return nil, err
		}
		var listed []jsontext.Value
		if answer.Kind() == '[' {
			err = json.Unmarshal(answer, &listed)
		}
		for _, raw := range listed {
			// An action is a code action, or a command alone, whose command
			// is its name.
			var item struct {
				Title    string `json:"title"`
				Kind     string `json:"kind"`
				Disabled *struct {
					Reason string `json:"reason"`
				} `json:"disabled"`
				Edit      jsontext.Value   `json:"edit"`
				Command   jsontext.Value   `json:"command"`
				Arguments []jsontext.Value `json:"arguments"`
			}
			// The two answers have an action each, written alike or with
			// its members in another order.
			if err == nil {
				err = raw.Canonicalize()
			}
			if err == nil {
				err = json.Unmarshal(raw, &item)
			}
			if err != nil {
				break
			}
			each := offer{Kind: item.Kind, Title: item.Title, raw: raw, edit: item.Edit}
			if item.Disabled != nil {
				each.Disabled = cmp.Or(item.Disabled.Reason, "disabled")
			}
			switch item.Command.Kind() {
			case '"':
				each.command = &command{Arguments: item.Arguments}
				err = json.Unmarshal(item.Command, &each.command.Command)
			case '{':
				each.command = &command{}
				err = json.Unmarshal(item.Command, each.command)
			}
			if !slices.ContainsFunc(found, func(have offer) bool { return string(have.raw) == string(raw) }) {
				found = append(found, each)
			}
		}
		if err != nil {
			return nil, fmt.Errorf("%s answered %s with what isn't a list of actions: %w", server.Name(), acts.method, err)
		}
	}
	slices.SortStableFunc(found, func(a, b offer) int { return cmp.Or(cmp.Compare(a.Kind, b.Kind), cmp.Compare(a.Title, b.Title)) })
	return found, nil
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
			name := cmp.Or(d.row.Answers[field.ID], field.ID)
			given, has := d.inputs[name]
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
				// A name the provider does not take as given may be short for
				// one it lists: the one that ends in it, after a character no
				// name has.
				looked[field.ID] = true
				answer, err := server.Request(q.ctx, lookups, map[string]any{"source": field.Type.Source, "config": field.Type.Config, "query": given})
				if err != nil && !refused(err) {
					return command{}, nil, err
				}
				var entries []struct {
					Value string `json:"value"`
				}
				_ = json.Unmarshal(answer, &entries)
				for _, entry := range entries {
					before, ends := strings.CutSuffix(entry.Value, given)
					if last, _ := utf8.DecodeLastRuneInString(before); ends && before != "" && !named(last) {
						asked.Options = append(asked.Options, entry.Value)
					}
				}
				slices.Sort(asked.Options)
				if asked.Options = slices.Compact(asked.Options); len(asked.Options) == 1 {
					answers[field.ID], more = asked.Options[0], true
					continue
				}
				asked.Error = field.Error
				if len(asked.Options) > 1 {
					asked.Error = fmt.Sprintf("%s names %s; give one in full", given, count(len(asked.Options), "thing"))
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
	return run, append(wrong, unasked(server, d.inputs, used)...), nil
}

// unasked is each thing the caller gave that the provider did not ask for.
func unasked(server *language.Server, inputs map[string]string, used map[string]bool) []Input {
	var wrong []Input
	for _, name := range slices.Sorted(maps.Keys(inputs)) {
		if !used[name] {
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
			if name, ok := strings.CutPrefix(value, "${"); ok && strings.HasSuffix(name, "}") {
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

// said is what a provider said when it refused, on one line.
func said(err error) string {
	words := strings.Join(strings.Fields(err.Error()), " ")
	if cut := textLimit; len(words) > cut {
		for cut > 0 && !utf8.RuneStart(words[cut]) {
			cut--
		}
		words = words[:cut]
	}
	return words
}

// none is the answer for an operation that changed nothing, for the reason
// given.
func none(server *language.Server, reason string) changed {
	return changed{Changes: []Change{}, Answer: Answer{State: Unavailable, Provider: server.Name(), Reason: reason}}
}

// perform is the one path every operation that changes code takes. It finds
// the provider's action for it, or the row's command; lists what matched
// when that is not one thing; has the provider make the edit, answering what
// it asks from what the caller gave; takes the edit from wherever the
// provider puts it; does to the text the edit leaves what the row says comes
// after, each step on the text the last one left; and plans the whole as one
// edit, which is answered or applied. Whatever stops it changes nothing.
func (q *query) perform(d doing, wanted planParams) (changed, error) {
	server, row := d.server, d.row
	run := command{Command: row.Command}
	var edit *language.Edit
	// A provider is asked to change a file it is shown, as an editor that
	// has the file open asks it. gopls answers for a file it is not shown
	// by what it happens to have worked out before, and so not always
	// alike: it takes what a declaration needs along on a move, or not.
	if err := server.Show(d.file); err != nil {
		return changed{}, err
	}
	if row.Command != "" {
		if !server.Offers(commands.method, commands.capability) {
			return changed{Changes: []Change{}, Answer: lacks(server, commands)}, nil
		}
		var err error
		if run.Arguments, err = filled(row.Arguments, d.values); err != nil {
			return changed{}, fmt.Errorf("the arguments of %s are not JSON: %w", row.Command, err)
		}
	} else {
		if !server.Offers(acts.method, acts.capability) {
			return changed{Changes: []Change{}, Answer: lacks(server, acts)}, nil
		}
		if why := server.Withholds(d.Kind); why != "" {
			return none(server, why), nil
		}
		kinds := row.Kinds
		there, err := q.offered(server, d.file, d.at, kinds)
		if err != nil {
			return changed{}, err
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
		switch {
		case len(there) == 0:
			return none(server, fmt.Sprintf("%s offers no action of kind %s at %s", server.Name(), strings.Join(asked, " or "), at)), nil
		case len(matching) != 1:
			because := none(server, fmt.Sprintf("%s offers no action of kind %s at %s; actions has what it offers there", server.Name(), strings.Join(asked, " or "), at))
			if d.Title != "" {
				because.Answer.Reason = fmt.Sprintf("%s offers no action of kind %s with the title %q at %s; actions has what it offers there", server.Name(), strings.Join(asked, " or "), d.Title, at)
			}
			if len(matching) > 1 {
				because.Answer.Reason = fmt.Sprintf("%s offers %s at %s that match; name one by kind, and by title where several have the kind", server.Name(), count(len(matching), "action"), at)
				there = matching
			}
			if because.Actions, err = q.listed(server, there); err != nil {
				return changed{}, err
			}
			return because, nil
		}
		picked := matching[0]
		if picked.Disabled != "" {
			return none(server, fmt.Sprintf("%s: %s", server.Name(), picked.Disabled)), nil
		}
		// What follows an action is what the row says follows the operation
		// that has its kind.
		if named := follows(server, picked.Kind); named.Kinds != nil {
			row = named
			d.row = row
		}
		// The edit is in the action, or the provider resolves the action to
		// it, or it comes of running the action's command.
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
				return none(server, said(err)), nil
			}
			if err != nil {
				return changed{}, err
			}
			raw, picked.command = resolved.Edit, resolved.Command
		}
		if raw.Kind() == '{' {
			if edit, err = language.ReadEdit(raw); err != nil {
				return changed{}, err
			}
		}
		if edit == nil || edit.Empty() {
			if edit = nil; picked.command == nil {
				return none(server, fmt.Sprintf("%s answered no edit and no command for %q", server.Name(), picked.Title)), nil
			}
			run = *picked.command
		}
	}
	if d.name != "" && !slices.Contains(row.Then, "rename") {
		return none(server, server.Name()+" names what this makes itself, and nothing says how to rename it; leave name out"), nil
	}

	result := changed{Changes: []Change{}, Leaves: row.Leaves}
	wrong := unasked(server, d.inputs, nil)
	if edit == nil {
		var err error
		if run, wrong, err = q.answered(d, run); refused(err) {
			return none(server, said(err)), nil
		} else if err != nil {
			return changed{}, err
		}
	}
	if len(wrong) > 0 {
		because := none(server, fmt.Sprintf("%s needs %s that the call does not give, or gives as it does not take it; inputs says which", server.Name(), count(len(wrong), "input")))
		because.Inputs = wrong
		return because, nil
	}
	if edit == nil {
		answer, sent, err := server.Collect(q.ctx, commands.method, run)
		if refused(err) {
			return none(server, said(err)), nil
		}
		if err != nil {
			return changed{}, err
		}
		// A command answers with its edit, or sends it.
		var keys map[string]jsontext.Value
		if _ = json.Unmarshal(answer, &keys); keys["documentChanges"] != nil || keys["changes"] != nil {
			answered, err := language.ReadEdit(answer)
			if err != nil {
				return changed{}, err
			}
			sent = append(sent, answered)
		} else if answer.Kind() != 'n' && answer.Kind() != 0 {
			result.Result = api.JSON(answer)
		}
		switch len(sent) {
		case 0:
			if result.Result == nil {
				return none(server, fmt.Sprintf("%s ran %s and answered no edit", server.Name(), run.Command)), nil
			}
			result.Answer = q.answer(server.Name(), fmt.Sprintf("%s ran %s", server.Name(), run.Command))
			return result, nil
		case 1:
			edit = sent[0]
		default:
			return none(server, fmt.Sprintf("%s sent %d edits for %s, each for the text as it is, which do not make one edit", server.Name(), len(sent), run.Command)), nil
		}
	}

	// What follows is done to the text the edit leaves, which the provider
	// is shown in place of the files while it is asked.
	planned, err := server.Plan(edit)
	if err != nil {
		return changed{}, err
	}
	reached, supposed := planned, false
	texts := func() map[string]string {
		texts := map[string]string{}
		for _, file := range planned {
			if !file.Gone && server.Language(file.File) != "" && server.Within(file.File) {
				texts[file.File] = file.After
			}
		}
		return texts
	}
	for _, step := range row.Then {
		var further jsontext.Value
		switch {
		case step == "rename" && d.name != "":
			// What the provider named is the one name the edit brings that
			// the row's pattern matches.
			pattern, err := regexp.Compile(row.Placeholder)
			if err != nil {
				return changed{}, err
			}
			var (
				made []string
				at   place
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
						if pattern.MatchString(name) && len(occurrences(before, name)) == 0 && !slices.Contains(made, name) {
							if made = append(made, name); len(made) == 1 {
								at = place{file: file.File, at: position{Line: n, Character: units(line[:from])}}
							}
						}
						from += len(name)
					}
				}
			}
			if len(made) != 1 {
				return none(server, fmt.Sprintf("the edit %s answered brings %s that match %s, so what to name %s can't be told; leave name out", server.Name(), count(len(made), "new name"), row.Placeholder, d.name)), nil
			}
			err = server.Suppose(q.ctx, texts(), func(ctx context.Context) error {
				where := map[string]any{"textDocument": map[string]string{"uri": language.URI(at.file)}, "position": at.at}
				if string(server.Capability("renameProvider.prepareProvider")) == "true" {
					able, err := server.Request(ctx, "textDocument/prepareRename", where)
					if err != nil {
						return err
					}
					if able.Kind() == 'n' {
						return &api.Error{Code: api.CodeBadRequest, Message: fmt.Sprintf("%s renames nothing where it wrote %s", server.Name(), made[0])}
					}
				}
				where["newName"] = d.name
				further, err = server.Request(ctx, renames.method, where)
				return err
			})
			if refused(err) {
				return none(server, said(err)), nil
			}
			if err != nil {
				return changed{}, err
			}
		case step == "format":
			shown := texts()
			edits := map[string]jsontext.Value{}
			err := server.Suppose(q.ctx, shown, func(ctx context.Context) error {
				for _, file := range slices.Sorted(maps.Keys(shown)) {
					answer, err := server.Request(ctx, formats, map[string]any{"textDocument": map[string]string{"uri": language.URI(file)}, "options": server.Formatting()})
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
				return none(server, said(err)), nil
			}
			if err != nil {
				return changed{}, err
			}
			if further, err = json.Marshal(map[string]any{"changes": edits}, json.Deterministic(true)); err != nil {
				return changed{}, err
			}
		default:
			continue
		}
		supposed = true
		more, err := language.ReadEdit(further)
		if err != nil {
			return changed{}, err
		}
		if planned, err = server.Further(planned, more); err != nil {
			return changed{}, err
		}
	}
	// An edit made of several is written again as one, for the text as it
	// is: each run of lines that differ is one span of it.
	if supposed {
		var steps []any
		for _, file := range planned {
			uri := language.URI(file.File)
			if file.Gone {
				steps = append(steps, map[string]any{"kind": "delete", "uri": uri})
				continue
			}
			if file.Made {
				steps = append(steps, map[string]any{"kind": "create", "uri": uri})
			}
			steps = append(steps, map[string]any{"textDocument": map[string]any{"uri": uri, "version": nil}, "edits": rewritten(file.Before, file.After)})
		}
		raw, err := json.Marshal(map[string]any{"documentChanges": steps}, json.Deterministic(true))
		if err != nil {
			return changed{}, err
		}
		if edit, err = language.ReadEdit(raw); err != nil {
			return changed{}, err
		}
	}
	made, err := q.plan(server, edit)
	if err != nil {
		return changed{}, err
	}
	if len(made.changes) == 0 {
		return none(server, server.Name()+" answered an edit that changes nothing"), nil
	}

	// A provider changes the uses it knows from the view of the code the
	// symbol's file is in. A use that should have changed and did not is
	// said. Where every use changes, one has changed when the provider's
	// edit changes the text from where it is written to the next place the
	// symbol is: what is passed to it comes after its name. Where the uses
	// change or none does, nothing says which it is here, so a use known
	// from another view counts as left when its file is.
	checked := ""
	if d.uses != nil {
		checked = d.uses.checked
		var kept []string
		for i, use := range d.uses.places {
			spans := []workspace.Span{}
			if at := slices.IndexFunc(reached, func(file language.Planned) bool { return file.File == use.file }); at >= 0 {
				spans = reached[at].Spans
			}
			touched := len(spans) > 0
			if d.spread == toEvery {
				touched = slices.ContainsFunc(spans, func(span workspace.Span) bool {
					from := place{file: use.file, at: position(span.Start)}
					return comparePlaces(use, from) <= 0 && (i+1 == len(d.uses.places) || comparePlaces(from, d.uses.places[i+1]) < 0)
				})
			} else if !slices.Contains(d.uses.apart, use) {
				continue
			}
			if !touched && !slices.Contains(d.uses.declared, use) && !slices.Contains(kept, use.file) {
				kept = append(kept, use.file)
			}
		}
		if len(kept) > 0 {
			q.gap("uses in "+q.some(kept), "the edit "+server.Name()+" answers leaves them as they are")
		}
	}

	result.ID, result.Answer = made.id, q.answer(server.Name(), checked)
	result.Changes, result.Applied, err = q.carry(server, made, wanted, result.Answer)
	return result, err
}

// rewritten is the edits that turn one text into another, as LSP writes
// them: one for each run of lines that differ.
func rewritten(before, after string) []any {
	a, b := strings.SplitAfter(before, "\n"), strings.SplitAfter(after, "\n")
	a, b = a[:len(a)-1+min(len(a[len(a)-1]), 1)], b[:len(b)-1+min(len(b[len(b)-1]), 1)]
	// The place before line n of the text before, which past its last line
	// is the end of that line when no line break ends it.
	start := func(n int) position {
		if n == len(a) && n > 0 && !strings.HasSuffix(a[n-1], "\n") {
			return position{Line: n - 1, Character: units(a[n-1])}
		}
		return position{Line: n}
	}
	edits := []any{}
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
		edits = append(edits, map[string]any{"range": span{Start: start(from), End: start(i)}, "newText": text})
	}
	return edits
}

func (c *Code) actions(ctx context.Context, _ api.Owner, p actionsParams) (actionsResult, error) {
	q := c.ask(ctx, string(p.Folder))
	defer q.done()
	file, server, at, because, err := q.spot(p.placeParams)
	switch {
	case err != nil:
		return actionsResult{}, err
	case because != nil:
		return actionsResult{Actions: []Action{}, Answer: *because}, nil
	case !server.Offers(acts.method, acts.capability):
		return actionsResult{Actions: []Action{}, Answer: lacks(server, acts)}, nil
	}
	// It is asked as it is asked to act: about a file it is shown.
	if err := server.Show(file); err != nil {
		return actionsResult{}, err
	}
	there, err := q.offered(server, file, at, p.Kinds)
	if err != nil {
		return actionsResult{}, err
	}
	if len(p.Kinds) > 0 {
		there = slices.DeleteFunc(there, func(each offer) bool {
			return !slices.ContainsFunc(p.Kinds, func(kind string) bool { return under(each.Kind, kind) })
		})
	}
	result := actionsResult{Actions: []Action{}}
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
	file, server, at, because, err := q.spot(p.placeParams)
	switch {
	case err != nil:
		return changed{}, err
	case because != nil:
		return changed{Changes: []Change{}, Answer: *because}, nil
	}
	return q.perform(doing{server: server, file: file, at: at, row: language.Operation{Kinds: []string{p.Kind}}, chosen: p.chosen, inputs: p.Inputs}, p.planParams)
}
