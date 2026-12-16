package models

import (
	"context"
	"errors"
	"fmt"
	"slices"

	"github.com/google/jsonschema-go/jsonschema"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/store"
)

// StepType identifies the kind of step emitted during a sign-in flow.
type StepType string

const (
	StepOpen    StepType = "open"
	StepPaste   StepType = "paste"
	StepChoose  StepType = "choose"
	StepWaiting StepType = "waiting"
	StepDone    StepType = "done"
	StepFailed  StepType = "failed"
)

func (StepType) JSONSchema() *jsonschema.Schema {
	return &jsonschema.Schema{Type: "string", Enum: []any{StepOpen, StepPaste, StepChoose, StepWaiting, StepDone, StepFailed}}
}

// Step is one event emitted on an accounts.login stream.
type Step struct {
	api.Object
	Type        StepType       `json:"type"`
	Message     string         `json:"message,omitzero"`
	URL         string         `json:"url,omitzero"`
	Code        string         `json:"code,omitzero"`
	Placeholder string         `json:"placeholder,omitzero"`
	Secret      bool           `json:"secret,omitzero"`
	Options     []store.Option `json:"options,omitzero"`
}

type publishParams struct {
	api.Object
	Providers []Provider `json:"providers"`
	Problems  []Problem  `json:"problems,omitzero"`
	Pending   []Kind     `json:"pending,omitzero"`
}

type engine struct {
	service *api.Service
	refresh api.Callback[api.None, api.None, api.None]
	choose  api.Callback[accountParams, api.None, api.None]
	rename  api.Callback[renameParams, api.None, api.None]
	remove  api.Callback[accountParams, api.None, api.None]
	login   api.Callback[loginParams, Step, api.None]
	answer  api.Callback[answerParams, api.None, api.None]
}

func newEngine() engine {
	service := api.NewService[api.Engine]("models", "What the engine does when the owner asks about models and accounts. The owner's call of the same name brings each one to the latest engine connection that serves models; with none, models.watch says connected is false and those calls fail. Publish what a call changed with engine.publish before answering it.")
	e := engine{
		service: service,
		refresh: api.DefineCallback[api.None, api.None](service, "models.refresh", "Download the model catalog again."),
		choose:  api.DefineCallback[accountParams, api.None](service, "accounts.select", "Make one of a provider's accounts the one new runs use."),
		rename:  api.DefineCallback[renameParams, api.None](service, "accounts.rename", "Give one of a provider's accounts another label."),
		remove:  api.DefineCallback[accountParams, api.None](service, "accounts.remove", "Sign out of one of a provider's accounts, deleting what it signed in with."),
		login:   api.StreamCallback[loginParams, Step, api.None](service, "accounts.login", "Sign in to a provider with one of the methods its sign_in lists, under the ID the owner made. Send each step as an event: open, a URL to open, with a code to enter there when there is one; paste, something the owner sends back with accounts.answer, secret when it says so; choose, options to pick one of; waiting, nothing to do yet. Answer once signed in, or fail with why not. browser is host when the owner's browser is on the server's machine, and elsewhere otherwise. The server cancels the call when the owner cancels the sign-in, or when nobody has followed it for ten minutes."),
		answer:  api.DefineCallback[answerParams, api.None](service, "accounts.answer", "Take the owner's answer to the latest paste or choose step of the sign-in with this ID: the text, or the ID of the option chosen. Refuse it when that sign-in isn't waiting for an answer."),
	}
	// No owner method calls these three. They stay defined because the
	// engine serves them.
	api.DefineCallback[offeredParams, offeredResult](service, "models.offered", "Answer with every model a provider lists once it is signed in, as engine.publish would list them, whether it is signed in or not. Refuse a provider there isn't.")
	api.DefineCallback[probeParams, probeResult](service, "models.probe", "Scan a provider's own list of models: by its ID, at the address its models are called at and with the key given or, without one, the one it is signed in with; or, for a provider that isn't in the catalog, at the address given, in the wire format given, with the key when one is given, which may name an environment variable as $NAME. Answer with the IDs it lists. Fail saying why when it refuses the key or can't be read.")
	api.DefineCallback[addProviderParams, addProviderResult](service, "models.add_provider", "Add a provider that isn't in the catalog to the owner's models.json, under an ID made from its name, and publish it before answering. Answer with that ID and the file's path. Refuse a name whose ID another provider or agent has.")
	return e
}

// EngineError is the error the owner gets for a call the engine failed:
// a conflict that says no engine is connected, that it went away, or what
// it refused the call with.
func EngineError(err error) error {
	switch refused, ok := errors.AsType[*api.Error](err); {
	case err == nil:
		return nil
	case errors.Is(err, api.ErrNotServed):
		return &api.Error{Code: api.CodeConflict, Message: "no engine is connected to do this; it is started with the server"}
	case errors.Is(err, api.ErrAnswererGone):
		return &api.Error{Code: api.CodeConflict, Message: "The engine went away before it answered."}
	case ok:
		return &api.Error{Code: api.CodeConflict, Message: refused.Message}
	default:
		return err
	}
}

func (m *Models) publish(ctx context.Context, _ api.Engine, p publishParams) (api.None, error) {
	seen := make(map[string]bool, len(p.Providers))
	for _, provider := range p.Providers {
		if seen[provider.ID] {
			return api.None{}, &api.Error{Code: api.CodeBadRequest, Message: fmt.Sprintf("the provider %s is named twice; a provider has one ID and one kind", provider.ID)}
		}
		seen[provider.ID] = true
	}

	m.mu.Lock()
	providers := slices.Clone(p.Providers)
	for _, kept := range m.remembered {
		if slices.Contains(p.Pending, kept.Kind) && !seen[kept.ID] {
			providers = append(providers, kept)
		}
	}
	complete := len(p.Pending) == 0
	if complete {
		m.remembered = p.Providers
	}
	m.providers, m.problems, m.published = providers, p.Problems, true
	m.wake()
	m.mu.Unlock()

	if !complete {
		return api.None{}, nil
	}
	return api.None{}, m.store.Write(ctx, func(tx *store.Tx) error {
		return store.PutSetting(ctx, tx, publishedSetting, p.Providers)
	})
}
