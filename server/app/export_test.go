package app

import (
	"context"

	"github.com/interfaces-lab/nyte/server/store"
)

// AwakeWanted exposes awakeWanted for tests in package app_test.
func (a *App) AwakeWanted(ctx context.Context) bool {
	return a.awakeWanted(ctx)
}

// Store is the server's store, for tests that seed what the API can't write
// quickly or must act at a moment only the store sees.
func (a *App) Store() *store.Store { return a.store }
