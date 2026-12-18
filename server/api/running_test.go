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
			// The connection recovers a call's panic, as this does.
			defer func() { _ = recover() }()
			_, _ = registry.Call(t.Context(), api.Owner{}, "test.panic", nil, nil)
		}()
	}

	if running := registry.Running(); len(running) != 0 {
		t.Errorf("after two calls that panicked the registry counts %v running; the count has to come down however a call returns, with a defer in methodCore.call in api/api.go", running)
	}
}
