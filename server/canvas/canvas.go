package canvas

import (
	"context"
	"errors"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/id"
)

type RenderParams struct {
	api.Object

	Chat   id.Chat           `json:"chat"`
	Run    id.Run            `json:"run"`
	Call   string            `json:"call" jsonschema:"the tool call that drew it; the canvas is shown at that call"`
	Title  string            `json:"title"`
	Source string            `json:"source" jsonschema:"the entry module, TSX whose default export is a React component"`
	Files  map[string]string `json:"files,omitzero" jsonschema:"other modules by path, imported as ./path"`
	Height int               `json:"height,omitzero" jsonschema:"the height to start at, in pixels"`
	Canvas string            `json:"canvas,omitzero" jsonschema:"a canvas drawn before, to replace in place"`
}

type ClientRenderParams struct {
	api.Object

	Chat    id.Chat `json:"chat"`
	Run     id.Run  `json:"run"`
	Call    string  `json:"call" jsonschema:"the tool call that drew it; the canvas is shown at that call"`
	Title   string  `json:"title"`
	Code    string  `json:"code" jsonschema:"precompiled ES module JavaScript ready to load in the canvas shell"`
	Runtime int     `json:"runtime" jsonschema:"minimum canvas shell runtime version required"`
	Hash    string  `json:"hash" jsonschema:"SHA-256 hash of the normalized source inputs"`
	Height  int     `json:"height,omitzero" jsonschema:"the height to start at, in pixels"`
	Canvas  string  `json:"canvas,omitzero" jsonschema:"a canvas drawn before, to replace in place"`
}

type RenderResult struct {
	api.Object

	Canvas string   `json:"canvas" jsonschema:"the canvas's ID, to replace it later"`
	Errors []string `json:"errors,omitzero" jsonschema:"what failed to compile or render, which the model should fix"`
}

func (c *Compiler) Methods() []api.Method {
	service := api.NewService[api.Owner](
		"canvas",
		"Draw an agent's canvas in the owner's window: charts, tables and diagrams precompiled to ES modules. The engine's canvas.render compiles TSX on the server and brings the result to the latest client serving canvas.",
	)
	renderCallback := api.DefineCallback[ClientRenderParams, RenderResult](
		service,
		"canvas.render",
		"Draw a precompiled canvas at the tool call that made it, or replace one drawn before. Answer once it has drawn, with its ID and what failed to load or render, if anything.",
	)

	return []api.Method{
		api.Define(
			"canvas.compile",
			"Compile canvas TSX source and optional supporting modules into a browser-ready ES module bound to globalThis.__nyteCanvas, cached by content hash.",
			c.compile,
			api.Repeatable,
		),
		service.Method(),
		api.Define(
			"canvas.render",
			"Compile canvas TSX on the server and have a client serving canvas draw it for a tool call, answering with its ID and any compile or render errors. Returns compile errors directly without contacting a client; refused as a conflict when no client serving canvas is connected.",
			func(ctx context.Context, caller api.Engine, p RenderParams) (RenderResult, error) {
				return c.render(ctx, caller, p, renderCallback)
			},
		),
	}
}

func (c *Compiler) compile(ctx context.Context, _ api.Caller, p CompileParams) (CompileResult, error) {
	return c.Compile(ctx, p.Source, p.Files)
}

func (c *Compiler) render(ctx context.Context, _ api.Engine, p RenderParams, cb api.Callback[ClientRenderParams, api.None, RenderResult]) (RenderResult, error) {
	compiled, err := c.Compile(ctx, p.Source, p.Files)
	if err != nil {
		return RenderResult{}, err
	}

	if len(compiled.Errors) > 0 {
		formatted := make([]string, len(compiled.Errors))
		for i, ce := range compiled.Errors {
			formatted[i] = ce.format()
		}

		return RenderResult{Canvas: p.Canvas, Errors: formatted}, nil
	}

	answer, err := cb.Call(ctx, ClientRenderParams{
		Chat:    p.Chat,
		Run:     p.Run,
		Call:    p.Call,
		Title:   p.Title,
		Code:    compiled.Code,
		Runtime: compiled.Runtime,
		Hash:    compiled.Hash,
		Height:  p.Height,
		Canvas:  p.Canvas,
	}, nil)

	switch {
	case errors.Is(err, api.ErrNotServed):
		return answer, &api.Error{Code: api.CodeConflict, Message: "canvas.render: no client serving canvas is connected"}
	case errors.Is(err, api.ErrAnswererGone), errors.Is(err, api.ErrUnanswered):
		return answer, &api.Error{Code: api.CodeConflict, Message: "canvas.render: the client serving canvas went away before it answered"}
	}

	return answer, err
}
