package app

import (
	"context"
	"sync"
	"time"

	"github.com/interfaces-lab/nyte/server/store"
)

// AwakeWanted follows the server's sleep decision and timer at the given times.
func (a *App) AwakeWanted(ctx context.Context) func(time.Time) (bool, time.Duration) {
	var watch awakeWatch
	return func(now time.Time) (bool, time.Duration) {
		return a.awakeWanted(ctx, &watch, now)
	}
}

func (a *App) Store() *store.Store { return a.store }

var duringStops sync.Map

func init() {
	checked = func(ctx context.Context, s *services) {
		if during, ok := duringStops.LoadAndDelete(s); ok {
			during.(func(context.Context))(ctx)
		}
	}
}

func (a *App) DuringStop(during func(context.Context)) {
	duringStops.Store(&a.services, during)
}
