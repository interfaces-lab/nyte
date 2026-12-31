package workspaces

import (
	"context"

	"github.com/interfaces-lab/nyte/server/internal/id"
	"github.com/interfaces-lab/nyte/server/store"
	"github.com/interfaces-lab/nyte/server/workspace"
)

// Include adds each existing folder to the workspaces as workspaces.add does, up to the most the server keeps.
func (w *Workspaces) Include(ctx context.Context, folders []string) error {
	mains := make([]string, 0, len(folders))
	for _, folder := range folders {
		main, err := workspace.MainFolder(ctx, folder)
		if err != nil {
			return err
		}
		mains = append(mains, main)
	}

	return w.write(ctx, func(tx *store.Tx) error {
		records, err := store.Setting[[]workspaceRecord](ctx, tx, workspacesSetting)
		if err != nil {
			return err
		}
		paths := make([]string, 0, len(records))
		for _, r := range records {
			paths = append(paths, r.Path)
		}
		had := len(records)
		for _, main := range mains {
			if len(records) < workspaceLimit && nearest(main, paths) < 0 {
				records, paths = append(records, workspaceRecord{ID: id.NewWorkspace(), Path: main}), append(paths, main)
			}
		}
		if len(records) == had {
			return nil
		}
		return store.PutSetting(ctx, tx, workspacesSetting, records)
	})
}
