package app

import (
	"context"
	"log/slog"
	"os"
	"runtime"
	"time"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/internal/procinfo"
	"github.com/interfaces-lab/nyte/server/store"
)

const memoryBudget = 512 << 20

const checkMemoryEvery = time.Minute

type Memory struct {
	api.Object

	Footprint   int64 `json:"footprint,omitzero" jsonschema:"bytes of memory the system charges the server: its physical footprint on macOS, what Activity Monitor shows, and its resident set on Linux; absent where it can't be read"`
	Budget      int64 `json:"budget" jsonschema:"the footprint in bytes past which the server logs a warning"`
	GoHeap      int64 `json:"go_heap" jsonschema:"bytes in the Go heap's spans in use"`
	GoHeld      int64 `json:"go_held" jsonschema:"bytes the Go runtime holds from the system, its heap's free spans and stacks included"`
	SQLite      int64 `json:"sqlite" jsonschema:"bytes SQLite holds as it counts them, its page caches first; its allocator takes about twice that from the system"`
	SQLitePeak  int64 `json:"sqlite_peak" jsonschema:"the most bytes SQLite has held since the server started"`
	SQLiteLimit int64 `json:"sqlite_limit" jsonschema:"the bytes SQLite keeps to by reusing the pages it caches"`
	Connections int   `json:"connections" jsonschema:"connections open to the database, the writer's and the readers'"`

	Goroutines  int            `json:"goroutines" jsonschema:"the goroutines the server runs"`
	Calls       map[string]int `json:"calls" jsonschema:"the API calls in progress by method, open watches among them, server.memory itself included"`
	Subscribers map[string]int `json:"subscribers" jsonschema:"what the server keeps for the open watches, counted by kind. store.chat, store.list, store.queue and store.desks count waits on the store's changes. workspace.folders, workspace.repositories and workspace.documents count uses of what the workspace follows. desks, workspaces, ports and catalogs count the watches of a poller. Each count goes back down when its watch ends"`
	Terminals   int            `json:"terminals" jsonschema:"the terminals the server holds with their output: the running ones and the exited ones until terminals.remove removes them"`
	Screens     int64          `json:"screens" jsonschema:"bytes the terminals' screens and scrollback hold outside the Go heap, and an exited terminal's packed screen inside it"`
	Logs        int64          `json:"logs" jsonschema:"bytes of the Go heap kept for the output terminals printed, up to 2 MB each"`
}

func (a *App) memory() Memory {
	var ms runtime.MemStats
	runtime.ReadMemStats(&ms)
	sqlite := store.ReadSQLiteMemory()
	footprint, _ := procinfo.Footprint(os.Getpid())

	subscribers := map[string]int{"desks": a.desks.Watchers(), "workspaces": a.workspaces.Watchers(), "ports": a.ports.Watchers(), "catalogs": a.resources.Watchers()}
	for kind, n := range a.store.Watchers() {
		subscribers["store."+kind] = n
	}
	for kind, n := range a.files.Subscribers() {
		subscribers["workspace."+kind] = n
	}

	terminals := a.terminals.Held()

	return Memory{
		Footprint:   footprint,
		Budget:      memoryBudget,
		GoHeap:      int64(ms.HeapInuse),             //nolint:gosec // G115: no heap holds 8 EiB.
		GoHeld:      int64(ms.Sys - ms.HeapReleased), //nolint:gosec // G115: no heap holds 8 EiB.
		SQLite:      sqlite.Used,
		SQLitePeak:  sqlite.Peak,
		SQLiteLimit: sqlite.Limit,
		Connections: a.store.Connections(),
		Goroutines:  runtime.NumGoroutine(),
		Calls:       a.API.Running(),
		Subscribers: subscribers,
		Terminals:   terminals.Terminals,
		Screens:     terminals.Screens,
		Logs:        terminals.Logs,
	}
}

func (a *App) WatchMemory(ctx context.Context, log *slog.Logger) {
	every := time.NewTicker(checkMemoryEvery)
	defer every.Stop()

	over := false
	for {
		select {
		case <-ctx.Done():
			return
		case <-every.C:
		}

		m := a.memory()
		switch {
		case m.Footprint > m.Budget && !over:
			log.Warn("the server holds more memory than its budget; nyte api call server.memory says where, and a server started with NYTE_PPROF=1 serves heap profiles on debug.sock",
				"footprint", m.Footprint, "budget", m.Budget, "go_heap", m.GoHeap, "go_held", m.GoHeld, "sqlite", m.SQLite, "sqlite_limit", m.SQLiteLimit, "connections", m.Connections, "terminals", m.Terminals, "screens", m.Screens, "logs", m.Logs)
			over = true
		case m.Footprint <= m.Budget:
			over = false
		}
	}
}
