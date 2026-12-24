package code

import (
	"context"
	"fmt"
	"strings"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/modules/language"
)

type (
	implementParams struct {
		symbolParams
		chosen
		planParams
		Interface     string   `json:"interface,omitzero" jsonschema:"the interface to implement, where the provider asks which: in full as the provider writes it, or short when only one has the name"`
		TypeArguments []string `json:"type_arguments,omitzero" jsonschema:"the types a generic interface is implemented for, in the order of its type parameters"`
	}
	generateParams struct {
		symbolParams
		chosen
		planParams
		What string `json:"what" jsonschema:"what to generate at the addressed place, among what the engine knows the provider's kinds for: for gopls test, a test for a function, and fill, the fields of a struct literal"`
	}
)

func (c *Code) implement(ctx context.Context, _ api.Owner, p implementParams) (changed, error) {
	q := c.ask(ctx, string(p.Folder))
	defer q.done()
	t, err := q.target(p.symbolParams)
	if because, ok := unavailableAnswer(err); ok {
		return changed{Changes: []Change{}, Answer: because}, nil
	}
	switch {
	case err != nil:
		return changed{}, err
	case len(t.server.Operations("implement")) == 0:
		return changed{Changes: []Change{}, Answer: q.unoffered(t.server, "implement")}, nil
	}
	server, row := t.server, t.server.Operation("implement")
	d := doing{server: server, file: t.file, at: span{t.at, t.at}, row: row, chosen: p.chosen, inputs: map[string]string{}, lists: map[string][]string{}}
	if p.Interface != "" {
		d.inputs["interface"] = p.Interface
	}
	if len(p.TypeArguments) > 0 {
		d.lists["type_arguments"] = p.TypeArguments
	}
	// A provider may offer it as the fix for what it finds at a type that
	// says it implements an interface and does not.
	if row.Finding != "" {
		findings, where, about, none, err := q.finds(server, t.file, t.at, row.Finding)
		switch {
		case err != nil:
			return changed{}, err
		case none != "":
			return q.none(server, none), nil
		case findings == nil:
			return q.none(server, fmt.Sprintf("%s finds nothing with the code %s at %s, and implements an interface only as the fix for that; code.check lists what it finds", server.Name(), row.Finding, q.where(t.file, span{t.at, t.at}))), nil
		}
		d.findings, d.at, d.about = findings, where, about
	}
	return q.perform(d, p.planParams)
}

func (c *Code) generate(ctx context.Context, _ api.Owner, p generateParams) (changed, error) {
	if p.What == "" {
		return changed{}, &api.Error{Code: api.CodeBadRequest, Message: "what is empty; say what to generate, such as test or fill"}
	}
	q := c.ask(ctx, string(p.Folder))
	defer q.done()
	t, err := q.target(p.symbolParams)
	if because, ok := unavailableAnswer(err); ok {
		return changed{Changes: []Change{}, Answer: because}, nil
	}
	if err != nil {
		return changed{}, err
	}
	names := t.server.Operations("generate")
	row := t.server.Operation("generate." + p.What)
	switch {
	case len(names) == 0:
		return changed{Changes: []Change{}, Answer: q.unoffered(t.server, "generate")}, nil
	case row.Kinds == nil && row.Command == "":
		for i, name := range names {
			names[i] = strings.TrimPrefix(name, "generate.")
		}
		return q.none(t.server, fmt.Sprintf("%s generates %s, and not %s", t.server.Name(), strings.Join(names, ", "), p.What)), nil
	}
	return q.perform(doing{server: t.server, file: t.file, at: span{t.at, t.at}, row: row, chosen: p.chosen, values: map[string]any{"location": map[string]any{"uri": language.URI(t.file), "range": span{t.at, t.at}}}}, p.planParams)
}
