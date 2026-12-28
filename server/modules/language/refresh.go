package language

import (
	"context"

	"github.com/interfaces-lab/nyte/server/api"
)

// refreshes tells a client when to ask a file's server again for its inlay
// hints: when the call finds the server, when the server asks for it, and when
// the owner decides on a folder, which can give the file another server. After
// a server ends, it waits for the next decision rather than start another,
// which a server that dies of the file's text would die of again.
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

// refreshing tells of a server's requests to be asked again for its inlay
// hints, after telling to ask at once, until the owner decides on a folder.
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
