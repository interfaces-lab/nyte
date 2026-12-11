package models

import (
	"context"
	"fmt"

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

func (m *Models) requireSignIn(id string) (*signIn, error) {
	found := m.signIns[id]
	if found == nil || found.ended {
		return nil, &api.Error{Code: api.CodeConflict, Message: fmt.Sprintf("no sign-in %s is going; start one with accounts.login", id)}
	}
	return found, nil
}

func (m *Models) answer(ctx context.Context, _ api.Owner, p answerParams) (api.None, error) {
	m.mu.Lock()
	_, err := m.requireSignIn(p.ID)
	m.mu.Unlock()
	if err != nil {
		return api.None{}, err
	}
	_, err = m.engine.answer.Call(ctx, p, nil)
	return api.None{}, engineFailed(err)
}

func (m *Models) cancel(_ context.Context, _ api.Owner, p cancelParams) (api.None, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	going, err := m.requireSignIn(p.ID)
	if err != nil {
		return api.None{}, err
	}
	going.stop()
	return api.None{}, nil
}

func (m *Models) login(ctx context.Context, _ api.Owner, p loginParams, emit func(Step) error) (api.None, error) {
	if p.ID == "" || p.Provider == "" || p.Method == "" {
		return api.None{}, &api.Error{Code: api.CodeBadRequest, Message: "accounts.login takes an id, a provider and a method"}
	}

	m.mu.Lock()
	followed := m.signIns[p.ID]
	if followed == nil {
		going, stop := context.WithCancel(context.Background())
		followed = &signIn{changed: make(chan struct{}), stop: stop}
		m.signIns[p.ID] = followed
		go m.signIn(going, p, followed)
	}
	followed.followers++
	if followed.forget != nil {
		followed.forget.Stop()
	}
	m.mu.Unlock()

	defer func() {
		m.mu.Lock()
		defer m.mu.Unlock()
		followed.followers--
		if followed.followers == 0 {
			m.forgetLater(p.ID, followed)
		}
	}()

	for sent := 0; ; {
		m.mu.Lock()
		steps, ended, changed := followed.steps[sent:], followed.ended, followed.changed
		m.mu.Unlock()

		for _, step := range steps {
			if err := emit(step); err != nil {
				return api.None{}, err
			}
		}
		sent += len(steps)
		if ended {
			return api.None{}, nil
		}

		select {
		case <-changed:
		case <-ctx.Done():
			return api.None{}, ctx.Err()
		}
	}
}
