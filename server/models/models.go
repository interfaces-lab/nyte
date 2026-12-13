package models

import (
	"bytes"
	"context"
	"encoding/json/jsontext"
	"encoding/json/v2"
	"fmt"
	"slices"
	"sync"

	"github.com/google/jsonschema-go/jsonschema"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/store"
)

// Models serves the provider catalog, account sign-in flows, model defaults/listings, and engine blobs.
type Models struct {
	store *store.Store

	mu        sync.Mutex
	providers []Provider
	// remembered is the last publication that named no kind as pending.
	remembered []Provider
	problems   []Problem
	published  bool
	changed    chan struct{}
	engine     engine
	signIns    *SignIns
}

func New(s *store.Store) *Models {
	return &Models{store: s, changed: make(chan struct{}), engine: newEngine(), signIns: NewSignIns("accounts.login")}
}

type Mode string

func (Mode) JSONSchema() *jsonschema.Schema {
	return &jsonschema.Schema{Type: "string", Enum: []any{"fast", "daybreak"}}
}

// Kind says which engine does a provider's turns: api, where Nyte runs the
// loop and calls the model itself; harness, where an agent on this machine
// runs the loop and Nyte drives it through its SDK; acp, where Nyte talks to
// a CLI agent over the Agent Client Protocol.
type Kind string

const (
	KindAPI     Kind = "api"
	KindHarness Kind = "harness"
	KindACP     Kind = "acp"
)

func (Kind) JSONSchema() *jsonschema.Schema {
	return &jsonschema.Schema{Type: "string", Enum: []any{KindAPI, KindHarness, KindACP}}
}

type (
	Provider struct {
		ID   string `json:"id"`
		Name string `json:"name"`
		// Kind is absent only on the scripted provider a test engine publishes.
		Kind       Kind      `json:"kind,omitzero"`
		Configured bool      `json:"configured"`
		SignIn     []SignIn  `json:"sign_in"`
		Accounts   []Account `json:"accounts"`
		Limits     *Limits   `json:"limits,omitzero"`
		Models     []Model   `json:"models"`
	}
	SignIn struct {
		Method       string `json:"method"`
		Name         string `json:"name"`
		Subscription bool   `json:"subscription,omitzero"`
	}
	Account struct {
		ID     string `json:"id"`
		Label  string `json:"label"`
		Method string `json:"method"`
		Active bool   `json:"active,omitzero"`
	}
	Limits struct {
		Plan       string   `json:"plan,omitzero"`
		Windows    []Window `json:"windows"`
		ObservedAt int64    `json:"observed_at"`
	}
	Window struct {
		ID            string  `json:"id"`
		Label         string  `json:"label"`
		UsedPercent   float64 `json:"used_percent"`
		ResetsAt      int64   `json:"resets_at,omitzero"`
		WindowMinutes int     `json:"window_minutes,omitzero"`
	}
	Model struct {
		ID              string           `json:"id"`
		Name            string           `json:"name"`
		ContextWindow   int              `json:"context_window"`
		MaxTokens       int              `json:"max_tokens"`
		Images          bool             `json:"images,omitzero"`
		Thinking        []store.Thinking `json:"thinking,omitzero"`
		DefaultThinking store.Thinking   `json:"default_thinking,omitzero"`
		Modes           []Mode           `json:"modes,omitzero"`
		Variant         *Variant         `json:"variant,omitzero"`
		Steer           *bool            `json:"steer,omitzero"`
		Cost            *Cost            `json:"cost,omitzero"`
		Status          string           `json:"status,omitzero"`
	}
	Variant struct {
		Base  string `json:"base"`
		Modes []Mode `json:"modes"`
	}
	// Cost is in dollars per million tokens.
	Cost struct {
		Input      float64    `json:"input"`
		Output     float64    `json:"output"`
		CacheRead  float64    `json:"cache_read"`
		CacheWrite float64    `json:"cache_write"`
		Tiers      []CostTier `json:"tiers,omitzero"`
	}
	CostTier struct {
		InputTokensAbove int     `json:"input_tokens_above"`
		Input            float64 `json:"input"`
		Output           float64 `json:"output"`
		CacheRead        float64 `json:"cache_read"`
		CacheWrite       float64 `json:"cache_write"`
	}
	// Problem is a provider the engine refused, or one it couldn't load, and why.
	Problem struct {
		Provider string `json:"provider,omitzero"`
		Message  string `json:"message"`
	}
	View struct {
		api.Object
		Connected bool            `json:"connected"`
		Providers []Provider      `json:"providers"`
		Problems  []Problem       `json:"problems,omitzero"`
		Default   store.Default   `json:"default"`
		Listings  []store.Listing `json:"listings"`
	}
	setDefaultParams struct {
		api.Object
		Model    *store.Model   `json:"model,omitzero"`
		Thinking store.Thinking `json:"thinking,omitzero"`
	}
	defaultResult struct {
		api.Object
		store.Default
	}
	setListingParams struct {
		api.Object
		Model   store.Model `json:"model"`
		Hidden  *bool       `json:"hidden,omitzero"`
		Starred *bool       `json:"starred,omitzero"`
	}
)

const idLimit = 256

const publishedSetting = "published"

// Restore brings back the providers the engine last published in full, so
// the owner has their models before an engine has connected.
func (m *Models) Restore(ctx context.Context) error {
	return m.store.Read(ctx, func(from *store.Snapshot) error {
		kept, err := store.Setting[[]Provider](ctx, from, publishedSetting)
		if err != nil {
			return err
		}
		m.mu.Lock()
		defer m.mu.Unlock()
		m.providers, m.remembered = kept, kept
		return nil
	})
}

func (m *Models) Methods() []api.Method {
	return []api.Method{
		api.Define("models.list", "Read every provider once: its kind, which says the engine that does its turns, whether it is configured, how to sign in to it, its accounts without their secrets, its subscription limits when it reported them, and its models, with connected, which says an engine is there, and the owner's choices: default, and listings, the models starred or hidden. default is what a chat that names no model is answered with now: the model chosen with models.set_default while a provider offers it, and otherwise the first model that can do a turn and isn't hidden, an API provider's before a harness's and a harness's before an ACP agent's, so it names no model only when no provider has one. Before an engine has published, the providers are the ones last published in full. models.watch sends the same and follows it.", m.list, api.Repeatable),
		api.Stream("models.watch", "Follow what models.list answers: connected, which says an engine is there (without one, models.refresh and the accounts calls fail), every provider with its kind, sign-in methods, accounts, limits and models, problems, the providers the engine refused and why, and the owner's default and listings. The call stays open and sends all of it again whenever any of it has changed; replace what you hold. Cancel the request to stop.", m.watch, api.Repeatable),
		api.Define("models.set_default", "Choose what a chat that names no model of its own is answered with: the model, by its provider and its ID there, the thinking level, or both. What is left out stays as it was. It applies from the next run claimed; a chat with a model or thinking level of its own keeps it. A model the engine doesn't offer is refused. Answers with the choice as it is now. Until a model is chosen here, or while no provider offers the one chosen, a chat without one is answered with the default models.list names.", m.setDefault),
		api.Define("models.set_listing", "Hide a model from the picker, star it, or undo either: give hidden, starred or both as true or false. What is left out stays as it was.", m.setListing),
		api.Define("models.refresh", "Have the engine download the model catalog again. Answers once it has, and models.watch then carries what changed.", forward(m.engine.refresh.Call)),
		api.Stream("accounts.login", "Sign in to a provider, with one of the methods its sign_in lists. The caller makes the ID. The call sends each step of the sign-in: open, a URL to open in a browser, with a code to enter there when there is one; paste, something to send back with accounts.answer, which is secret when it says so; choose, options to pick one of with accounts.answer; waiting, nothing to do yet; then done or failed, after which it answers. browser says where the browser is: host when it is on the server's machine, elsewhere otherwise, which makes the provider give a code or a page to copy from instead of calling back to the server. The sign-in belongs to the ID, not to this call: when the call is canceled or its connection drops, as when a phone suspends the app behind its browser, the sign-in goes on, and calling again with the same ID sends every step so far and follows it from there. A sign-in nobody follows is kept ten minutes, then canceled. accounts.cancel ends one at once.", m.login, api.Repeatable),
		api.Define("accounts.answer", "Answer the latest paste or choose step of a sign-in: with the text, or the ID of the option chosen. What is sent goes to the engine and is never given back by any method.", m.answer),
		api.Define("accounts.cancel", "End a sign-in that hasn't finished. Its accounts.login calls get the step failed.", m.cancel),
		api.Define("accounts.select", "Make one of a provider's accounts the one new runs use.", forward(m.engine.choose.Call)),
		api.Define("accounts.rename", "Give one of a provider's accounts another label.", forward(m.engine.rename.Call)),
		api.Define("accounts.remove", "Sign out of one of a provider's accounts: what it signed in with is deleted.", forward(m.engine.remove.Call)),
		m.engine.service.Method(),
		api.Define("engine.publish", "Say which providers there are, each with its kind, its sign-in methods, its accounts, its limits and its models, replacing what was published before. A provider has one ID and one kind, so an ID named twice is refused. List a model only when a turn with it can be done, and list first the model a provider starts with: the server answers a chat that names no model with the first one it finds. problems names the providers the engine refused, such as one in the owner's models.json that takes the ID of an agent, and why. pending names the kinds the engine is still looking for, as when an agent on this machine hasn't answered yet: the server goes on listing the providers of those kinds as they were last published in full, so the owner isn't left without a model while the engine starts. A publication with nothing pending is kept, and a server that starts again lists it until an engine publishes. Publish after connecting and whenever any of it changes. No secret belongs in it: the server gives it to every client.", m.publish),
		api.Define("blobs.read", "Read a value the engine keeps in the server's store, by its name, with the version of it this is. A name nothing was written under answers with neither. Only the engine reads a blob: this is where a provider's accounts rest, and no method gives one to the owner or to a client.", m.readBlob),
		api.Define("blobs.write", "Keep a value in the server's store under a name, replacing what was there, or remove it when no value is given. The server never reads a value. expect is the version that was read, or absent for a name that must hold nothing yet: when the blob is no longer that, the write is refused as a conflict and changes nothing, so a writer that read, decided and wrote can't undo another's write. Without expect the write always happens. Answers with the new value's version.", m.writeBlob),
	}
}

func (m *Models) list(ctx context.Context, _ api.Owner, _ api.None) (View, error) {
	connected, _ := m.engine.service.Served()
	m.mu.Lock()
	providers, problems := m.providers, m.problems
	m.mu.Unlock()

	view := View{Connected: connected, Providers: providers, Problems: problems}
	err := m.store.Read(ctx, func(from *store.Snapshot) error {
		var readErr error
		if view.Default, readErr = store.GetDefault(ctx, from); readErr != nil {
			return readErr
		}
		view.Listings, readErr = store.GetListings(ctx, from)
		return readErr
	})
	view.Default = m.Starting(view.Default, view.Listings)
	return view, err
}

// Starting is what a chat that names no model is answered with: the owner's
// choice while a provider offers it, and otherwise the first model that can
// do a turn and that the owner hasn't hidden, an API provider's before a
// harness's and a harness's before an ACP agent's. It is the choice as it
// stands when no provider has such a model.
func (m *Models) Starting(chosen store.Default, listings []store.Listing) store.Default {
	m.mu.Lock()
	defer m.mu.Unlock()

	if chosen.Model != nil && m.offers(*chosen.Model) {
		return chosen
	}
	for _, kind := range []Kind{KindAPI, KindHarness, KindACP, ""} {
		for _, provider := range m.providers {
			if provider.Kind != kind || !provider.Configured {
				continue
			}
			for _, offered := range provider.Models {
				model := store.Model{Provider: provider.ID, ID: offered.ID}
				if offered.Variant != nil || slices.ContainsFunc(listings, func(listed store.Listing) bool { return listed.Hidden && listed.Model == model }) {
					continue
				}
				thinking := offered.DefaultThinking
				if slices.Contains(offered.Thinking, chosen.Thinking) {
					thinking = chosen.Thinking
				}
				return store.Default{Model: &model, Thinking: thinking}
			}
		}
	}
	return chosen
}

// offers reports whether a published provider lists model. m.mu is held.
func (m *Models) offers(model store.Model) bool {
	return slices.ContainsFunc(m.providers, func(provider Provider) bool {
		return provider.ID == model.Provider && slices.ContainsFunc(provider.Models, func(offered Model) bool { return offered.ID == model.ID })
	})
}

// written is how many bytes text takes inside a JSON string.
func written(text string) int {
	quoted, _ := jsontext.AppendQuote(nil, text)
	return len(quoted) - 2
}

func (m *Models) watch(ctx context.Context, owner api.Owner, _ api.None, emit func(View) error) (api.None, error) {
	var last []byte
	for {
		_, engineChanged := m.engine.service.Served()
		m.mu.Lock()
		changed := m.changed
		m.mu.Unlock()

		view, err := m.list(ctx, owner, api.None{})
		if err != nil {
			return api.None{}, err
		}
		encoded, err := json.Marshal(view)
		if err != nil {
			return api.None{}, err
		}
		if !bytes.Equal(encoded, last) {
			if err := emit(view); err != nil {
				return api.None{}, err
			}
			last = encoded
		}

		select {
		case <-changed:
		case <-engineChanged:
		case <-ctx.Done():
			return api.None{}, ctx.Err()
		}
	}
}

func (m *Models) wake() {
	close(m.changed)
	m.changed = make(chan struct{})
}

// Check validates that model is well-formed and offered by the engine once a catalog is published.
func (m *Models) Check(model store.Model) error {
	if model.Provider == "" || model.ID == "" {
		return &api.Error{Code: api.CodeBadRequest, Message: "a model takes a provider and an id"}
	}
	if written(model.Provider) > idLimit || written(model.ID) > idLimit {
		return &api.Error{Code: api.CodeBadRequest, Message: fmt.Sprintf("a model's provider and id take at most %d bytes each written out", idLimit)}
	}

	m.mu.Lock()
	defer m.mu.Unlock()
	if !m.published || m.offers(model) {
		return nil
	}
	return &api.Error{Code: api.CodeBadRequest, Message: fmt.Sprintf("the engine offers no model %s of the provider %s; models.list names the ones it does", model.ID, model.Provider)}
}

func (m *Models) setDefault(ctx context.Context, _ api.Owner, p setDefaultParams) (defaultResult, error) {
	if p.Model != nil {
		if err := m.Check(*p.Model); err != nil {
			return defaultResult{}, err
		}
	}

	var chosen store.Default
	if err := m.store.Write(ctx, func(tx *store.Tx) error {
		var err error
		if chosen, err = store.GetDefault(ctx, tx); err != nil {
			return err
		}
		if p.Model != nil {
			chosen.Model = p.Model
		}
		if p.Thinking != "" {
			chosen.Thinking = p.Thinking
		}
		return store.PutDefault(ctx, tx, chosen)
	}); err != nil {
		return defaultResult{}, err
	}

	m.mu.Lock()
	m.wake()
	m.mu.Unlock()
	return defaultResult{Default: chosen}, nil
}

func (m *Models) setListing(ctx context.Context, _ api.Owner, p setListingParams) (api.None, error) {
	err := m.store.Write(ctx, func(tx *store.Tx) error {
		listings, err := store.GetListings(ctx, tx)
		if err != nil {
			return err
		}
		at := slices.IndexFunc(listings, func(listed store.Listing) bool { return listed.Model == p.Model })
		if at < 0 {
			listings, at = append(listings, store.Listing{Model: p.Model}), len(listings)
		}
		if p.Hidden != nil {
			listings[at].Hidden = *p.Hidden
		}
		if p.Starred != nil {
			listings[at].Starred = *p.Starred
		}
		if !listings[at].Hidden && !listings[at].Starred {
			listings = slices.Delete(listings, at, at+1)
		}
		return store.PutListings(ctx, tx, listings)
	})
	if err != nil {
		return api.None{}, err
	}

	m.mu.Lock()
	m.wake()
	m.mu.Unlock()
	return api.None{}, nil
}
