package models

import (
	"context"

	"github.com/interfaces-lab/nyte/server/api"
)

type (
	loginParams struct {
		api.Object
		ID       string `json:"id"`
		Provider string `json:"provider"`
		Method   string `json:"method"`
		Label    string `json:"label,omitzero"`
		Browser  string `json:"browser,omitzero"`
	}
	answerParams struct {
		api.Object
		ID    string `json:"id"`
		Value string `json:"value"`
	}
	cancelParams struct {
		api.Object
		ID string `json:"id"`
	}
	accountParams struct {
		api.Object
		Provider string `json:"provider"`
		Account  string `json:"account"`
	}
	renameParams struct {
		api.Object
		Provider string `json:"provider"`
		Account  string `json:"account"`
		Label    string `json:"label"`
	}
)

func forward[P any](call func(context.Context, P, func(api.None) error) (api.None, error)) func(context.Context, api.Owner, P) (api.None, error) {
	return func(ctx context.Context, _ api.Owner, p P) (api.None, error) {
		_, err := call(ctx, p, nil)
		return api.None{}, engineFailed(err)
	}
}

func (m *Models) answer(ctx context.Context, _ api.Owner, p answerParams) (api.None, error) {
	if err := m.signIns.Going(p.ID); err != nil {
		return api.None{}, err
	}
	_, err := m.engine.answer.Call(ctx, p, nil)
	return api.None{}, engineFailed(err)
}

func (m *Models) cancel(_ context.Context, _ api.Owner, p cancelParams) (api.None, error) {
	return api.None{}, m.signIns.Cancel(p.ID)
}

func (m *Models) login(ctx context.Context, _ api.Owner, p loginParams, emit func(Step) error) (api.None, error) {
	return api.None{}, m.signIns.Follow(ctx, p.ID, func(ctx context.Context, step func(Step)) error {
		_, err := m.engine.login.Call(ctx, p, func(shown Step) error {
			step(shown)
			return nil
		})
		return engineFailed(err)
	}, emit)
}
