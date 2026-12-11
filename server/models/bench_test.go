package models

import (
	"context"
	"errors"
	"fmt"
	"path/filepath"
	"testing"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/store"
)

func TestPublishUnchangedDoesNotWakeWatchers(t *testing.T) {
	t.Parallel()

	s, err := store.Open(t.Context(), filepath.Join(t.TempDir(), "nyte.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = s.Close() })
	m := New(s)

	cat := benchCatalog(2, 2)
	if _, err := m.publish(t.Context(), api.Engine{}, publishParams{Providers: cat}); err != nil {
		t.Fatal(err)
	}

	m.mu.Lock()
	ch := m.changed
	m.mu.Unlock()

	// Identical republish must not wake watchers.
	if _, err := m.publish(t.Context(), api.Engine{}, publishParams{Providers: benchCatalog(2, 2)}); err != nil {
		t.Fatal(err)
	}
	select {
	case <-ch:
		t.Fatal("unchanged publish woke watchers")
	default:
	}

	// Changing a nested limit window must wake watchers.
	changed := benchCatalog(2, 2)
	changed[0].Limits.Windows[0].UsedPercent = 99
	if _, err := m.publish(t.Context(), api.Engine{}, publishParams{Providers: changed}); err != nil {
		t.Fatal(err)
	}
	select {
	case <-ch:
	default:
		t.Fatal("changed publish did not wake watchers")
	}
}

func benchCatalog(providers, modelsPerProvider int) []Provider {
	out := make([]Provider, providers)
	for i := range providers {
		ms := make([]Model, modelsPerProvider)
		for j := range modelsPerProvider {
			ms[j] = Model{
				ID:            fmt.Sprintf("model-%02d-%02d", i, j),
				Name:          fmt.Sprintf("Model %d.%d", i, j),
				ContextWindow: 200000,
				MaxTokens:     16384,
				Images:        true,
				Thinking:      []store.Thinking{store.ThinkingLow, store.ThinkingMedium, store.ThinkingHigh},
			}
		}
		out[i] = Provider{
			ID:         fmt.Sprintf("provider-%02d", i),
			Name:       fmt.Sprintf("Provider %d", i),
			Configured: i < 8,
			SignIn:     []SignIn{{Method: "oauth", Name: "Account", Subscription: true}},
			Accounts:   []Account{{ID: "acc-1", Label: "Primary", Method: "oauth", Active: true}},
			Limits: &Limits{
				Plan:       "pro",
				ObservedAt: 1700000000,
				Windows:    []Window{{ID: "5h", Label: "5 hour", UsedPercent: 25.5, WindowMinutes: 300}},
			},
			Models: ms,
		}
	}
	return out
}

func openBenchModels(b *testing.B) *Models {
	b.Helper()
	s, err := store.Open(b.Context(), filepath.Join(b.TempDir(), "nyte.db"))
	if err != nil {
		b.Fatal(err)
	}
	b.Cleanup(func() { _ = s.Close() })

	m := New(s)
	// Seed realistic listings so watch vs list work is realistic.
	for i := range 30 {
		starred := true
		if _, err := m.setListing(b.Context(), api.Owner{}, setListingParams{
			Model:   store.Model{Provider: "provider-00", ID: fmt.Sprintf("model-00-%02d", i)},
			Starred: &starred,
		}); err != nil {
			b.Fatal(err)
		}
	}
	return m
}

func BenchmarkPublishUnchanged(b *testing.B) {
	m := openBenchModels(b)
	catalog := benchCatalog(15, 15)
	ctx := b.Context()
	if _, err := m.publish(ctx, api.Engine{}, publishParams{Providers: catalog}); err != nil {
		b.Fatal(err)
	}

	b.ReportAllocs()
	for b.Loop() {
		if _, err := m.publish(ctx, api.Engine{}, publishParams{Providers: catalog}); err != nil {
			b.Fatal(err)
		}
	}
}

func BenchmarkPublishChanged(b *testing.B) {
	m := openBenchModels(b)
	a := benchCatalog(15, 15)
	c := benchCatalog(15, 15)
	c[0].Limits.Windows[0].UsedPercent = 50.0
	ctx := b.Context()

	b.ReportAllocs()
	i := 0
	for b.Loop() {
		p := a
		if i&1 == 1 {
			p = c
		}
		i++
		if _, err := m.publish(ctx, api.Engine{}, publishParams{Providers: p}); err != nil {
			b.Fatal(err)
		}
	}
}

func BenchmarkWatchUpdate(b *testing.B) {
	m := openBenchModels(b)
	catalog := benchCatalog(15, 15)
	ctx := b.Context()
	if _, err := m.publish(ctx, api.Engine{}, publishParams{Providers: catalog}); err != nil {
		b.Fatal(err)
	}

	watchCtx, cancel := context.WithCancel(ctx)
	emitted := make(chan struct{}, 1)
	done := make(chan error, 1)
	go func() {
		done <- func() error {
			_, err := m.watch(watchCtx, api.Owner{}, api.None{}, func(Glance) error {
				emitted <- struct{}{}
				return nil
			})
			return err
		}()
	}()
	<-emitted // consume initial snapshot
	b.Cleanup(func() {
		cancel()
		if err := <-done; err != nil && !errors.Is(err, context.Canceled) {
			b.Error(err)
		}
	})

	b.ReportAllocs()
	for b.Loop() {
		m.mu.Lock()
		m.providers[0].Configured = !m.providers[0].Configured
		m.wake()
		m.mu.Unlock()
		<-emitted
	}
}
