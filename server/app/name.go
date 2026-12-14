package app

import (
	"context"
	"strings"
	"sync"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/store"
)

const nameKept = "server.name"

// name is what the owner calls the server: the name they gave it, kept with
// its store, else the one it starts with.
type name struct {
	store *store.Store
	first string

	mu      sync.Mutex
	given   string
	changed chan struct{}
}

type renameParams struct {
	api.Object

	Name string `json:"name" jsonschema:"what to call the server, 64 bytes at most; empty puts back the name it started with"`
}

func loadName(ctx context.Context, records *store.Store, first string) (*name, error) {
	n := &name{store: records, first: first, changed: make(chan struct{})}
	err := records.Read(ctx, func(from *store.Snapshot) error {
		var err error
		n.given, err = store.Setting[string](ctx, from, nameKept)
		return err
	})
	return n, err
}

// now answers with the server's name and a channel closed when it changes.
func (n *name) now() (string, <-chan struct{}) {
	n.mu.Lock()
	defer n.mu.Unlock()

	if n.given == "" {
		return n.first, n.changed
	}
	return n.given, n.changed
}

func (n *name) rename(ctx context.Context, to string) error {
	to = strings.TrimSpace(to)
	if len(to) > 64 {
		return &api.Error{Code: api.CodeBadRequest, Message: "server.rename: a name is 64 bytes at most"}
	}

	n.mu.Lock()
	defer n.mu.Unlock()

	if err := n.store.Write(ctx, func(tx *store.Tx) error { return store.PutSetting(ctx, tx, nameKept, to) }); err != nil {
		return err
	}
	n.given = to
	close(n.changed)
	n.changed = make(chan struct{})
	return nil
}
