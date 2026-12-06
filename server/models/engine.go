package models

import (
	"bytes"
	"context"
	"encoding/json/v2"
	"fmt"
	"time"
	"uuid"

	"github.com/google/jsonschema-go/jsonschema"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/store"
)

// keepUnfollowed is how long a sign-in nobody follows is kept: long enough
// for a phone to come back from the browser it was sent to.
const keepUnfollowed = 10 * time.Minute

// Action is what a request asks of the engine.
type Action string

const (
	ActionRefresh Action = "models.refresh"
	ActionSelect  Action = "accounts.select"
	ActionRename  Action = "accounts.rename"
	ActionRemove  Action = "accounts.remove"
	ActionLogin   Action = "accounts.login"
	ActionAnswer  Action = "accounts.answer"
	ActionCancel  Action = "accounts.cancel"
)

func (Action) JSONSchema() *jsonschema.Schema {
	return &jsonschema.Schema{Type: "string", Enum: []any{ActionRefresh, ActionSelect, ActionRename, ActionRemove, ActionLogin, ActionAnswer, ActionCancel}}
}

// Request is one of the owner's requests on its way to the engine. Login
// names the sign-in an answer or a cancel is for.
type Request struct {
	api.Object

	ID       string `json:"id"`
	Action   Action `json:"action"`
	Provider string `json:"provider,omitzero"`
	Account  string `json:"account,omitzero"`
	Label    string `json:"label,omitzero"`
	Method   string `json:"method,omitzero"`
	Browser  string `json:"browser,omitzero"`
	Login    string `json:"login,omitzero"`
	Value    string `json:"value,omitzero"`
}

// StepType is the kind of one step of a sign-in.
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

// Step is one step of a sign-in. An open step has a URL, and a Code to enter
// there when the provider gave one. A paste step is Secret when what is
// pasted must not show. A choose step has Options.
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

// serving is one engine's open call.
type serving struct {
	connection uint64
	requests   chan Request
}

// attempt is a request the engine hasn't answered, or a sign-in: its steps
// so far, and whether it has ended.
type attempt struct {
	signIn  bool
	steps   []Step
	ended   bool
	failure string

	// changed is closed, and made again, with every step and at the end.
	changed chan struct{}

	// followers counts the accounts.login calls open on a sign-in, and
	// forget is the timer that drops one nobody follows.
	followers int
	forget    *time.Timer
}

type replyParams struct {
	api.Object

	ID    string `json:"id"`
	Error string `json:"error,omitzero"`
}

type stepParams struct {
	api.Object

	ID   string `json:"id"`
	Step Step   `json:"step"`
}

type publishParams struct {
	api.Object

	Providers []Provider `json:"providers"`
}

func (m *Models) serve(ctx context.Context, engine api.Engine, _ api.None, emit func(Request) error) (api.None, error) {
	open := &serving{connection: engine.Connection, requests: make(chan Request, 64)}

	m.mu.Lock()
	m.serving = open
	m.wake()
	m.mu.Unlock()

	defer func() {
		m.mu.Lock()
		defer m.mu.Unlock()

		if m.serving != open {
			return
		}

		m.serving = nil

		for id, waiting := range m.attempts {
			m.end(id, waiting, "The engine went away before it answered.")
		}

		m.wake()
	}()

	for {
		select {
		case request := <-open.requests:
			if err := emit(request); err != nil {
				return api.None{}, err
			}
		case <-ctx.Done():
			return api.None{}, ctx.Err()
		}
	}
}

// startRequest hands the engine a one-shot request. The caller holds m.mu.
func (m *Models) startRequest(request Request) (*attempt, error) {
	return m.enqueue(request, &attempt{changed: make(chan struct{})})
}

// startSignIn hands the engine a multi-step sign-in request. The caller holds m.mu.
func (m *Models) startSignIn(request Request) (*attempt, error) {
	return m.enqueue(request, &attempt{signIn: true, changed: make(chan struct{})})
}

func (m *Models) enqueue(request Request, started *attempt) (*attempt, error) {
	if m.serving == nil {
		return nil, &api.Error{Code: api.CodeConflict, Message: "no engine is connected to do this; it is started with the server, and models.watch says when it is there"}
	}

	select {
	case m.serving.requests <- request:
	default:
		return nil, &api.Error{Code: api.CodeConflict, Message: "the engine has too many requests waiting; try again once it has answered some"}
	}

	m.attempts[request.ID] = started

	return started, nil
}

// ask hands the engine a request and waits for its reply.
func (m *Models) ask(ctx context.Context, request Request) (api.None, error) {
	request.ID = uuid.NewV7().String()

	m.mu.Lock()
	asked, err := m.startRequest(request)
	if err != nil {
		m.mu.Unlock()

		return api.None{}, err
	}

	changed := asked.changed
	m.mu.Unlock()

	select {
	case <-changed:
	case <-ctx.Done():
		m.mu.Lock()
		delete(m.attempts, request.ID)
		m.mu.Unlock()

		return api.None{}, ctx.Err()
	}

	m.mu.Lock()
	defer m.mu.Unlock()

	if asked.failure != "" {
		return api.None{}, &api.Error{Code: api.CodeConflict, Message: asked.failure}
	}

	return api.None{}, nil
}

// end ends an attempt, as failed when a failure is given. A request is
// forgotten at once, and a sign-in once nobody has followed it for a while.
// The caller holds m.mu.
func (m *Models) end(id string, ending *attempt, failure string) {
	if ending.ended {
		return
	}

	ending.ended, ending.failure = true, failure

	if !ending.signIn {
		delete(m.attempts, id)
	} else {
		last := Step{Type: StepDone}

		if failure != "" {
			last = Step{Type: StepFailed, Message: failure}
		}

		ending.steps = append(ending.steps, last)

		if ending.followers == 0 {
			m.forgetLater(id, ending)
		}
	}

	close(ending.changed)
	ending.changed = make(chan struct{})
}

// forgetLater drops a sign-in nobody follows once it has been kept long
// enough, ending it at the engine if it is still going. The caller holds
// m.mu.
func (m *Models) forgetLater(id string, unfollowed *attempt) {
	unfollowed.forget = time.AfterFunc(keepUnfollowed, func() {
		m.mu.Lock()
		defer m.mu.Unlock()

		if m.attempts[id] != unfollowed || unfollowed.followers > 0 {
			return
		}

		delete(m.attempts, id)

		if !unfollowed.ended && m.serving != nil {
			select {
			case m.serving.requests <- Request{ID: uuid.NewV7().String(), Action: ActionCancel, Login: id}:
			default:
			}
		}
	})
}

// held finds an attempt the engine may write to: one its open call brought,
// or nothing when the attempt has ended or been forgotten. The caller holds
// m.mu.
func (m *Models) held(engine api.Engine, id string) (*attempt, error) {
	if m.serving == nil || m.serving.connection != engine.Connection {
		return nil, &api.Error{Code: api.CodeDenied, Message: "only the connection whose engine.serve is open answers the owner's requests"}
	}

	found := m.attempts[id]
	if found == nil || found.ended {
		return nil, nil
	}

	return found, nil
}

func (m *Models) reply(_ context.Context, engine api.Engine, p replyParams) (api.None, error) {
	m.mu.Lock()
	defer m.mu.Unlock()

	// A cancel sent for a sign-in that was forgotten has nothing waiting on
	// its reply, so a reply to nothing is dropped, not refused.
	answered, err := m.held(engine, p.ID)
	if answered != nil {
		m.end(p.ID, answered, p.Error)
	}

	return api.None{}, err
}

func (m *Models) step(_ context.Context, engine api.Engine, p stepParams) (api.None, error) {
	m.mu.Lock()
	defer m.mu.Unlock()

	shown, err := m.held(engine, p.ID)
	if err != nil {
		return api.None{}, err
	}

	if shown == nil {
		return api.None{}, &api.Error{Code: api.CodeNotFound, Message: fmt.Sprintf("no sign-in %s is going", p.ID)}
	}

	if !shown.signIn || p.Step.Type == StepDone || p.Step.Type == StepFailed {
		return api.None{}, &api.Error{Code: api.CodeBadRequest, Message: "engine.step shows an open, paste, choose or waiting step of a sign-in; engine.reply ends one"}
	}

	shown.steps = append(shown.steps, p.Step)
	close(shown.changed)
	shown.changed = make(chan struct{})

	return api.None{}, nil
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

	encoded, _ := json.Marshal(p.Providers)

	m.mu.Lock()
	defer m.mu.Unlock()

	if m.published && len(encoded) > 0 && bytes.Equal(encoded, m.publishedJSON) {
		return api.None{}, nil
	}

	m.providers, m.publishedJSON, m.published = p.Providers, encoded, true
	m.wake()

	return api.None{}, nil
}
