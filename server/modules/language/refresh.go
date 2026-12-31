package language

import (
	"context"

	"github.com/interfaces-lab/nyte/server/api"
)

func (l *Language) refreshes(ctx context.Context, _ api.Owner, p fileParams, emit func(api.None) error) (api.None, error) {
	t, err := locate(string(p.Folder), p.Path)
	if err != nil {
		return api.None{}, err
	}
	for {
		decided := l.Decisions()
		in, release, err := l.serving(ctx, t)
		if err != nil {
			return api.None{}, err
		}
		err = refreshing(ctx, in, decided, emit)
		release()
		if err != nil {
			return api.None{}, err
		}
	}
}

func refreshing(ctx context.Context, in *instance, decided <-chan struct{}, emit func(api.None) error) error {
	for {
		in.mu.Lock()
		hinted := in.hinted
		in.mu.Unlock()
		if err := emit(api.None{}); err != nil {
			return err
		}
		select {
		case <-hinted:
		case <-decided:
			return nil
		case <-ctx.Done():
			return ctx.Err()
		}
	}
}
