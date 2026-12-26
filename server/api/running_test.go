package api_test

import (
	"context"
	"testing"

	"github.com/interfaces-lab/nyte/server/api"
)

func TestAMethodThatPanicsIsntCountedRunningAfter(t *testing.T) {
	t.Parallel()

	registry := api.NewRegistry(api.Define("test.panic", "Panic.", func(context.Context, api.Owner, api.None) (api.None, error) {
		panic("the handler failed")
	}))
	for range 2 {
		func() {
			defer func() { _ = recover() }()
			_, _ = registry.Call(t.Context(), api.Owner{}, "test.panic", nil, nil)
		}()
	}

	if running := registry.Running(); len(running) != 0 {
		t.Errorf("after two calls that panicked the registry counts %v running; the count has to come down however a call returns, with a defer in methodCore.call in api/api.go", running)
	}
}

func TestAHeldRegistryAnswersOnlyTheMethodsLetThrough(t *testing.T) {
	t.Parallel()

	answer := func(context.Context, api.Owner, api.None) (api.None, error) { return api.None{}, nil }
	registry := api.NewRegistry(api.Define("test.early", "Answer early.", answer), api.Define("test.held", "Answer late.", answer))
	ready := make(chan struct{})
	registry.Hold(func(ctx context.Context) error {
		select {
		case <-ready:
			return nil
		case <-ctx.Done():
			return ctx.Err()
		}
	}, "test.early")

	if _, refused := registry.Call(t.Context(), api.Owner{}, "test.early", nil, nil); refused != nil {
		t.Errorf("test.early before the registry is ready = %v, want an answer", refused)
	}

	gone, leave := context.WithCancel(t.Context())
	leave()
	if _, refused := registry.Call(gone, api.Owner{}, "test.held", nil, nil); refused == nil || refused.Code != api.CodeCanceled {
		t.Errorf("test.held for a caller that left = %v, want %s", refused, api.CodeCanceled)
	}

	close(ready)
	if _, refused := registry.Call(t.Context(), api.Owner{}, "test.held", nil, nil); refused != nil {
		t.Errorf("test.held once the registry is ready = %v, want an answer", refused)
	}
}
