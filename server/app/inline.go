package app

import (
	"context"
	"slices"

	"github.com/interfaces-lab/nyte/server/modules/canvas"
	"github.com/interfaces-lab/nyte/server/modules/extensions"
	"github.com/interfaces-lab/nyte/server/modules/resources"
	"github.com/interfaces-lab/nyte/server/modules/settings"
)

// inlineUISetting is the server setting that teaches agents ui islands.
const inlineUISetting = "agents.inline_ui"

// promptAdder adds to the prompt sections and skills the extensions add a
// section describing ui islands while the inline UI setting is on.
type promptAdder struct {
	extensions *extensions.Extensions
	settings   *settings.Settings
}

func (p promptAdder) Added() resources.Added {
	added := p.extensions.Added()
	values, _, err := p.settings.Values(context.Background(), settings.Server)
	if err != nil || string(values[inlineUISetting]) != "true" {
		return added
	}
	added.Sections = append(slices.Clip(added.Sections), resources.Section{ID: "inline-ui", Order: 80, Text: canvas.InlineUIFormat})
	return added
}
