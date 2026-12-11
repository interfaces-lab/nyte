package models

import (
	"bytes"
	"context"
	"encoding/json/v2"
	"errors"
	"fmt"
	"time"

	"github.com/google/jsonschema-go/jsonschema"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/store"
)

const keepUnfollowed = 10 * time.Minute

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
	return engine{
		service: service,
		refresh: api.DefineCallback[api.None, api.None](service, "models.refresh", "Download the model catalog again."),
		choose:  api.DefineCallback[accountParams, api.None](service, "accounts.select", "Make one of a provider's accounts the one new runs use."),
		rename:  api.DefineCallback[renameParams, api.None](service, "accounts.rename", "Give one of a provider's accounts another label."),
		remove:  api.DefineCallback[accountParams, api.None](service, "accounts.remove", "Sign out of one of a provider's accounts, deleting what it signed in with."),
		login:   api.StreamCallback[loginParams, Step, api.None](service, "accounts.login", "Sign in to a provider with one of the methods its sign_in lists, under the ID the owner made. Send each step as an event: open, a URL to open, with a code to enter there when there is one; paste, something the owner sends back with accounts.answer, secret when it says so; choose, options to pick one of; waiting, nothing to do yet. Answer once signed in, or fail with why not. browser is host when the owner's browser is on the server's machine, and elsewhere otherwise. The server cancels the call when the owner cancels the sign-in, or when nobody has followed it for ten minutes."),
		answer:  api.DefineCallback[answerParams, api.None](service, "accounts.answer", "Take the owner's answer to the latest paste or choose step of the sign-in with this ID: the text, or the ID of the option chosen. Refuse it when that sign-in isn't waiting for an answer."),
	}
}

func engineFailed(err error) error {
	switch refused, ok := errors.AsType[*api.Error](err); {
	case err == nil:
		return nil
	case errors.Is(err, api.ErrNotServed):
		return &api.Error{Code: api.CodeConflict, Message: "no engine is connected to do this; it is started with the server, and models.watch says when it is there"}
	case errors.Is(err, api.ErrAnswererGone):
		return &api.Error{Code: api.CodeConflict, Message: "The engine went away before it answered."}
	case ok:
		return &api.Error{Code: api.CodeConflict, Message: refused.Message}
	default:
		return err
	}
}

type signIn struct {
	steps     []Step
	ended     bool
	changed   chan struct{}
	followers int
	forget    *time.Timer
	stop      context.CancelFunc
}

func (s *signIn) wake() {
	close(s.changed)
	s.changed = make(chan struct{})
}

func (m *Models) signIn(ctx context.Context, p loginParams, going *signIn) {
	defer going.stop()

	_, err := m.engine.login.Call(ctx, p, func(step Step) error {
		m.mu.Lock()
		defer m.mu.Unlock()
		going.steps = append(going.steps, step)
		going.wake()
		return nil
	})

	last := Step{Type: StepDone}
	switch {
	case err == nil:
	case ctx.Err() != nil:
		last = Step{Type: StepFailed, Message: "The sign-in was canceled."}
	default:
		last = Step{Type: StepFailed, Message: engineFailed(err).Error()}
	}

	m.mu.Lock()
	defer m.mu.Unlock()
	going.ended = true
	going.steps = append(going.steps, last)
	going.wake()
}

func (m *Models) forgetLater(id string, unfollowed *signIn) {
	if unfollowed.forget != nil {
		unfollowed.forget.Stop()
	}
	unfollowed.forget = time.AfterFunc(keepUnfollowed, func() {
		m.mu.Lock()
		defer m.mu.Unlock()
		if m.signIns[id] != unfollowed || unfollowed.followers > 0 {
			return
		}
		delete(m.signIns, id)
		unfollowed.stop()
	})
}

func (m *Models) publish(_ context.Context, _ api.Engine, p publishParams) (api.None, error) {
	for _, provider := range p.Providers {
		if written(provider.ID) > idLimit {
			return api.None{}, &api.Error{Code: api.CodeBadRequest, Message: fmt.Sprintf("engine.publish: provider %.40q… has an id over %d bytes written out", provider.ID, idLimit)}
		}
		for _, model := range provider.Models {
			if written(model.ID) > idLimit {
				return api.None{}, &api.Error{Code: api.CodeBadRequest, Message: fmt.Sprintf("engine.publish: provider %s has a model whose id is over %d bytes written out", provider.ID, idLimit)}
			}
		}
	}

	providers := p.Providers
	if providers == nil {
		providers = []Provider{}
	}

	encoded, err := json.Marshal(providers)
	if err != nil {
		return api.None{}, err
	}

	m.mu.Lock()
	defer m.mu.Unlock()
	if m.published && bytes.Equal(encoded, m.publishedJSON) {
		return api.None{}, nil
	}
	m.providers, m.publishedJSON, m.published = providers, encoded, true
	m.wake()
	return api.None{}, nil
}
