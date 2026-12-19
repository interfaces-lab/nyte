package models

import (
	"context"
	"fmt"
	"slices"

	"github.com/google/jsonschema-go/jsonschema"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/store"
)

// Wire is the wire format a custom provider speaks.
type Wire string

// JSONSchema returns the JSON Schema the API checks a Wire against.
func (Wire) JSONSchema() *jsonschema.Schema {
	return &jsonschema.Schema{Type: "string", Enum: []any{"openai-completions", "openai-responses", "anthropic-messages"}}
}

type (
	offeredParams struct {
		api.Object
		Provider string `json:"provider"`
	}
	offeredResult struct {
		api.Object
		Models []Model `json:"models"`
	}
	probeParams struct {
		api.Object
		Provider string `json:"provider,omitzero"`
		Address  string `json:"address,omitzero"`
		API      Wire   `json:"api,omitzero"`
		Key      string `json:"key,omitzero"`
	}
	probeResult struct {
		api.Object
		Models []string `json:"models"`
	}
	addProviderParams struct {
		api.Object
		Name    string   `json:"name"`
		Address string   `json:"address"`
		API     Wire     `json:"api"`
		Key     string   `json:"key,omitzero"`
		Models  []string `json:"models"`
	}
	addProviderResult struct {
		api.Object
		Provider string `json:"provider"`
		File     string `json:"file"`
	}
	setListingsParams struct {
		api.Object
		Listings []setListingParams `json:"listings"`
	}
	setEnabledParams struct {
		api.Object
		Provider string `json:"provider"`
		Enabled  bool   `json:"enabled"`
	}
)

// answered turns call, an engine callback, into an owner method whose
// failures are what [EngineError] makes of them.
func answered[P, R any](call func(context.Context, P, func(api.None) error) (R, error)) func(context.Context, api.Owner, P) (R, error) {
	return func(ctx context.Context, _ api.Owner, p P) (R, error) {
		answer, err := call(ctx, p, nil)
		return answer, EngineError(err)
	}
}

func (m *Models) setListings(ctx context.Context, _ api.Owner, p setListingsParams) (api.None, error) {
	err := m.store.Write(ctx, func(tx *store.Tx) error {
		listings, err := store.GetListings(ctx, tx)
		if err != nil {
			return err
		}
		for _, change := range p.Listings {
			at := slices.IndexFunc(listings, func(listed store.Listing) bool { return listed.Model == change.Model })
			if at < 0 {
				listings, at = append(listings, store.Listing{Model: change.Model}), len(listings)
			}
			if change.Hidden != nil {
				listings[at].Hidden = *change.Hidden
			}
			if change.Starred != nil {
				listings[at].Starred = *change.Starred
			}
			if !listings[at].Hidden && !listings[at].Starred {
				listings = slices.Delete(listings, at, at+1)
			}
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

func (m *Models) setEnabled(ctx context.Context, _ api.Owner, p setEnabledParams) (api.None, error) {
	var switchable []string
	m.mu.Lock()
	for _, provider := range m.providers {
		if provider.Kind == KindHarness || provider.Kind == KindACP {
			switchable = append(switchable, provider.ID)
		}
	}
	m.mu.Unlock()
	if !slices.Contains(switchable, p.Provider) {
		return api.None{}, &api.Error{Code: api.CodeBadRequest, Message: fmt.Sprintf("no harness or ACP agent %s is listed; those listed are %s", p.Provider, named(switchable))}
	}

	err := m.store.Write(ctx, func(tx *store.Tx) error {
		disabled, err := store.GetDisabled(ctx, tx)
		if err != nil {
			return err
		}
		disabled = slices.DeleteFunc(disabled, func(id string) bool { return id == p.Provider })
		if !p.Enabled {
			disabled = append(disabled, p.Provider)
		}
		return store.PutDisabled(ctx, tx, disabled)
	})
	if err != nil {
		return api.None{}, err
	}

	m.mu.Lock()
	m.wake()
	m.mu.Unlock()
	return api.None{}, nil
}
