package app

import (
	"context"
	"log/slog"
	"time"

	"github.com/interfaces-lab/nyte/server/internal/power"
	"github.com/interfaces-lab/nyte/server/modules/settings"
)

const awakeCooldown = 10 * time.Minute

func (a *App) KeepAwake(ctx context.Context, log *slog.Logger) {
	var (
		awake    power.Awake
		lastBusy time.Time
		warned   bool
	)
	defer func() { _ = awake.Set(false) }()

	for {
		wanted, settingsChanged, connectedChanged, workingChanged := a.awakeWanted(ctx, &lastBusy)

		if err := awake.Set(wanted); err != nil {
			if !warned {
				log.Warn("couldn't keep the machine awake", "error", err)
				warned = true
			}
		} else {
			warned = false
		}

		select {
		case <-ctx.Done():
			return
		case <-settingsChanged:
		case <-connectedChanged:
		case <-workingChanged:
		case <-time.After(time.Minute): // The cooldown and the power adapter are polled.
		}
	}
}

func (a *App) awakeWanted(ctx context.Context, lastBusy *time.Time) (wanted bool, settingsChanged, connectedChanged, workingChanged <-chan struct{}) {
	values, settingsChanged, err := a.settings.Values(ctx, settings.Server)
	connected, connectedChanged := a.Tailscale.Connected()
	working, workingChanged := a.chats.Working()

	if connected > 0 || working > 0 || len(a.activity.Subagents()) > 0 {
		*lastBusy = time.Now()
	}
	if err == nil {
		recent := time.Since(*lastBusy) < awakeCooldown
		switch string(values["agents.sleep"]) {
		case `"keep_awake"`:
			wanted = recent
		case `"power_adapter"`:
			wanted = recent || power.PluggedIn()
		}
	}
	return wanted, settingsChanged, connectedChanged, workingChanged
}
