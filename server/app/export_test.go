package app

import (
	"context"
	"sync"

	"github.com/interfaces-lab/nyte/server/store"
)

// AwakeWanted exposes awakeWanted for tests in package app_test.
func (a *App) AwakeWanted(ctx context.Context) bool {
	return a.awakeWanted(ctx)
}

// Store is the server's store, for tests that seed what the API can't write
// quickly or must act at a moment only the store sees.
func (a *App) Store() *store.Store { return a.store }

var duringStops sync.Map // *services -> func(context.Context)

func init() {
	checked = func(ctx context.Context, s *services) {
		if during, ok := duringStops.LoadAndDelete(s); ok {
			during.(func(context.Context))(ctx)
		}
	}
}

// DuringStop calls during in the next server.stop with if_safe, once it has
// found nothing to lose and before it pauses the runs, with that call's
// context.
func (a *App) DuringStop(during func(context.Context)) {
	duringStops.Store(&a.services, during)
}
