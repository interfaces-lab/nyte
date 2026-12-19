package app

import (
	"context"
	"encoding/json/v2"
	"log/slog"

	"github.com/interfaces-lab/nyte/server/internal/power"
	"github.com/interfaces-lab/nyte/server/modules/settings"
)

// KeepAwake keeps the machine from sleeping on its own while agents.keep_awake
// is on and a paired device is connected or a run is working, until ctx ends.
func (a *App) KeepAwake(ctx context.Context, log *slog.Logger) {
	var (
		awake  power.Awake
		warned bool
	)
	defer func() { _ = awake.Set(false) }()

	for {
		wanted, settingsChanged, connectedChanged, workingChanged := a.awakeState(ctx)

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
		}
	}
}

func (a *App) awakeState(ctx context.Context) (wanted bool, settingsChanged, connectedChanged, workingChanged <-chan struct{}) {
	values, settingsChanged, err := a.settings.Values(ctx, settings.Server)
	connected, connectedChanged := a.Tailscale.Connected()
	working, workingChanged := a.chats.Working()

	on := true
	if err != nil {
		return false, settingsChanged, connectedChanged, workingChanged
	}
	if raw, ok := values["agents.keep_awake"]; ok {
		if json.Unmarshal(raw, &on) != nil {
			return false, settingsChanged, connectedChanged, workingChanged
		}
	}
	return on && (connected > 0 || working > 0), settingsChanged, connectedChanged, workingChanged
}

func (a *App) awakeWanted(ctx context.Context) bool {
	wanted, _, _, _ := a.awakeState(ctx)
	return wanted
}
