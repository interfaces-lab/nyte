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

// StepType says what a step of a sign-in asks of the owner.
type StepType string

const (
	// StepOpen asks the owner to open URL in a browser, and to enter Code
	// there when there is one.
	StepOpen StepType = "open"
	// StepPaste asks the owner to send something back with accounts.answer.
	StepPaste StepType = "paste"
	// StepChoose asks the owner to pick one of Options with accounts.answer.
	StepChoose StepType = "choose"
	// StepWaiting has nothing for the owner to do yet.
	StepWaiting StepType = "waiting"
	// StepDone ends a sign-in that succeeded.
	StepDone StepType = "done"
	// StepFailed ends a sign-in that failed, with Message saying why.
	StepFailed StepType = "failed"
)

// JSONSchema returns the JSON Schema the API checks a StepType against.
func (StepType) JSONSchema() *jsonschema.Schema {
	return &jsonschema.Schema{Type: "string", Enum: []any{StepOpen, StepPaste, StepChoose, StepWaiting, StepDone, StepFailed}}
}

// Step is one step of a sign-in, as accounts.login sends it.
type Step struct {
	api.Object
	Type        StepType `json:"type"`
	Message     string   `json:"message,omitzero"`
	URL         string   `json:"url,omitzero"`
	Code        string   `json:"code,omitzero"`
	Placeholder string   `json:"placeholder,omitzero"`
	Secret      bool     `json:"secret,omitzero"`
	Options     []Option `json:"options,omitzero"`
}

// Option is one of the choices a step of type choose offers.
type Option struct {
	ID    string `json:"id"`
	Label string `json:"label"`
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
	for _, provider := range m.remembered {
		if slices.Contains(p.Pending, provider.Kind) && !seen[provider.ID] {
			providers = append(providers, provider)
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
