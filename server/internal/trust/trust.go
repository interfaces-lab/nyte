// Package trust says which folders the owner trusts.
package trust

import (
	"context"

	"github.com/interfaces-lab/nyte/server/store"
	"github.com/interfaces-lab/nyte/server/workspace"
)

// Of says whether the owner trusts a folder, as they decided for it or the
// nearest folder above it. A linked worktree nobody decided on is trusted as its
// main checkout is: it holds the same repository.
func Of(ctx context.Context, decisions map[string]bool, folder, home string) (bool, error) {
	trusted, decided := store.Trusted(decisions, folder, home)
	if decided || len(decisions) == 0 || folder == "" {
		return trusted, nil
	}
	main, err := workspace.WorktreeOf(ctx, folder)
	if err != nil || main == "" {
		return false, err
	}
	trusted, _ = store.Trusted(decisions, main, home)
	return trusted, nil
}
