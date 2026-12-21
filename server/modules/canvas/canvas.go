// Package canvas keeps the canvases agents draw: small React programs, such
// as charts, tables and diagrams, that a chat shows at the tool call that
// drew them. The server compiles an agent's TSX to an ES module, has a client
// draw it out of sight to report what fails, keeps it with the chat, and
// serves it to every client that shows the chat.
package canvas

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"errors"
	"fmt"
	"slices"

	"github.com/google/jsonschema-go/jsonschema"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/internal/id"
	"github.com/interfaces-lab/nyte/server/store"
)

// RenderParams are the params of canvas.render, which an engine calls for an
// agent.
type RenderParams struct {
	api.Object

	Chat   id.Chat           `json:"chat"`
	Run    id.Run            `json:"run"`
	Call   string            `json:"call" jsonschema:"the tool call that drew it; this version is shown at that call"`
	Title  string            `json:"title"`
	Source string            `json:"source" jsonschema:"the entry module, TSX whose default export is a React component"`
	Files  map[string]string `json:"files,omitzero" jsonschema:"other modules by path, imported as ./path"`
	Height int               `json:"height,omitzero" jsonschema:"the height to start at, in pixels"`
	Canvas string            `json:"canvas,omitzero" jsonschema:"a canvas drawn before in this chat, to add a version to at this call"`
}

// ClientRenderParams are what the server sends a client serving canvas, to
// draw a canvas out of sight before keeping it.
type ClientRenderParams struct {
	api.Object

	Chat    id.Chat        `json:"chat"`
	Run     id.Run         `json:"run"`
	Call    string         `json:"call" jsonschema:"the tool call that drew it"`
	Title   string         `json:"title"`
	Code    string         `json:"code" jsonschema:"precompiled ES module JavaScript ready to load in the canvas shell"`
	Runtime int            `json:"runtime" jsonschema:"minimum canvas shell runtime version required"`
	Height  int            `json:"height,omitzero" jsonschema:"the height to start at, in pixels"`
	Canvas  string         `json:"canvas" jsonschema:"the canvas's ID"`
	State   api.JSONObject `json:"state,omitzero" jsonschema:"the state a new version starts from, the one the owner left in the version before it"`
}

// ClientRenderResult is what the client found drawing a canvas.
type ClientRenderResult struct {
	api.Object

	Errors []string `json:"errors,omitzero" jsonschema:"what failed to load or render"`
	Height int      `json:"height,omitzero" jsonschema:"the height it drew at, in pixels, at the width of the chat"`
}

// RenderResult answers canvas.render.
type RenderResult struct {
	api.Object

	Canvas  string   `json:"canvas,omitzero" jsonschema:"the canvas's ID, to add a version to it later; absent when a new canvas failed to compile"`
	Version int      `json:"version,omitzero" jsonschema:"the version it kept, counting from 1; absent when nothing was kept"`
	Errors  []string `json:"errors,omitzero" jsonschema:"what failed to compile or render, which the model should fix"`
}

// PreviewParams are the params of canvas.preview.
type PreviewParams struct {
	api.Object

	Chat   id.Chat           `json:"chat"`
	Run    id.Run            `json:"run"`
	Source string            `json:"source" jsonschema:"the entry module, TSX whose default export is a React component"`
	Files  map[string]string `json:"files,omitzero" jsonschema:"other modules by path, imported as ./path"`
	Theme  Theme             `json:"theme,omitzero" jsonschema:"the theme the owner's window shows when left out"`
}

// Theme is the theme a canvas is drawn in: light or dark. Empty, as a model
// may send it, is the theme the owner's window shows.
type Theme string

// JSONSchema returns the JSON Schema the API checks a Theme against.
func (Theme) JSONSchema() *jsonschema.Schema {
	return &jsonschema.Schema{Type: "string", Enum: []any{"", "light", "dark"}}
}

// ClientPreviewParams are what the server sends a client serving canvas, to
// preview a canvas.
type ClientPreviewParams struct {
	api.Object

	Chat    id.Chat `json:"chat"`
	Run     id.Run  `json:"run"`
	Code    string  `json:"code" jsonschema:"precompiled ES module JavaScript ready to load in the canvas shell"`
	Runtime int     `json:"runtime" jsonschema:"minimum canvas shell runtime version required"`
	Theme   Theme   `json:"theme,omitzero" jsonschema:"the theme the window shows when left out"`
}

// PreviewHeights are a canvas's heights at the width of the chat and of a
// phone.
type PreviewHeights struct {
	Chat  int `json:"chat" jsonschema:"its height at the width of the chat, 808 pixels"`
	Phone int `json:"phone" jsonschema:"its height at the width of a phone, 358 pixels"`
}

// PreviewError is something that failed as a canvas loaded or rendered.
type PreviewError struct {
	Phase   string `json:"phase" jsonschema:"load or render"`
	Message string `json:"message"`
}

// PreviewLog is a line a canvas wrote to its console.
type PreviewLog struct {
	Level string `json:"level" jsonschema:"log, info, warn, error or debug"`
	Text  string `json:"text"`
}

// LayoutFinding is a layout problem the canvas shell found, such as text that
// overflows its box.
type LayoutFinding struct {
	Rule      string  `json:"rule" jsonschema:"the layout rule it breaks, such as overflow, overlap or gap"`
	Component string  `json:"component" jsonschema:"the component that drew it"`
	At        string  `json:"at,omitzero" jsonschema:"where in the source the component is used"`
	Measured  float64 `json:"measured" jsonschema:"what was measured, in pixels"`
	Floor     float64 `json:"floor" jsonschema:"the least the rule allows, in pixels"`
	Message   string  `json:"message" jsonschema:"what is wrong, in words"`
	Fix       string  `json:"fix" jsonschema:"how to fix the rule"`
	Widths    []int   `json:"widths" jsonschema:"the widths it shows at, in pixels"`
}

// Preview is what a client reports from previewing a canvas.
type Preview struct {
	Image    string          `json:"image" jsonschema:"the canvas drawn at the width of the chat, a PNG in base64"`
	Heights  PreviewHeights  `json:"heights"`
	Errors   []PreviewError  `json:"errors,omitzero" jsonschema:"what failed to load or render"`
	Console  []PreviewLog    `json:"console,omitzero" jsonschema:"what the canvas wrote to its console, the first 40 lines"`
	Findings []LayoutFinding `json:"findings,omitzero" jsonschema:"layout problems the canvas shell found"`
}

// ClientPreviewResult is a client's answer to a preview.
type ClientPreviewResult struct {
	api.Object

	Preview
}

// PreviewResult answers canvas.preview.
type PreviewResult struct {
	api.Object

	Errors      []string `json:"errors,omitzero" jsonschema:"what failed to compile, which the model should fix; nothing was drawn"`
	Unavailable string   `json:"unavailable,omitzero" jsonschema:"why no window could draw it"`
	Preview     *Preview `json:"preview,omitzero" jsonschema:"what a window drew"`
}

// View is a version of a canvas as canvas.watch lists it.
type View struct {
	Canvas  string `json:"canvas"`
	Version int    `json:"version" jsonschema:"this version's number, counting from 1"`
	Latest  int    `json:"latest" jsonschema:"the canvas's latest version"`
	Call    string `json:"call" jsonschema:"the tool call that drew this version, where it is shown"`
	Title   string `json:"title"`
	Runtime int    `json:"runtime" jsonschema:"minimum canvas shell runtime version required"`
	Height  int    `json:"height,omitzero" jsonschema:"the height it drew at, or the one asked for, in pixels"`
	Error   string `json:"error,omitzero" jsonschema:"what failed as it compiled or drew, as canvas.report recorded it; a ui island kept with an error has no code, and a client shows its source instead"`
}

type chatParams struct {
	api.Object

	Chat id.Chat `json:"chat"`
}

// Canvases is every version of every canvas of a chat, as canvas.watch sends
// them.
type Canvases struct {
	api.Object

	Canvases []View       `json:"canvases" jsonschema:"each version of each canvas, by canvas and then version"`
	Drafts   []DraftView  `json:"drafts,omitzero" jsonschema:"the canvases streaming in at canvas_render calls that haven't finished, oldest call first"`
	Islands  []IslandView `json:"islands,omitzero" jsonschema:"the ui islands of the replies streaming now, by item, oldest first, and by index within each"`
}

type readParams struct {
	api.Object

	Chat    id.Chat `json:"chat"`
	Canvas  string  `json:"canvas"`
	Version int     `json:"version,omitzero" jsonschema:"the version to read, counting from 1; the latest when left out"`
}

// Drawn is a version of a canvas with its compiled code, as canvas.read
// answers.
type Drawn struct {
	api.Object

	View
	Code  string         `json:"code" jsonschema:"precompiled ES module JavaScript ready to load in the canvas shell"`
	State api.JSONObject `json:"state,omitzero" jsonschema:"what the owner left set in this version, by the key the canvas keeps it under; the canvas starts from it"`
}

// StateParams are the params of canvas.state.
type StateParams struct {
	api.Object

	Chat    id.Chat        `json:"chat"`
	Canvas  string         `json:"canvas"`
	Version int            `json:"version" jsonschema:"the version the owner set it in, counting from 1"`
	State   api.JSONObject `json:"state" jsonschema:"every value the canvas keeps, by key, in place of what was saved before"`
}

// ReportParams are the params of canvas.report.
type ReportParams struct {
	api.Object

	Chat    id.Chat `json:"chat"`
	Canvas  string  `json:"canvas"`
	Version int     `json:"version" jsonschema:"the version that drew, counting from 1"`
	Height  int     `json:"height,omitzero" jsonschema:"the height it drew at, in pixels, at the width of the chat"`
	Error   string  `json:"error,omitzero" jsonschema:"what failed to load or render"`
}

// Service keeps the canvases agents draw, with every version of each: an
// agent that draws a canvas again by its ID adds a version at the call that
// drew it.
type Service struct {
	records *store.Store
	draw    api.Callback[ClientRenderParams, api.None, ClientRenderResult]
	preview api.Callback[ClientPreviewParams, api.None, ClientPreviewResult]
	methods []api.Method
	drafts  drafts
}

// New returns the service. It keeps the canvases in records.
func New(records *store.Store) *Service {
	service := api.NewService[api.Owner](
		"canvas",
		"Draw an agent's canvases in the owner's window. A canvas is a chart, table or diagram precompiled to an ES module. When the engine calls canvas.render, the server compiles the TSX and has the latest client serving canvas draw it once, out of sight, to report what fails and its height.",
	)
	s := &Service{
		records: records,
		drafts:  drafts{records: records},
		draw: api.DefineCallback[ClientRenderParams, ClientRenderResult](
			service,
			"canvas.render",
			"Draw a precompiled canvas at the width of the chat, out of sight, and answer once it has drawn with its height and what failed to load or render, if anything.",
		),
		preview: api.DefineCallback[ClientPreviewParams, ClientPreviewResult](
			service,
			"canvas.preview",
			"Draw a precompiled canvas out of sight at the width of the chat and of a phone, and answer with a PNG of it at the chat's width, its height at both, what failed to load or render, its console and the layout findings of the canvas shell. Fail with the reason when this client can't capture a canvas.",
		),
	}
	s.methods = []api.Method{
		service.Method(),
		api.Define(
			"canvas.render",
			"Compile canvas TSX on the server and keep it in the chat at the tool call that drew it, as version 1 of a new canvas or as the next version of the canvas that canvas names; a new version is shown at its own call, where the chat is now, and the versions before it stay at theirs. Answer with its ID, the version kept and any compile or render errors. Code that fails to compile is answered without keeping anything, and so is a canvas the chat doesn't have. A client serving canvas draws it first, to report what fails to render and its height. When no client is connected, the canvas is kept unchecked.",
			s.render,
		),
		api.Define(
			"canvas.preview",
			"Compile canvas TSX on the server and have the latest client serving canvas draw it out of sight, without keeping it or showing it to the owner. Answer with a PNG of it, its heights, its errors, its console and its layout findings. Compile errors are answered in errors. When no client can draw it, unavailable says why.",
			s.previewCanvas,
		),
		api.Stream(
			"canvas.watch",
			"Follow a chat's canvases. Each version of each canvas comes with the canvas's ID, its version number, the canvas's latest version, the tool call that drew it, where it is shown, and its title, runtime and height. A version's code doesn't change once kept; read it with canvas.read. drafts lists the canvases still streaming in at canvas_render calls that haven't finished, each compiled from the call's input so far with its code: load one in the shell as a draft. A call's draft is replaced as more input compiles, and leaves the list once canvas.render for the call finishes, after its version is listed, or its run ends; it is never kept. islands lists the ui islands of the replies streaming now, by the live text item and the island's place in it, each compiled from its source so far, or whole once its fence closes. When the reply's message is saved, each of its islands is kept as version 1 of a canvas whose call is the message's entry, #, and the island's place among the ui islands of the message's text, from 0, and the item's islands leave the list. The first event lists them all, and another comes whenever a version is added or a draft changes. Each event replaces what you hold. Cancel the request to stop.",
			s.watch,
			api.Repeatable,
		),
		api.Define(
			"canvas.read",
			"Read a version of a chat's canvas, the latest when version is left out, with its compiled code and the state the owner left in it, to draw it. A canvas or version the chat doesn't have is not found.",
			s.read,
			api.Repeatable,
		),
		api.Define(
			"canvas.state",
			"Save what the owner set in a version of a chat's canvas, such as a slider's value or a selection: every value the canvas keeps, by key, in place of what was saved before. canvas.read answers with it, and the next version the agent adds starts from it. Saving it doesn't change the chat or its canvas.watch. A canvas or version the chat doesn't have is not found.",
			s.saveState,
			api.Repeatable,
		),
		api.Define(
			"canvas.report",
			"Record how a version of a chat's canvas drew in the owner's window: the height it drew at, at the width of the chat, which canvas.watch lists so a client can hold its place before it loads, and what failed to load or render, which canvas.watch lists as its error. A ui island in a reply has no out-of-sight draw to check it, so the window that shows it reports it. A canvas or version the chat doesn't have is not found.",
			s.report,
			api.Repeatable,
		),
	}
	return s
}

// Methods returns the API methods the service serves.
func (s *Service) Methods() []api.Method { return s.methods }

func (s *Service) render(ctx context.Context, _ api.Engine, p RenderParams) (RenderResult, error) {
	defer s.drafts.drop(p.Call)
	chatFound, canvasFound := false, p.Canvas == ""
	var before store.Canvas
	if err := s.records.Read(ctx, func(from *store.Snapshot) (err error) {
		if _, chatFound, err = store.GetChat(ctx, from, p.Chat); err != nil || !chatFound || canvasFound {
			return err
		}
		before, canvasFound, err = store.GetCanvas(ctx, from, p.Chat, p.Canvas, 0)
		return err
	}); err != nil {
		return RenderResult{}, err
	}
	if !chatFound {
		return RenderResult{}, &api.Error{Code: api.CodeNotFound, Message: fmt.Sprintf("canvas.render: there is no chat %s", p.Chat)}
	}
	// A canvas to add to that isn't there is the model's to fix, before
	// anything is compiled or drawn.
	missing := RenderResult{Errors: []string{fmt.Sprintf("there is no canvas %s in this chat; leave canvas out to draw a new one", p.Canvas)}}
	if !canvasFound {
		return missing, nil
	}

	code, runtime, errs := compile(p.Source, p.Files)
	if len(errs) > 0 {
		return RenderResult{Canvas: p.Canvas, Errors: errs}, nil
	}

	canvas := p.Canvas
	if canvas == "" {
		canvas = newID()
	}
	drawn, err := s.draw.Call(ctx, ClientRenderParams{
		Chat:    p.Chat,
		Run:     p.Run,
		Call:    p.Call,
		Title:   p.Title,
		Code:    code,
		Runtime: runtime,
		Height:  p.Height,
		Canvas:  canvas,
		State:   api.JSONObject(before.State),
	}, nil)
	switch {
	case errors.Is(err, api.ErrNotServed), errors.Is(err, api.ErrAnswererGone), errors.Is(err, api.ErrUnanswered):
		drawn = ClientRenderResult{}
	case err != nil:
		return RenderResult{}, err
	}

	height := p.Height
	if drawn.Height > 0 {
		height = drawn.Height
	}
	kept := store.Canvas{Chat: p.Chat, ID: canvas, Call: p.Call, Title: p.Title, Code: code, Runtime: runtime, Height: height}
	var version int
	if err := s.records.Write(ctx, func(tx *store.Tx) (err error) {
		version, err = store.PutCanvas(ctx, tx, kept, p.Canvas != "")
		return err
	}); err != nil {
		return RenderResult{}, err
	}
	if version == 0 {
		return missing, nil
	}
	return RenderResult{Canvas: canvas, Version: version, Errors: drawn.Errors}, nil
}

func (s *Service) previewCanvas(ctx context.Context, _ api.Engine, p PreviewParams) (PreviewResult, error) {
	code, runtime, errs := compile(p.Source, p.Files)
	if len(errs) > 0 {
		return PreviewResult{Errors: errs}, nil
	}
	drawn, err := s.preview.Call(ctx, ClientPreviewParams{Chat: p.Chat, Run: p.Run, Code: code, Runtime: runtime, Theme: p.Theme}, nil)
	switch {
	case ctx.Err() != nil:
		return PreviewResult{}, ctx.Err()
	case errors.Is(err, api.ErrNotServed):
		return PreviewResult{Unavailable: "no Nyte window is open to draw it"}, nil
	case errors.Is(err, api.ErrAnswererGone), errors.Is(err, api.ErrUnanswered):
		return PreviewResult{Unavailable: "the window drawing it closed before it answered"}, nil
	case err != nil:
		return PreviewResult{Unavailable: err.Error()}, nil
	}
	return PreviewResult{Preview: &drawn.Preview}, nil
}

func (s *Service) watch(ctx context.Context, _ api.Owner, p chatParams, emit func(Canvases) error) (api.None, error) {
	changed, forget := s.records.WatchChat(p.Chat)
	defer forget()

	var sent []View
	var sentDrafts []*DraftView
	var sentIslands []*IslandView
	for first := true; ; first = false {
		var event Canvases
		if err := s.records.Read(ctx, func(from *store.Snapshot) error {
			kept, err := store.ChatCanvases(ctx, from, p.Chat)
			event.Canvases = make([]View, len(kept))
			for i, c := range kept {
				event.Canvases[i] = view(c)
			}
			return err
		}); err != nil {
			return api.None{}, err
		}
		drafted, islands, redrafted := s.drafts.read(p.Chat)
		if first || !slices.Equal(event.Canvases, sent) || !slices.Equal(drafted, sentDrafts) || !slices.Equal(islands, sentIslands) {
			for _, draft := range drafted {
				event.Drafts = append(event.Drafts, *draft)
			}
			for _, island := range islands {
				event.Islands = append(event.Islands, *island)
			}
			if err := emit(event); err != nil {
				return api.None{}, err
			}
			sent, sentDrafts, sentIslands = event.Canvases, drafted, islands
		}
		select {
		case <-changed:
		case <-redrafted:
		case <-ctx.Done():
			return api.None{}, ctx.Err()
		}
	}
}

func (s *Service) read(ctx context.Context, _ api.Owner, p readParams) (Drawn, error) {
	var drawn Drawn
	var found bool
	err := s.records.Read(ctx, func(from *store.Snapshot) error {
		kept, ok, err := store.GetCanvas(ctx, from, p.Chat, p.Canvas, p.Version)
		drawn, found = Drawn{View: view(kept), Code: kept.Code, State: api.JSONObject(kept.State)}, ok
		return err
	})
	if err == nil && !found {
		missing := fmt.Sprintf("canvas.read: chat %s has no canvas %s", p.Chat, p.Canvas)
		if p.Version != 0 {
			missing = fmt.Sprintf("canvas.read: chat %s has no version %d of canvas %s", p.Chat, p.Version, p.Canvas)
		}
		err = &api.Error{Code: api.CodeNotFound, Message: missing}
	}
	return drawn, err
}

func (s *Service) saveState(ctx context.Context, _ api.Owner, p StateParams) (api.None, error) {
	var saved bool
	if err := s.records.Write(ctx, func(tx *store.Tx) (err error) {
		saved, err = store.SetCanvasState(ctx, tx, p.Chat, p.Canvas, p.Version, []byte(p.State))
		return err
	}); err != nil {
		return api.None{}, err
	}
	if !saved {
		return api.None{}, &api.Error{Code: api.CodeNotFound, Message: fmt.Sprintf("canvas.state: chat %s has no version %d of canvas %s", p.Chat, p.Version, p.Canvas)}
	}
	return api.None{}, nil
}

func (s *Service) report(ctx context.Context, _ api.Owner, p ReportParams) (api.None, error) {
	found := true
	if err := s.records.Write(ctx, func(tx *store.Tx) (err error) {
		if p.Height > 0 {
			if found, err = store.SetCanvasHeight(ctx, tx, p.Chat, p.Canvas, p.Version, p.Height); err != nil || !found {
				return err
			}
		}
		if p.Error != "" {
			found, err = store.SetCanvasError(ctx, tx, p.Chat, p.Canvas, p.Version, p.Error)
		}
		return err
	}); err != nil {
		return api.None{}, err
	}
	if !found {
		return api.None{}, &api.Error{Code: api.CodeNotFound, Message: fmt.Sprintf("canvas.report: chat %s has no version %d of canvas %s", p.Chat, p.Version, p.Canvas)}
	}
	if p.Error != "" {
		s.records.Wake(p.Chat)
	}
	return api.None{}, nil
}

func view(c store.Canvas) View {
	return View{Canvas: c.ID, Version: c.Version, Latest: c.Latest, Call: c.Call, Title: c.Title, Runtime: c.Runtime, Height: c.Height, Error: c.Error}
}

// newID names a canvas in a few characters the model can repeat to add a
// version to it.
func newID() string {
	var b [5]byte
	_, _ = rand.Read(b[:])
	return "cv_" + hex.EncodeToString(b[:])
}
