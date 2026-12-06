package models

import (
	"context"
	"fmt"

	"github.com/interfaces-lab/nyte/server/api"
)

type loginParams struct {
	api.Object

	ID       string `json:"id"`
	Provider string `json:"provider"`
	Method   string `json:"method"`
	Label    string `json:"label,omitzero"`
	Browser  string `json:"browser,omitzero"`
}

type answerParams struct {
	api.Object

	ID    string `json:"id"`
	Value string `json:"value"`
}

type cancelParams struct {
	api.Object

	ID string `json:"id"`
}

type accountParams struct {
	api.Object

	Provider string `json:"provider"`
	Account  string `json:"account"`
}

type renameParams struct {
	api.Object

	Provider string `json:"provider"`
	Account  string `json:"account"`
	Label    string `json:"label"`
}

func (m *Models) refresh(ctx context.Context, _ api.Owner, _ api.None) (api.None, error) {
	return m.ask(ctx, Request{Action: ActionRefresh})
}

func (m *Models) selectAccount(ctx context.Context, _ api.Owner, p accountParams) (api.None, error) {
	return m.ask(ctx, Request{Action: ActionSelect, Provider: p.Provider, Account: p.Account})
}

func (m *Models) renameAccount(ctx context.Context, _ api.Owner, p renameParams) (api.None, error) {
	return m.ask(ctx, Request{Action: ActionRename, Provider: p.Provider, Account: p.Account, Label: p.Label})
}

func (m *Models) removeAccount(ctx context.Context, _ api.Owner, p accountParams) (api.None, error) {
	return m.ask(ctx, Request{Action: ActionRemove, Provider: p.Provider, Account: p.Account})
}

// requireSignIn checks that a sign-in is still going. The caller holds m.mu.
func (m *Models) requireSignIn(id string) error {
	found := m.attempts[id]
	if found == nil || !found.signIn || found.ended {
		return &api.Error{Code: api.CodeConflict, Message: fmt.Sprintf("no sign-in %s is going; start one with accounts.login", id)}
	}

	return nil
}

func (m *Models) answer(ctx context.Context, _ api.Owner, p answerParams) (api.None, error) {
	m.mu.Lock()
	err := m.requireSignIn(p.ID)
	m.mu.Unlock()

	if err != nil {
		return api.None{}, err
	}

	return m.ask(ctx, Request{Action: ActionAnswer, Login: p.ID, Value: p.Value})
}

func (m *Models) cancel(ctx context.Context, _ api.Owner, p cancelParams) (api.None, error) {
	m.mu.Lock()
	err := m.requireSignIn(p.ID)
	m.mu.Unlock()

	if err != nil {
		return api.None{}, err
	}

	return m.ask(ctx, Request{Action: ActionCancel, Login: p.ID})
}

// login follows a sign-in, starting it when the ID is new. The sign-in
// outlives the call: a caller that comes back with the ID gets every step so
// far.
func (m *Models) login(ctx context.Context, _ api.Owner, p loginParams, emit func(Step) error) (api.None, error) {
	if p.ID == "" || p.Provider == "" || p.Method == "" {
		return api.None{}, &api.Error{Code: api.CodeBadRequest, Message: "accounts.login takes an id, a provider and a method"}
	}

	m.mu.Lock()

	followed := m.attempts[p.ID]

	switch {
	case followed == nil:
		var err error

		followed, err = m.startSignIn(Request{ID: p.ID, Action: ActionLogin, Provider: p.Provider, Method: p.Method, Label: p.Label, Browser: p.Browser})
		if err != nil {
			m.mu.Unlock()

			return api.None{}, err
		}
	case !followed.signIn:
		m.mu.Unlock()

		return api.None{}, &api.Error{Code: api.CodeConflict, Message: fmt.Sprintf("the ID %s is in use for something else; make a new ID for each sign-in", p.ID)}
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

	sent := 0

	for {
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
