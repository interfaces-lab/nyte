package app

import (
	"context"
	"sync"
	"time"

	"github.com/interfaces-lab/nyte/server/store"
)

func (a *App) AwakeWanted(ctx context.Context, lastBusy time.Time) bool {
	wanted, _, _, _ := a.awakeWanted(ctx, &lastBusy)
	return wanted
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
