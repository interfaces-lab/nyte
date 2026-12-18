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

func TestTwoRegistriesOfOneMethodCountTheirOwnCalls(t *testing.T) {
	t.Parallel()

	entered, release := make(chan struct{}), make(chan struct{})
	shared := api.Define("test.wait", "Wait.", func(context.Context, api.Owner, api.None) (api.None, error) {
		entered <- struct{}{}
		<-release
		return api.None{}, nil
	})
	a, b := api.NewRegistry(shared), api.NewRegistry(shared)

	done := make(chan struct{})
	go func() {
		defer close(done)
		_, _ = a.Call(t.Context(), api.Owner{}, "test.wait", nil, nil)
	}()
	<-entered
	inA, inB := a.Running()["test.wait"], b.Running()["test.wait"]
	close(release)
	<-done

	if inA != 1 || inB != 0 {
		t.Errorf("with a call in progress on one registry, it counts %d running and another of the same method %d; want 1 and 0: each Registry counts its own calls, in registeredMethod in api/api.go", inA, inB)
	}
}
