// Package models keeps the catalog of providers the engine publishes, with
// their accounts and the models they offer, and the owner's choices among
// them: the default model, the models starred or hidden, and the agents
// switched off. It runs sign-ins and other provider calls through the engine,
// and checks the model a chat names. It also keeps the engine's blobs.
package models

import (
	"bytes"
	"context"
	"encoding/json/jsontext"
	"encoding/json/v2"
	"fmt"
	"slices"
	"strings"
	"sync"

	"github.com/google/jsonschema-go/jsonschema"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/store"
)

// Models is the service that keeps the provider catalog and the owner's
// choices among its models.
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

// New returns the service. It keeps the owner's choices in s.
func New(s *store.Store) *Models {
	service := api.NewService[api.Engine]("models", "What the engine does when the owner asks about models and accounts. The owner's call of the same name brings each one to the latest engine connection that serves models. When none does, models.watch says connected is false and those calls fail. Publish what a call changed with engine.publish before answering it.")
	e := engine{
		service: service,
		refresh: api.DefineCallback[api.None, api.None](service, "models.refresh", "Download the model catalog again."),
		choose:  api.DefineCallback[accountParams, api.None](service, "accounts.select", "Make one of a provider's accounts the one new runs use."),
		rename:  api.DefineCallback[renameParams, api.None](service, "accounts.rename", "Give one of a provider's accounts another label."),
		remove:  api.DefineCallback[accountParams, api.None](service, "accounts.remove", "Sign out of one of a provider's accounts, deleting what it signed in with."),
		login:   api.StreamCallback[loginParams, Step, api.None](service, "accounts.login", "Sign in to a provider with one of the methods its sign_in lists, under the ID the owner made. Send each step as an event. open carries a URL to open, with a code to enter there when there is one. paste asks for something the owner sends back with accounts.answer, and says when it is secret. choose offers options to pick one of. waiting means there is nothing to do yet. Answer once signed in, or fail with the reason. browser is host when the owner's browser is on the server's machine, and elsewhere otherwise. The server cancels the call when the owner cancels the sign-in, or when nobody has followed it for ten minutes."),
		answer:  api.DefineCallback[answerParams, api.None](service, "accounts.answer", "Take the owner's answer to the latest paste or choose step of the sign-in with this ID: the text, or the ID of the option chosen. Refuse it when that sign-in isn't waiting for an answer."),
	}
	// No owner method calls these three. They stay defined because the
	// engine serves them.
	api.DefineCallback[offeredParams, offeredResult](service, "models.offered", "Answer with every model a provider lists once it is signed in, as engine.publish would list them, whether it is signed in or not. Refuse a provider there isn't.")
	api.DefineCallback[probeParams, probeResult](service, "models.probe", "Read a provider's own list of models. Name a provider in the catalog by its ID, and the list is read at the address its models are called at, with the key given or else the one it is signed in with. For a provider that isn't in the catalog, give the address, the wire format and a key when it needs one. A key may name an environment variable as $NAME. Answer with the IDs it lists. Fail with the reason when it refuses the key or can't be read.")
	api.DefineCallback[addProviderParams, addProviderResult](service, "models.add_provider", "Add a provider that isn't in the catalog to the owner's models.json, under an ID made from its name, and publish it before answering. Answer with that ID and the file's path. Refuse a name whose ID another provider or agent has.")
	return &Models{store: s, changed: make(chan struct{}), engine: e, signIns: NewSignIns("accounts.login")}
}

// Mode is a switch a model offers, such as fast.
type Mode string

// JSONSchema returns the JSON Schema the API checks a Mode against.
func (Mode) JSONSchema() *jsonschema.Schema {
	return &jsonschema.Schema{Type: "string", Enum: []any{"fast", "daybreak"}}
}

// Kind says which engine does a provider's turns.
type Kind string

const (
	// KindAPI is a provider whose models Nyte calls itself, running the
	// agent's loop.
	KindAPI Kind = "api"
	// KindHarness is an agent on this machine that runs its own loop, which
	// Nyte drives through the agent's SDK.
	KindHarness Kind = "harness"
	// KindACP is a CLI agent Nyte talks to over the Agent Client Protocol.
	KindACP Kind = "acp"
)

// JSONSchema returns the JSON Schema the API checks a Kind against.
func (Kind) JSONSchema() *jsonschema.Schema {
	return &jsonschema.Schema{Type: "string", Enum: []any{KindAPI, KindHarness, KindACP}}
}

type (
	// Provider is a provider the engine publishes: the ways to sign in to it,
	// its accounts, its limits and the models it offers.
	Provider struct {
		// ID names the provider in a [store.Model].
		ID string `json:"id"`
		// Name is what a client calls the provider.
		Name string `json:"name"`
		// Kind is absent only on the scripted provider a test engine publishes.
		Kind Kind `json:"kind,omitzero"`
		// Configured says the provider can do turns, such as when it is
		// signed in.
		Configured bool      `json:"configured"`
		SignIn     []SignIn  `json:"sign_in"`
		Accounts   []Account `json:"accounts"`
		// Limits is nil until the provider reports its subscription limits.
		Limits *Limits `json:"limits,omitzero"`
		Models []Model `json:"models"`
		// Offers is how many models a provider lists once it is signed in.
		Offers int `json:"offers,omitzero"`
	}
	// SignIn is a way to sign in to a provider, named by its method.
	SignIn struct {
		// Method is what accounts.login names to sign in this way.
		Method string `json:"method"`
		// Name is what a client calls this way to sign in.
		Name string `json:"name"`
		// Subscription says the sign-in uses a subscription rather than an
		// API key.
		Subscription bool `json:"subscription,omitzero"`
	}
	// Account is an account signed in to a provider, without its secret.
	// Active marks the one new runs use.
	Account struct {
		ID     string `json:"id"`
		Label  string `json:"label"`
		Method string `json:"method"`
		Active bool   `json:"active,omitzero"`
	}
	// Limits are a provider's subscription limits, as it last reported them.
	Limits struct {
		// Plan names the subscription, when the provider says.
		Plan    string   `json:"plan,omitzero"`
		Windows []Window `json:"windows"`
		// ObservedAt is when the engine read them, in milliseconds since
		// 1970.
		ObservedAt int64 `json:"observed_at"`
	}
	// Window is one limit of a subscription, such as five hours of use, and
	// how much of it is used.
	Window struct {
		ID    string `json:"id"`
		Label string `json:"label"`
		// UsedPercent is how much of the limit is used, from 0 to 100.
		UsedPercent float64 `json:"used_percent"`
		// ResetsAt is when the limit starts over, in milliseconds since
		// 1970, when the provider says.
		ResetsAt int64 `json:"resets_at,omitzero"`
		// WindowMinutes is how long the window lasts, when the provider
		// says.
		WindowMinutes int `json:"window_minutes,omitzero"`
	}
	// Model is a model a provider offers, with what it supports and what it
	// costs.
	Model struct {
		ID   string `json:"id"`
		Name string `json:"name"`
		// ContextWindow is how many tokens the model takes in, in all.
		ContextWindow int `json:"context_window,omitzero"`
		// MaxTokens is the most tokens the model writes in one answer.
		MaxTokens int `json:"max_tokens,omitzero"`
		// Images says the model can see images.
		Images bool `json:"images,omitzero"`
		// Thinking lists the thinking levels the model offers.
		Thinking        []store.Thinking `json:"thinking,omitzero"`
		DefaultThinking store.Thinking   `json:"default_thinking,omitzero"`
		Modes           []Mode           `json:"modes,omitzero" jsonschema:"switches the model offers; it runs with some on under its ID and theirs, in this order, such as opus-fast or opus-fast-daybreak"`
		// Steer says whether the model takes a message while a turn runs.
		// Only false says it doesn't.
		Steer *bool `json:"steer,omitzero"`
		Cost  *Cost `json:"cost,omitzero"`
		// Status marks a model a chat isn't given by default, such as
		// deprecated or beta.
		Status string `json:"status,omitzero"`
	}
	// Cost is what a model charges, in dollars per million tokens.
	Cost struct {
		Input      float64 `json:"input"`
		Output     float64 `json:"output"`
		CacheRead  float64 `json:"cache_read"`
		CacheWrite float64 `json:"cache_write"`
		// Tiers are what longer requests cost instead.
		Tiers []CostTier `json:"tiers,omitzero"`
	}
	// CostTier is what a model charges once a request takes in more than
	// InputTokensAbove tokens.
	CostTier struct {
		InputTokensAbove int     `json:"input_tokens_above"`
		Input            float64 `json:"input"`
		Output           float64 `json:"output"`
		CacheRead        float64 `json:"cache_read"`
		CacheWrite       float64 `json:"cache_write"`
	}
	// Problem is a provider the engine refused, or one it couldn't load, and why.
	Problem struct {
		// Provider is the provider's ID, when it has one.
		Provider string `json:"provider,omitzero"`
		Message  string `json:"message"`
	}
	// View is the catalog with the owner's choices, as models.watch sends it.
	View struct {
		api.Object
		// Connected says an engine serves models now.
		Connected bool       `json:"connected"`
		Providers []Provider `json:"providers"`
		Problems  []Problem  `json:"problems,omitzero"`
		// Default is what a chat that names no model is answered with, as
		// [Models.Starting] decides.
		Default store.Default `json:"default"`
		// Listings are the models the owner starred or hid.
		Listings []store.Listing `json:"listings"`
		// Disabled is the IDs of the harnesses and ACP agents the owner switched off.
		Disabled []string `json:"disabled"`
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

const (
	idLimit    = 256
	namedLimit = 20
)

const publishedSetting = "published"

// Restore brings back the providers the engine last published in full, so
// the owner has their models before an engine has connected.
func (m *Models) Restore(ctx context.Context) error {
	return m.store.Read(ctx, func(from *store.Snapshot) error {
		providers, err := store.Setting[[]Provider](ctx, from, publishedSetting)
		if err != nil {
			return err
		}
		// A list published before a model carried its modes also listed each
		// set of them as a model of its own, such as opus-fast. The model
		// that runs it with its modes on answers for it now.
		for i, provider := range providers {
			var kept []Model
			for _, model := range provider.Models {
				if !slices.ContainsFunc(provider.Models, func(other Model) bool { return other.ID != model.ID && other.runs(model.ID) }) {
					kept = append(kept, model)
				}
			}
			providers[i].Models = kept
		}
		m.mu.Lock()
		defer m.mu.Unlock()
		m.providers, m.remembered = providers, providers
		return nil
	})
}

// Methods returns the API methods the service serves.
func (m *Models) Methods() []api.Method {
	return []api.Method{
		api.Stream("models.watch", "Follow every provider and the owner's choices among their models. Each provider comes with its kind, which says the engine that does its turns, whether it is configured, how to sign in to it, its accounts without their secrets, its subscription limits when it reported them, and its models. connected says an engine is there. Without one, models.refresh and the accounts calls fail. problems lists the providers the engine refused, and why. The owner's choices are default, listings, which holds the models starred or hidden, and disabled, which holds the harnesses and ACP agents switched off. default is what a chat that names no model is answered with now. It is the model chosen with models.set_default while a provider offers it. Otherwise it is the first model listed that isn't hidden, deprecated, in beta or of a provider switched off, with an API provider's before a harness's and a harness's before an ACP agent's. It names no model only when no provider has one. Before an engine has published, the providers are the ones last published in full. The first event holds all of it, and the call sends all of it again whenever any of it changes. Each event replaces what you hold. Cancel the request to stop.", m.watch, api.Repeatable),
		api.Define("models.set_default", "Choose what a chat that names no model of its own is answered with: the model, by its provider and its ID there, the thinking level, or both. What is left out stays as it was. It applies from the next run claimed. A chat with a model or thinking level of its own keeps it. A model the engine doesn't offer is refused. Answers with the choice as it is now. Until a model is chosen here, or while no provider offers the one chosen, a chat without one is answered with the default models.watch names.", m.setDefault),
		api.Define("models.set_listing", "Hide a model from the picker, star it, or undo either: give hidden, starred or both as true or false. What is left out stays as it was.", m.setListing),
		api.Define("models.set_enabled", "Switch a harness or an ACP agent on or off, by its provider ID. One that is off is listed in disabled, and a chat that names no model isn't answered with one of its models. A chat with one of its models keeps it. Each starts on. An API provider, which is on while it is signed in, is refused, and so is a provider that isn't listed.", m.setEnabled),
		api.Define("models.set_listings", "Change the listings of many models at once, each as models.set_listing changes one: hidden, starred or both as true or false, and what is left out stays as it was. Later entries for the same model win.", m.setListings),
		api.Define("models.refresh", "Have the engine download the model catalog again, and have each harness and ACP agent list its models again. Answers once it has, with the models listed now that weren't before, in added, and those no longer listed, in removed, each by its provider, its ID there and its name. Both are empty when nothing changed. models.watch then carries the whole of it.", m.refresh),
		api.Stream("accounts.login", "Sign in to a provider, with one of the methods its sign_in lists. The caller makes the ID. The call sends each step of the sign-in. open carries a URL to open in a browser, with a code to enter there when there is one. paste asks for something to send back with accounts.answer, and says when it is secret. choose offers options to pick one of with accounts.answer. waiting means there is nothing to do yet. The last step is done or failed, and then the call answers. browser says where the browser is: host when it is on the server's machine, or elsewhere. With elsewhere, the provider gives a code or a page to copy from instead of calling back to the server. The sign-in belongs to the ID, not to this call. When the call is cancelled or its connection drops, as when a phone suspends the app behind its browser, the sign-in goes on. Calling again with the same ID sends every step so far and follows it from there. A sign-in nobody follows is kept for ten minutes, then cancelled. accounts.cancel ends one at once.", m.login, api.Repeatable),
		api.Define("accounts.answer", "Answer the latest paste or choose step of a sign-in: with the text, or the ID of the option chosen. What is sent goes to the engine and is never given back by any method.", m.answer),
		api.Define("accounts.cancel", "End a sign-in that hasn't finished. Its accounts.login calls get the step failed.", m.cancel),
		api.Define("accounts.select", "Make one of a provider's accounts the one new runs use.", answered(m.engine.choose.Call)),
		api.Define("accounts.rename", "Give one of a provider's accounts another label.", answered(m.engine.rename.Call)),
		api.Define("accounts.remove", "Sign out of one of a provider's accounts: what it signed in with is deleted.", answered(m.engine.remove.Call)),
		m.engine.service.Method(),
		api.Define("engine.publish", "Say which providers there are, each with its kind, its sign-in methods, its accounts, its limits and its models, replacing what was published before. A provider has one ID and one kind, so an ID named twice is refused. List a model only when a turn with it can be done. The server answers a chat that names no model with the first one listed that has no status. problems names the providers the engine refused, such as one in the owner's models.json that takes the ID of an agent, and why. pending names the kinds the engine is still looking for, as when an agent on this machine hasn't answered yet. The server goes on listing the providers of those kinds as they were last published in full, so the owner isn't left without a model while the engine starts. A publication with nothing pending is kept, and a server that starts again lists it until an engine publishes. Publish after connecting and whenever any of it changes. No secret belongs in it, because the server gives it to every client.", m.publish),
		api.Define("blobs.read", "Read a value the engine keeps in the server's store, by its name, with the version of it this is. A name nothing was written under answers with neither. Only the engine reads a blob. This is where a provider's accounts rest, and no method gives one to the owner or to a client.", m.readBlob),
		api.Define("blobs.write", "Keep a value in the server's store under a name, replacing what was there, or remove it when no value is given. The server never reads a value. expect is the version that was read, or the word absent for a name that must hold nothing yet. When the blob is no longer that, the write is refused as a conflict and changes nothing, so a writer that read, decided and wrote can't undo another's write. Without expect the write always happens. Answers with the new value's version.", m.writeBlob),
	}
}

// view reads the catalog and the owner's choices as models.watch sends them.
func (m *Models) view(ctx context.Context) (View, error) {
	connected, _ := m.engine.service.Served()
	m.mu.Lock()
	providers, problems := m.providers, m.problems
	m.mu.Unlock()

	view := View{Connected: connected, Providers: providers, Problems: problems}
	err := m.store.Read(ctx, func(from *store.Snapshot) error {
		var err error
		if view.Default, err = store.GetDefault(ctx, from); err != nil {
			return err
		}
		if view.Listings, err = store.GetListings(ctx, from); err != nil {
			return err
		}
		view.Disabled, err = store.GetDisabled(ctx, from)
		return err
	})
	view.Default = m.Starting(view.Default, view.Listings, view.Disabled)
	return view, err
}

type (
	refreshResult struct {
		api.Object
		Added   []listedModel `json:"added"`
		Removed []listedModel `json:"removed"`
	}
	listedModel struct {
		store.Model
		Name string `json:"name"`
	}
)

// refresh has the engine read the catalog again, which it publishes before
// it answers, and answers with the models that publication added and removed.
func (m *Models) refresh(ctx context.Context, _ api.Owner, p api.None) (refreshResult, error) {
	before := m.listed()
	if _, err := m.engine.refresh.Call(ctx, p, nil); err != nil {
		return refreshResult{}, EngineError(err)
	}
	after := m.listed()
	return refreshResult{Added: missing(after, before), Removed: missing(before, after)}, nil
}

// listed returns every model the published providers list, in their order.
func (m *Models) listed() []listedModel {
	m.mu.Lock()
	defer m.mu.Unlock()
	var listed []listedModel
	for _, provider := range m.providers {
		for _, offered := range provider.Models {
			listed = append(listed, listedModel{Provider: provider.ID, ID: offered.ID, Name: offered.Name})
		}
	}
	return listed
}

// missing returns the models of from that aren't in in.
func missing(from, in []listedModel) []listedModel {
	kept := map[store.Model]bool{}
	for _, model := range in {
		kept[model.Model] = true
	}
	return slices.DeleteFunc(slices.Clone(from), func(model listedModel) bool { return kept[model.Model] })
}

// Starting returns what a chat that names no model is answered with. That is
// chosen, the owner's choice, while a provider offers it. Otherwise it is the
// first model listed that the owner hasn't hidden and that has no status,
// such as deprecated or beta, with an API provider's before a harness's and a
// harness's before an ACP agent's. A provider in disabled is skipped either
// way. When no provider has such a model, Starting returns chosen as it is.
func (m *Models) Starting(chosen store.Default, listings []store.Listing, disabled []string) store.Default {
	m.mu.Lock()
	defer m.mu.Unlock()

	if chosen.Model != nil && m.offers(*chosen.Model) && !slices.Contains(disabled, chosen.Model.Provider) {
		return chosen
	}
	for _, kind := range []Kind{KindAPI, KindHarness, KindACP, ""} {
		for _, provider := range m.providers {
			if provider.Kind != kind || !provider.Configured || slices.Contains(disabled, provider.ID) {
				continue
			}
			for _, offered := range provider.Models {
				model := store.Model{Provider: provider.ID, ID: offered.ID}
				if offered.Status != "" || slices.ContainsFunc(listings, func(listed store.Listing) bool { return listed.Hidden && listed.Model == model }) {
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

// Menu lists the models a chat can be started on now, for a model choosing
// one: those of each provider that can do turns and isn't switched off, as
// provider: id (name), with the modes an ID can add. It leaves out the
// models the owner hid and those with a status, such as deprecated, and names
// as many of a provider's as an error does. It is empty before the engine
// publishes.
func (m *Models) Menu(ctx context.Context) (string, error) {
	view, err := m.view(ctx)
	if err != nil {
		return "", err
	}

	var menu strings.Builder
	example := ""
	for _, provider := range view.Providers {
		if !provider.Configured || slices.Contains(view.Disabled, provider.ID) {
			continue
		}
		var list []string
		for _, offered := range provider.Models {
			hidden := slices.ContainsFunc(view.Listings, func(listed store.Listing) bool {
				return listed.Hidden && listed.Model == store.Model{Provider: provider.ID, ID: offered.ID}
			})
			if hidden || offered.Status != "" {
				continue
			}
			about := []string{offered.Name}
			if example == "" && len(offered.Modes) > 0 {
				example = offered.ID + "-" + string(offered.Modes[0])
			}
			for _, mode := range offered.Modes {
				about = append(about, "-"+string(mode))
			}
			list = append(list, fmt.Sprintf("%s (%s)", offered.ID, strings.Join(about, ", ")))
		}
		if len(list) > 0 {
			fmt.Fprintf(&menu, "\n- %s (%s): %s", provider.ID, provider.Name, named(list))
		}
	}
	if menu.Len() == 0 {
		return "", nil
	}
	intro := "Models on offer, by provider, as id (name). A thinking level is never part of an ID:"
	if example != "" {
		intro = "Models on offer, by provider, as id (name, and the -modes that can follow its ID, such as " + example + "). A thinking level is never part of an ID:"
	}
	return intro + menu.String(), nil
}

// offers reports whether a published provider lists model, or a model whose
// modes it turns on. m.mu is held.
func (m *Models) offers(model store.Model) bool {
	return slices.ContainsFunc(m.providers, func(provider Provider) bool {
		return provider.ID == model.Provider && slices.ContainsFunc(provider.Models, func(offered Model) bool { return offered.runs(model.ID) })
	})
}

// runs reports whether id names m, or m with some of its modes on: its ID
// and theirs, joined by dashes in the order m lists them.
func (m Model) runs(id string) bool {
	if id == m.ID {
		return true
	}
	rest, ok := strings.CutPrefix(id, m.ID+"-")
	if !ok {
		return false
	}
	modes := m.Modes
	for mode := range strings.SplitSeq(rest, "-") {
		at := slices.Index(modes, Mode(mode))
		if at < 0 {
			return false
		}
		modes = modes[at+1:]
	}
	return true
}

// written is how many bytes text takes inside a JSON string.
func written(text string) int {
	quoted, _ := jsontext.AppendQuote(nil, text)
	return len(quoted) - 2
}

func (m *Models) watch(ctx context.Context, _ api.Owner, _ api.None, emit func(View) error) (api.None, error) {
	var last []byte
	for {
		_, engineChanged := m.engine.service.Served()
		m.mu.Lock()
		changed := m.changed
		m.mu.Unlock()

		view, err := m.view(ctx)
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

// wake tells the open models.watch calls that something changed. The caller
// holds m.mu.
func (m *Models) wake() {
	close(m.changed)
	m.changed = make(chan struct{})
}

// Check fails unless model names a provider and a model, each at most 256
// bytes, and, once the engine has published its catalog, a model the provider
// offers. The error then names the providers that offer a model with that ID,
// or else the models the provider does offer.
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
	// A model guesses the provider from what the owner calls the model, so
	// the refusal names the providers that do offer that ID.
	var elsewhere []string
	for _, provider := range m.providers {
		if slices.ContainsFunc(provider.Models, func(offered Model) bool { return offered.runs(model.ID) }) {
			elsewhere = append(elsewhere, provider.ID+"/"+model.ID)
		}
	}
	if len(elsewhere) > 0 {
		return &api.Error{Code: api.CodeBadRequest, Message: fmt.Sprintf("the engine offers no model %s of the provider %s; it is offered as %s", model.ID, model.Provider, named(elsewhere))}
	}

	var ids []string
	at := slices.IndexFunc(m.providers, func(provider Provider) bool { return provider.ID == model.Provider })
	if at < 0 {
		for _, provider := range m.providers {
			if len(provider.Models) > 0 {
				ids = append(ids, provider.ID)
			}
		}
		return &api.Error{Code: api.CodeBadRequest, Message: fmt.Sprintf("the engine has no provider %s; these offer models: %s", model.Provider, named(ids))}
	}
	for _, offered := range m.providers[at].Models {
		ids = append(ids, offered.ID)
	}
	return &api.Error{Code: api.CodeBadRequest, Message: fmt.Sprintf("the engine offers no model %s of the provider %s; it offers %s", model.ID, model.Provider, named(ids))}
}

// named lists the first namedLimit of ids for an error message.
func named(ids []string) string {
	switch {
	case len(ids) == 0:
		return "none"
	case len(ids) > namedLimit:
		return fmt.Sprintf("%s and %d more", strings.Join(ids[:namedLimit], ", "), len(ids)-namedLimit)
	}
	return strings.Join(ids, ", ")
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

func (m *Models) setListing(ctx context.Context, owner api.Owner, p setListingParams) (api.None, error) {
	return m.setListings(ctx, owner, setListingsParams{Listings: []setListingParams{p}})
}
