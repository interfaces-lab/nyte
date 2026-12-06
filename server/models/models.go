// Package models keeps what the server knows of models and accounts without
// knowing a provider: the picture the engine publishes, the owner's choices,
// what the engine saves, and the owner's requests on their way to the engine.
// A model is a name the engine gave, and a blob is text never read here.
package models

import (
	"bytes"
	"context"
	"encoding/json/v2"
	"fmt"
	"slices"
	"sync"
	"unicode/utf8"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/store"
)

type Models struct {
	store *store.Store

	mu sync.Mutex

	// providers is the picture the engine last published. It is kept when
	// the engine goes away, so a picker isn't empty while one restarts.
	providers     []Provider
	publishedJSON []byte
	published     bool

	// changed is closed, and made again, whenever what models.watch shows
	// has changed.
	changed chan struct{}

	// serving is the engine's open call, which carries requests to it.
	serving *serving

	// attempts has every request the engine hasn't answered, and every
	// sign-in an owner may still come back to.
	attempts map[string]*attempt
}

func New(s *store.Store) *Models {
	return &Models{store: s, changed: make(chan struct{}), attempts: map[string]*attempt{}}
}

// Provider is one provider as the engine published it. Configured says it
// can be called now. Agent says another program's agent answers for it and
// keeps its own sign-in, so SignIn is empty.
type Provider struct {
	ID         string    `json:"id"`
	Name       string    `json:"name"`
	Agent      bool      `json:"agent,omitzero"`
	Configured bool      `json:"configured"`
	SignIn     []SignIn  `json:"sign_in"`
	Accounts   []Account `json:"accounts"`
	Limits     *Limits   `json:"limits,omitzero"`
	Models     []Model   `json:"models"`
}

// SignIn is one way to sign in to a provider: the method accounts.login
// takes, and what to call it.
type SignIn struct {
	Method       string `json:"method"`
	Name         string `json:"name"`
	Subscription bool   `json:"subscription,omitzero"`
}

// Account is one of a provider's accounts, without what it signs in with.
type Account struct {
	ID     string `json:"id"`
	Label  string `json:"label"`
	Method string `json:"method"`
	Active bool   `json:"active,omitzero"`
}

// Limits are a subscription's windows as the provider last reported them.
type Limits struct {
	Plan       string   `json:"plan,omitzero"`
	Windows    []Window `json:"windows"`
	ObservedAt int64    `json:"observed_at"`
}

type Window struct {
	ID            string  `json:"id"`
	Label         string  `json:"label"`
	UsedPercent   float64 `json:"used_percent"`
	ResetsAt      int64   `json:"resets_at,omitzero"`
	WindowMinutes int     `json:"window_minutes,omitzero"`
}

// Model is one model a provider offers. Thinking lists the levels it takes,
// and is empty for a model that doesn't think.
type Model struct {
	ID            string           `json:"id"`
	Name          string           `json:"name"`
	ContextWindow int              `json:"context_window"`
	MaxTokens     int              `json:"max_tokens"`
	Images        bool             `json:"images,omitzero"`
	Thinking      []store.Thinking `json:"thinking,omitzero"`
	Status        string           `json:"status,omitzero"`
}

// View is everything a model picker shows. Connected says an engine is
// there to answer requests; without one the providers are the last it
// published.
type View struct {
	api.Object

	Connected bool            `json:"connected"`
	Providers []Provider      `json:"providers"`
	Default   store.Default   `json:"default"`
	Listings  []store.Listing `json:"listings"`
}

type setDefaultParams struct {
	api.Object

	Model    *store.Model   `json:"model,omitzero"`
	Thinking store.Thinking `json:"thinking,omitzero"`
}

type defaultResult struct {
	api.Object

	store.Default
}

type setListingParams struct {
	api.Object

	Model   store.Model `json:"model"`
	Hidden  *bool       `json:"hidden,omitzero"`
	Starred *bool       `json:"starred,omitzero"`
}

func (m *Models) Methods() []api.Method {
	return []api.Method{
		api.Define("models.list", "Read every provider once: whether it is configured, how to sign in to it, its accounts without their secrets, its subscription limits when it reported them, and its models, with connected, which says an engine is there, and the owner's choices: default, and listings, the models starred or hidden. Read it when a picker or sign-in opens; models.watch says when what it shows outside one has changed.", m.list),
		api.Stream("models.watch", "Follow what a client needs before it opens a picker: connected, which says an engine is there (without one, every models.refresh and accounts call is refused), the owner's default model and thinking level, and up to 20 of the providers that can answer now or have accounts, each with whether it is configured, up to 10 of its accounts without their secrets and its subscription limits when it reported them, but not its models; names and labels are cut at 120 bytes. The call stays open and sends all of it again whenever any of it has changed; replace what you hold. Read every provider with its models, how to sign in, and the owner's listings with models.list, when a picker or a sign-in opens. Cancel the request to stop.", m.watch),
		api.Define("models.set_default", "Choose what a chat that names no model of its own is answered with: the model, by its provider and its ID there, the thinking level, or both. What is left out stays as it was. It applies from the next run claimed; a chat with a model or thinking level of its own keeps it. A model the engine doesn't offer is refused. Answers with the default as it is now. Until a model is chosen here, a chat without one has none, and its run fails saying so.", m.setDefault),
		api.Define("models.set_listing", "Hide a model from the picker, star it, or undo either: give hidden, starred or both as true or false. What is left out stays as it was.", m.setListing),
		api.Define("models.refresh", "Have the engine download the model catalog again. Answers once it has, and models.watch then carries what changed.", m.refresh),
		api.Stream("accounts.login", "Sign in to a provider, with one of the methods its sign_in lists. The caller makes the ID. The call sends each step of the sign-in: open, a URL to open in a browser, with a code to enter there when there is one; paste, something to send back with accounts.answer, which is secret when it says so; choose, options to pick one of with accounts.answer; waiting, nothing to do yet; then done or failed, after which it answers. browser says where the browser is: host when it is on the server's machine, elsewhere otherwise, which makes the provider give a code or a page to copy from instead of calling back to the server. The sign-in belongs to the ID, not to this call: when the call is canceled or its connection drops, as when a phone suspends the app behind its browser, the sign-in goes on, and calling again with the same ID sends every step so far and follows it from there. A sign-in nobody follows is kept ten minutes, then canceled. accounts.cancel ends one at once.", m.login),
		api.Define("accounts.answer", "Answer the latest paste or choose step of a sign-in: with the text, or the ID of the option chosen. What is sent goes to the engine and is never given back by any method.", m.answer),
		api.Define("accounts.cancel", "End a sign-in that hasn't finished. Its accounts.login calls get the step failed.", m.cancel),
		api.Define("accounts.select", "Make one of a provider's accounts the one new runs use.", m.selectAccount),
		api.Define("accounts.rename", "Give one of a provider's accounts another label.", m.renameAccount),
		api.Define("accounts.remove", "Sign out of one of a provider's accounts: what it signed in with is deleted.", m.removeAccount),
		api.Stream("engine.serve", "Take the owner's requests, for as long as the call is open: one call per engine, opened after engine.hello, and the latest one opened is the one that gets them. Each event is a request: its id, its action, and what the action needs. models.refresh downloads the catalog again. accounts.select, accounts.rename and accounts.remove name a provider and an account, and rename a label. accounts.login starts a sign-in under its id, with the provider, the method, a label when the owner gave one and where the browser is; show its steps with engine.step. accounts.answer carries a value for the sign-in named by login, and accounts.cancel ends that sign-in. Answer every request with engine.reply. When this call ends, every request still open fails.", m.serve),
		api.Define("engine.reply", "Answer a request that engine.serve brought, by its id: done, or failed when an error is given. Replying to a sign-in ends it, as done or as failed with the error.", m.reply),
		api.Define("engine.step", "Show the next step of a sign-in, by the id its request came with: open, paste, choose or waiting. Every accounts.login call following the sign-in gets it, and one that follows later gets every step so far.", m.step),
		api.Define("engine.publish", "Say which providers there are, each with its sign-in methods, its accounts, its limits and its models, replacing what was published before. Publish after connecting and whenever any of it changes. No secret belongs in it: the server gives it to every client.", m.publish),
		api.Define("blobs.read", "Read a value the engine keeps in the server's store, by its name, with the version of it this is. A name nothing was written under answers with neither. Only the engine reads a blob: this is where a provider's accounts rest, and no method gives one to the owner or to a client.", m.readBlob),
		api.Define("blobs.write", "Keep a value in the server's store under a name, replacing what was there, or remove it when no value is given. The server never reads a value. expect is the version that was read, or absent for a name that must hold nothing yet: when the blob is no longer that, the write is refused as a conflict and changes nothing, so a writer that read, decided and wrote can't undo another's write. Without expect the write always happens. Answers with the new value's version.", m.writeBlob),
	}
}

func (m *Models) list(ctx context.Context, _ api.Owner, _ api.None) (View, error) {
	view, _, err := m.view(ctx)

	return view, err
}

// Glance is what a client needs before it opens a picker: whether an engine
// is there, the owner's default, and the providers that can answer or have
// accounts, without their models. models.list has the rest.
type Glance struct {
	api.Object

	Connected bool          `json:"connected"`
	Default   store.Default `json:"default"`
	Providers []Signed      `json:"providers"`
}

// Signed is a provider as a glance shows it.
type Signed struct {
	ID         string    `json:"id"`
	Name       string    `json:"name"`
	Agent      bool      `json:"agent,omitzero"`
	Configured bool      `json:"configured"`
	Accounts   []Account `json:"accounts"`
	Limits     *Limits   `json:"limits,omitzero"`
}

// What a glance holds at most, so it stays small whatever an engine
// publishes: providers, accounts and limit windows of each, and the bytes of
// any one name, label or ID in it. models.list has them all.
const (
	glanceProviders = 20
	glanceAccounts  = 10
	glanceWindows   = 8
	glanceText      = 120
)

func glance(view View) Glance {
	seen := Glance{Connected: view.Connected, Default: view.Default, Providers: []Signed{}}

	for _, provider := range view.Providers {
		if len(seen.Providers) == glanceProviders {
			break
		}

		if !provider.Configured && len(provider.Accounts) == 0 {
			continue
		}

		signed := Signed{ID: short(provider.ID), Name: short(provider.Name), Agent: provider.Agent, Configured: provider.Configured, Accounts: []Account{}}

		for _, account := range provider.Accounts[:min(len(provider.Accounts), glanceAccounts)] {
			signed.Accounts = append(signed.Accounts, Account{ID: short(account.ID), Label: short(account.Label), Method: short(account.Method), Active: account.Active})
		}

		if limits := provider.Limits; limits != nil {
			kept := &Limits{Plan: short(limits.Plan), ObservedAt: limits.ObservedAt, Windows: []Window{}}

			for _, window := range limits.Windows[:min(len(limits.Windows), glanceWindows)] {
				window.ID, window.Label = short(window.ID), short(window.Label)
				kept.Windows = append(kept.Windows, window)
			}

			signed.Limits = kept
		}

		seen.Providers = append(seen.Providers, signed)
	}

	return seen
}

// short cuts text on a character boundary so that, written as a JSON
// string, it takes at most glanceText bytes.
func short(text string) string {
	written := 0

	for at, r := range text {
		size := utf8.RuneLen(r)

		switch {
		case r == utf8.RuneError || r < 0x20:
			size = 6
		case r == '"' || r == '\\':
			size = 2
		}

		if written += size; written > glanceText {
			return text[:at]
		}
	}

	return text
}

func (m *Models) watch(ctx context.Context, _ api.Owner, _ api.None, emit func(Glance) error) (api.None, error) {
	var last []byte

	for {
		view, changed, err := m.view(ctx)
		if err != nil {
			return api.None{}, err
		}

		seen := glance(view)

		encoded, err := json.Marshal(seen)
		if err != nil {
			return api.None{}, err
		}

		// The catalog or a listing changing changes nothing a glance shows.
		if !bytes.Equal(encoded, last) {
			if err := emit(seen); err != nil {
				return api.None{}, err
			}

			last = encoded
		}

		select {
		case <-changed:
		case <-ctx.Done():
			return api.None{}, ctx.Err()
		}
	}
}

// view reads what models.watch shows now, and the channel that closes when
// it has changed.
func (m *Models) view(ctx context.Context) (View, <-chan struct{}, error) {
	m.mu.Lock()
	view := View{Connected: m.serving != nil, Providers: append([]Provider{}, m.providers...), Listings: []store.Listing{}}
	changed := m.changed
	m.mu.Unlock()

	err := m.store.Read(ctx, func(from *store.Snapshot) error {
		var err error

		if view.Default, err = store.GetDefault(ctx, from); err != nil {
			return err
		}

		listings, err := store.GetListings(ctx, from)
		view.Listings = append(view.Listings, listings...)

		return err
	})

	return view, changed, err
}

// wake tells every models.watch that what it shows has changed. The caller
// holds m.mu.
func (m *Models) wake() {
	close(m.changed)
	m.changed = make(chan struct{})
}

// Check refuses a model the engine doesn't offer. Before any engine has
// published, nothing is known and every model is taken.
func (m *Models) Check(model store.Model) error {
	if model.Provider == "" || model.ID == "" {
		return &api.Error{Code: api.CodeBadRequest, Message: "a model takes a provider and an id"}
	}

	m.mu.Lock()
	defer m.mu.Unlock()

	if !m.published {
		return nil
	}

	for _, provider := range m.providers {
		if provider.ID == model.Provider && slices.ContainsFunc(provider.Models, func(offered Model) bool { return offered.ID == model.ID }) {
			return nil
		}
	}

	return &api.Error{Code: api.CodeBadRequest, Message: fmt.Sprintf("the engine offers no model %s of the provider %s; models.list names the ones it does", model.ID, model.Provider)}
}

func (m *Models) setDefault(ctx context.Context, _ api.Owner, p setDefaultParams) (defaultResult, error) {
	if p.Model == nil && p.Thinking == "" {
		return defaultResult{}, &api.Error{Code: api.CodeBadRequest, Message: "models.set_default: give a model or a thinking level to choose"}
	}

	if p.Model != nil {
		if err := m.Check(*p.Model); err != nil {
			return defaultResult{}, err
		}
	}

	var chosen store.Default

	err := m.store.Write(ctx, func(tx *store.Tx) error {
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
	})
	if err != nil {
		return defaultResult{}, err
	}

	m.mu.Lock()
	m.wake()
	m.mu.Unlock()

	return defaultResult{Default: chosen}, nil
}

func (m *Models) setListing(ctx context.Context, _ api.Owner, p setListingParams) (api.None, error) {
	if p.Hidden == nil && p.Starred == nil {
		return api.None{}, &api.Error{Code: api.CodeBadRequest, Message: "models.set_listing: give hidden or starred to change"}
	}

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
