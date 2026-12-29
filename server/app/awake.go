package app

import (
	"context"
	"log/slog"
	"time"

	"github.com/interfaces-lab/nyte/server/internal/power"
	"github.com/interfaces-lab/nyte/server/modules/settings"
)

// KeepAwake prevents idle sleep while the server has work or a connected device.
func (a *App) KeepAwake(ctx context.Context, log *slog.Logger) {
	var (
		awake  power.Awake
		watch  awakeWatch
		warned bool
	)
	defer func() { _ = awake.Set(false) }()

	for {
		wanted, after := a.awakeWanted(ctx, &watch, time.Now())

		if err := awake.Set(wanted); err != nil {
			if after == 0 {
				after = time.Minute
			}
			if !warned {
				log.Warn("couldn't keep the machine awake", "error", err)
				warned = true
			}
		} else {
			warned = false
		}

		var check <-chan time.Time
		if after > 0 {
			check = time.After(after)
		}
		select {
		case <-ctx.Done():
			return
		case <-watch.settings:
		case <-watch.connections:
		case <-watch.runs:
		case <-watch.subagents:
		case <-check:
		}
	}
}

type awakeWatch struct {
	settings, connections, runs, subagents <-chan struct{}
	busy                                   bool
	until                                  time.Time
}

func (a *App) awakeWanted(ctx context.Context, watch *awakeWatch, now time.Time) (bool, time.Duration) {
	values, changed, err := a.settings.Values(ctx, settings.Server)
	watch.settings = changed
	connected, connectionsChanged := a.Tailscale.Connected()
	runs, runsChanged := a.chats.Working()
	subagents, subagentsChanged := a.activity.WorkingSubagents()

	worked := watch.runs != nil &&
		(watch.connections != connectionsChanged || watch.runs != runsChanged || watch.subagents != subagentsChanged)
	watch.connections, watch.runs, watch.subagents = connectionsChanged, runsChanged, subagentsChanged
	busy := connected > 0 || runs > 0 || subagents > 0
	if !busy && (watch.busy || worked) {
		watch.until = now.Add(time.Minute)
	}
	watch.busy = busy

	if err != nil {
		return false, time.Minute
	}
	mode := string(values["agents.sleep"])
	switch {
	case mode != `"keep_awake"` && mode != `"power_adapter"`:
		return false, 0
	case busy:
		return true, 0
	case now.Before(watch.until):
		return true, watch.until.Sub(now)
	case mode == `"power_adapter"`:
		return power.PluggedIn(), time.Minute
	default:
		return false, 0
	}
}
