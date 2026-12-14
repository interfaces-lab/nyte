package app

import "context"

// AwakeWanted exposes awakeWanted for tests in package app_test.
func (a *App) AwakeWanted(ctx context.Context) bool {
	return a.awakeWanted(ctx)
}
