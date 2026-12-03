// Package app builds the server's modules and gathers their methods into one
// registry.
package app

import (
	"context"
	"errors"
	"slices"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/broker"
	"github.com/interfaces-lab/nyte/server/chats"
	"github.com/interfaces-lab/nyte/server/store"
)

type Options struct {
	Version  string
	Build    string
	Database string
	Stop     func()
}

type App struct {
	API   *api.Registry
	store *store.Store
}

type versionResult struct {
	api.Object

	Version string `json:"version"`
	Build   string `json:"build"`
}

func New(ctx context.Context, opts Options) (*App, error) {
	records, err := store.Open(ctx, opts.Database)
	if err != nil {
		return nil, err
	}

	conversations := chats.New(records)

	if err = conversations.Recover(ctx); err != nil {
		return nil, errors.Join(err, records.Close())
	}

	tools, err := broker.New(conversations)
	if err != nil {
		return nil, errors.Join(err, records.Close())
	}

	reg, err := api.NewRegistry(slices.Concat(
		[]api.Method{
			api.Define("server.version", "Report the server's version and its build. The build is a short hash of the server's executable, so two servers with the same version can still be told apart.", func(context.Context, api.Caller, api.None) (versionResult, error) {
				return versionResult{Version: opts.Version, Build: opts.Build}, nil
			}),
			api.Define("server.stop", "Stop the server. The calls in progress are canceled and answered, every connection closes, and the store is closed last; the server has stopped once its sockets and its store are free.", func(context.Context, api.Owner, api.None) (api.None, error) {
				opts.Stop()

				return api.None{}, nil
			}),
		},
		conversations.Methods(),
		tools.Methods(),
	)...)
	if err != nil {
		return nil, errors.Join(err, records.Close())
	}

	return &App{API: reg, store: records}, nil
}

func (a *App) Close() error {
	return a.store.Close()
}
