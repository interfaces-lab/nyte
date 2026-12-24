package code

import (
	"context"
	"encoding/json/jsontext"
	"encoding/json/v2"
	"fmt"
	"path/filepath"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"unicode/utf16"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/modules/language"
)

// changing is the operations that change code through what a provider's row
// says carries them out, in the order code.status lists them.
var changing = []string{"extract", "inline", "move", "signature", "fix", "format", "imports", "implement", "generate", "deps", "upgrade", "tidy"}

// able says a provider offers one of those operations: its row names an
// action or a command for it, or for one named after it and a dot, and it
// lists actions or runs commands. It formats when it says so and its row
// has the options it takes.
func able(server *language.Server, name string) bool {
	if name == "format" {
		return server.Formatting() != nil && server.Offers(formats, "documentFormattingProvider")
	}
	for _, each := range server.Operations(name) {
		row := server.Operation(each)
		if row.Command != "" && server.Offers(commands.method, commands.capability) || row.Kinds != nil && server.Offers(acts.method, acts.capability) {
			return true
		}
	}
	return false
}

type (
	extractParams struct {
		placeParams
		chosen
		planParams
		To   string `json:"to,omitzero" jsonschema:"what to extract to, such as function, method, variable, constant or file; whatever the range offers when absent"`
		Name string `json:"name,omitzero" jsonschema:"what to call what is extracted, in place of the name the provider gives it"`
	}
	inlineParams struct {
		symbolParams
		chosen
		planParams
	}
	moveParams struct {
		symbolParams
		chosen
		planParams
		To string `json:"to,omitzero" jsonschema:"the file to move the declaration to, relative to folder; one that is not there is made"`
	}
	signatureParams struct {
		symbolParams
		planParams
		Remove  []string `json:"remove,omitzero" jsonschema:"parameters to remove, each by its name or by its number counted from 1"`
		Order   []string `json:"order,omitzero" jsonschema:"every parameter that stays, by name or number, in the new order"`
		Add     []string `json:"add,omitzero" jsonschema:"parameters to add, each as the provider writes one, after the others or where order names it"`
		Results []string `json:"results,omitzero" jsonschema:"the results in their new order, each by its number counted from 1, or a new one as the provider writes it"`
		Unused  bool     `json:"unused,omitzero" jsonschema:"the place addressed is a parameter the function never uses: have the provider remove it"`
	}
)

// unoffered is the answer for an operation a provider's row names nothing
// for, with what the provider declares it can do.
func (q *query) unoffered(server *language.Server, name string) Answer {
	var (
		kinds, commands []string
		declares        []string
	)
	_ = json.Unmarshal(server.Capability("codeActionProvider.codeActionKinds"), &kinds)
	_ = json.Unmarshal(server.Capability("executeCommandProvider.commands"), &commands)
	if len(kinds) > 0 {
		declares = append(declares, count(len(kinds), "kind")+" of code action")
		if len(kinds) <= 8 {
			declares[0] += " (" + strings.Join(kinds, ", ") + ")"
		}
	}
	if len(commands) > 0 {
		declares = append(declares, count(len(commands), "command"))
	}
	reason := fmt.Sprintf("%s has no %s: it declares no kind of code action and no command", server.Name(), name)
	if len(declares) > 0 {
		reason = fmt.Sprintf("%s has no %s: it declares %s, and none is known to do it", server.Name(), name, strings.Join(declares, " and "))
	}
	return q.unavailable(server.Name(), reason)
}

func (c *Code) extract(ctx context.Context, _ api.Owner, p extractParams) (changed, error) {
	q := c.ask(ctx, string(p.Folder))
	defer q.done()
	s, err := q.spot(p.placeParams)
	if because, ok := unavailableAnswer(err); ok {
		return changed{Changes: []Change{}, Answer: because}, nil
	}
	if err != nil {
		return changed{}, err
	}
	file, server, at := s.file, s.server, s.at
	names := server.Operations("extract")
	if len(names) == 0 {
		return changed{Changes: []Change{}, Answer: q.unoffered(server, "extract")}, nil
	}
	// Without what to extract to, every kind the row has is asked for, and
	// the row's operation for the kind of the action taken says the rest.
	var (
		rows  []language.Operation
		among []string
	)
	for _, name := range names {
		rows = append(rows, server.Operation(name))
		if name == "extract."+p.To {
			among = server.Operation(name).Kinds
		}
	}
	if p.To != "" && among == nil {
		for i, name := range names {
			names[i] = strings.TrimPrefix(name, "extract.")
		}
		return q.none(server, fmt.Sprintf("%s extracts to %s, and not to %s", server.Name(), strings.Join(names, ", "), p.To)), nil
	}
	return q.perform(doing{server: server, file: file, at: at, rows: rows, among: among, chosen: p.chosen, name: p.Name}, p.planParams)
}

func (c *Code) inline(ctx context.Context, _ api.Owner, p inlineParams) (changed, error) {
	q := c.ask(ctx, string(p.Folder))
	defer q.done()
	t, err := q.target(p.symbolParams)
	if because, ok := unavailableAnswer(err); ok {
		return changed{Changes: []Change{}, Answer: because}, nil
	}
	if err != nil {
		return changed{}, err
	}
	if len(t.server.Operations("inline")) == 0 {
		return changed{Changes: []Change{}, Answer: q.unoffered(t.server, "inline")}, nil
	}
	return q.perform(doing{server: t.server, file: t.file, at: span{t.at, t.at}, row: t.server.Operation("inline"), chosen: p.chosen}, p.planParams)
}

func (c *Code) move(ctx context.Context, _ api.Owner, p moveParams) (changed, error) {
	q := c.ask(ctx, string(p.Folder))
	defer q.done()
	t, err := q.target(p.symbolParams)
	if because, ok := unavailableAnswer(err); ok {
		return changed{Changes: []Change{}, Answer: because}, nil
	}
	switch {
	case err != nil:
		return changed{}, err
	case len(t.server.Operations("move")) == 0:
		return changed{Changes: []Change{}, Answer: q.unoffered(t.server, "move")}, nil
	case !t.server.Offers(refers.method, refers.capability):
		return changed{Changes: []Change{}, Answer: q.lacks(t.server, refers)}, nil
	}
	// Asked to move a declaration to the file it is in, gopls takes away
	// imports that file needs.
	if p.To != "" && filepath.Join(q.folder, p.To) == t.file {
		return q.unchanged(t.server, p.planParams)
	}
	// A move changes the uses that then reach the symbol another way, so
	// the provider is brought to load every file that could use it.
	found, err := q.uses(t)
	if refused(err) {
		return q.none(t.server, refusalText(err)), nil
	}
	if err != nil {
		return changed{}, err
	}
	inputs := map[string]string{}
	if p.To != "" {
		inputs["to"] = p.To
	}
	return q.perform(doing{server: t.server, file: t.file, at: span{t.at, t.at}, row: t.server.Operation("move"), chosen: p.chosen, inputs: inputs, uses: &found, spread: toSome}, p.planParams)
}

func (c *Code) signature(ctx context.Context, _ api.Owner, p signatureParams) (changed, error) {
	asked := len(p.Remove) + len(p.Order) + len(p.Add) + len(p.Results)
	if p.Unused == (asked > 0) {
		return changed{}, &api.Error{Code: api.CodeBadRequest, Message: "give remove, order, add or results for the function addressed, or unused for the parameter addressed, and not both"}
	}
	q := c.ask(ctx, string(p.Folder))
	defer q.done()
	t, err := q.target(p.symbolParams)
	if because, ok := unavailableAnswer(err); ok {
		return changed{Changes: []Change{}, Answer: because}, nil
	}
	name := "signature"
	if p.Unused {
		name = "signature.unused"
	}
	switch {
	case err != nil:
		return changed{}, err
	case len(t.server.Operations(name)) == 0:
		return changed{Changes: []Change{}, Answer: q.unoffered(t.server, "signature")}, nil
	case !t.server.Offers(refers.method, refers.capability):
		return changed{Changes: []Change{}, Answer: q.lacks(t.server, refers)}, nil
	}
	server, row := t.server, t.server.Operation(name)
	d := doing{server: server, file: t.file, at: span{t.at, t.at}, row: row, spread: toEvery}

	// Every call changes with the parameters, so the provider is brought to
	// load every file that could call the function. Addressed by a
	// parameter, the function is what its file's outline has around it.
	function := t
	if p.Unused {
		var symbols []symbol
		err := q.askShowingOnRefusal(server, t.file, func() (err error) {
			symbols, err = q.outline(server, t.file)
			return err
		})
		if err != nil {
			return changed{}, err
		}
		function = nil
		for _, s := range symbols {
			if s.holds(t.at) && len(s.path) > 0 {
				function = &target{place: s.place, server: server, name: s.path[len(s.path)-1], declared: true}
			}
		}
	}
	if function == nil {
		q.gap("calls of the function", fmt.Sprintf("the outline %s gives %s has no symbol around the place", server.Name(), q.rel(t.file)))
	} else {
		found, err := q.uses(function)
		if refused(err) {
			return q.none(server, refusalText(err)), nil
		}
		if err != nil {
			return changed{}, err
		}
		d.uses = &found
	}
	if p.Unused {
		return q.perform(d, p.planParams)
	}

	// The provider takes the parameters by where they are now. It says
	// which they are where a call is written, to whoever would write one.
	var labels []string
	var triggers []string
	_ = json.Unmarshal(server.Capability("signatureHelpProvider.triggerCharacters"), &triggers)
reading:
	for _, use := range d.uses.places {
		lines, err := q.lines(server, use.file)
		if err != nil {
			return changed{}, err
		}
		if slices.Contains(d.uses.declared, use) || use.at.Line >= len(lines) {
			continue
		}
		line := lines[use.at.Line]
		from := byteOffset(line, use.at.Character)
		rest, named := strings.CutPrefix(line[from:], t.name)
		begins := slices.IndexFunc(triggers, func(trigger string) bool { return trigger != "" && strings.HasPrefix(rest, trigger) })
		if !named || begins < 0 {
			continue
		}
		answer, err := server.Request(q.ctx, signed, map[string]any{
			"textDocument": map[string]string{"uri": language.URI(use.file)},
			"position":     position{Line: use.at.Line, Character: use.at.Character + units(t.name+triggers[begins])},
			"context":      map[string]any{"triggerKind": 2, "triggerCharacter": triggers[begins], "isRetrigger": false},
		})
		if refused(err) {
			continue
		}
		if err != nil {
			return changed{}, err
		}
		var help struct {
			Signatures []struct {
				Label      string `json:"label"`
				Parameters []struct {
					Label jsontext.Value `json:"label"`
				} `json:"parameters"`
				Active *int `json:"activeParameter"`
			} `json:"signatures"`
			Signature int `json:"activeSignature"`
			Active    int `json:"activeParameter"`
		}
		if json.Unmarshal(answer, &help) != nil || help.Signature >= len(help.Signatures) {
			continue
		}
		// The call being written there is one of the function when the
		// provider's words for it have the function's name, and the first
		// parameter is the one being written.
		signature := help.Signatures[help.Signature]
		if signature.Active != nil {
			help.Active = *signature.Active
		}
		if help.Active != 0 || len(occurrences([]string{signature.Label}, t.name)) == 0 {
			continue
		}
		labels = []string{}
		for _, parameter := range signature.Parameters {
			// A parameter's label is its text, or where that is in the
			// signature's, in UTF-16 units.
			var (
				text string
				span [2]int
			)
			if json.Unmarshal(parameter.Label, &span) == nil {
				coded := utf16.Encode([]rune(signature.Label))
				text = string(utf16.Decode(coded[min(span[0], len(coded)):min(span[1], len(coded))]))
			} else {
				_ = json.Unmarshal(parameter.Label, &text)
			}
			labels = append(labels, text)
		}
		break reading
	}

	// A parameter is named by its number, or by the name the row's pattern
	// finds in its label. Without the labels, what is removed and what stays
	// must be all there is: the numbers from 1 with none left out.
	names := make([]string, len(labels))
	if row.Parameter != "" {
		pattern, err := regexp.Compile(row.Parameter)
		if err != nil {
			return changed{}, err
		}
		for i, label := range labels {
			names[i] = pattern.FindString(label)
		}
	}
	has := t.name + " has no parameter"
	for i, label := range labels {
		has = fmt.Sprintf("%s, %d %s", has, i+1, label)
		if i == 0 {
			has = fmt.Sprintf("%s has the parameters 1 %s", t.name, label)
		}
	}
	unread := q.none(server, fmt.Sprintf("%s says which parameters a function has where a call of it is written, and says none for %s: give every parameter that stays in order, by number, and remove the others by number", server.Name(), t.name))
	var (
		removed, kept []int
		parameters    = []any{}
		placed        = map[string]bool{}
	)
	for _, written := range slices.Concat(p.Remove, p.Order) {
		into := &kept
		if len(removed) < len(p.Remove) {
			into = &removed
		} else if slices.Contains(p.Add, written) {
			parameters, placed[written] = append(parameters, written), true
			continue
		}
		at, err := strconv.Atoi(written)
		switch at--; {
		case err != nil && labels == nil:
			return unread, nil
		case err != nil:
			if at = slices.Index(names, written); at < 0 || slices.Contains(names[at+1:], written) {
				return changed{}, &api.Error{Code: api.CodeBadRequest, Message: fmt.Sprintf("%s is not the name of one parameter: %s; a parameter may be named by its number", written, has)}
			}
		case at < 0 || labels != nil && at >= len(labels):
			return changed{}, &api.Error{Code: api.CodeBadRequest, Message: fmt.Sprintf("there is no parameter %s: %s", written, has)}
		}
		if slices.Contains(removed, at) || slices.Contains(kept, at) {
			return changed{}, &api.Error{Code: api.CodeBadRequest, Message: fmt.Sprintf("parameter %d is given twice, in remove or in order", at+1)}
		}
		if *into = append(*into, at); into == &kept {
			parameters = append(parameters, at)
		}
	}
	every := len(labels)
	if labels == nil {
		every = len(removed) + len(kept)
	}
	for at := range every {
		switch {
		case slices.Contains(removed, at) || slices.Contains(kept, at):
		case labels == nil:
			return unread, nil
		case p.Order == nil:
			parameters = append(parameters, at)
		default:
			return changed{}, &api.Error{Code: api.CodeBadRequest, Message: fmt.Sprintf("order leaves out parameter %d: %s; give every parameter that stays, or remove it", at+1, has)}
		}
	}
	if labels == nil && p.Order == nil {
		return unread, nil
	}
	for _, written := range p.Add {
		if !placed[written] {
			parameters = append(parameters, written)
		}
	}
	// Every parameter where it is, with nothing else asked for, is how the
	// function already is.
	d.already = len(p.Remove)+len(p.Add)+len(p.Results) == 0 && slices.IsSorted(kept)
	d.values = map[string]any{"location": map[string]any{"uri": language.URI(t.file), "range": d.at}, "parameters": parameters}
	if p.Results != nil {
		results := make([]any, len(p.Results))
		for i, written := range p.Results {
			results[i] = written
			if n, err := strconv.Atoi(written); err == nil {
				results[i] = n - 1
			}
		}
		d.values["results"] = results
	}
	return q.perform(d, p.planParams)
}
