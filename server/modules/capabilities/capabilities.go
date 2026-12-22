// Package capabilities lets the engine reach what a client offers, such as
// the owner's browser, through the client that serves it.
package capabilities

import (
	"github.com/google/jsonschema-go/jsonschema"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/internal/id"
)

// Action is what browser.act does on a page.
type Action string

// The actions browser.act does on a page.
const (
	ActionOpen     Action = "open"
	ActionNavigate Action = "navigate"
	ActionClose    Action = "close"
	ActionPages    Action = "pages"
	ActionSnapshot Action = "snapshot"
	ActionClick    Action = "click"
	ActionType     Action = "type"
	ActionPress    Action = "press"
	ActionScroll   Action = "scroll"
	ActionWait     Action = "wait"
	ActionConsole  Action = "console"
	ActionCapture  Action = "capture"
	ActionEvaluate Action = "evaluate"
	ActionDialog   Action = "dialog"
	ActionSteps    Action = "steps"
)

// JSONSchema returns the JSON Schema the API checks an Action against: one of
// the actions above.
func (Action) JSONSchema() *jsonschema.Schema {
	return &jsonschema.Schema{Type: "string", Enum: []any{ActionOpen, ActionNavigate, ActionClose, ActionPages, ActionSnapshot, ActionClick, ActionType, ActionPress, ActionScroll, ActionWait, ActionConsole, ActionCapture, ActionEvaluate, ActionDialog, ActionSteps}}
}

type actParams struct {
	api.Object

	Chat   id.Chat        `json:"chat" jsonschema:"the chat whose pages it acts on; each chat has pages of its own, and may use the Browser tabs the owner shares with its folder"`
	Run    id.Run         `json:"run"`
	Action Action         `json:"action"`
	Args   api.JSONObject `json:"args" jsonschema:"the action's arguments as the browser tools take them, such as url for open, and ref and text for type; page names a page, the one opened last when left out"`
}

type actResult struct {
	api.Object

	Text  string `json:"text" jsonschema:"what the model is told: the page's snapshot, the value evaluated, the console's lines or what the action did"`
	Page  string `json:"page,omitzero" jsonschema:"the page acted on"`
	Image string `json:"image,omitzero" jsonschema:"for capture, the absolute path of the PNG the client saved"`
}

// Methods returns the browser service and the method that forwards an
// engine's action to it.
func Methods() []api.Method {
	browser := api.NewService[api.Owner]("browser", "Drive the pages of the owner's browser for an agent, a set of pages for each chat. The engine's browser.act brings each action to the latest client serving browser.")
	act := api.DefineCallback[actParams, actResult](browser, "browser.act", "Do one action on a page of the chat's: open a URL in the page opened last or in a new one, navigate a page to a URL or back, forward or reload it, close pages, list the pages open to the chat with the Browser tabs the owner shares with its folder, snapshot the page as text with a ref for each node to act on, click, type, press a key, scroll, wait for it to load or for text, read the console, capture it as an image, evaluate an expression, answer an alert or confirm it has open, or do several clicks, typing, key presses and scrolls in a row. Answer with what the model is told. Fail with the reason the action couldn't be done, such as a ref that is gone, so the model can try again.")

	return []api.Method{
		browser.Method(),
		api.Forward[api.Engine](act, "Have a client serving browser do one action on a page of the chat's, and answer with what it says the model is told. The call is a conflict when no client serving browser is connected. When the client fails the action, the call fails with its error."),
	}
}
