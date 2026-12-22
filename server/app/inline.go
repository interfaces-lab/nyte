package app

import (
	"context"
	"slices"

	"github.com/interfaces-lab/nyte/server/modules/canvas"
	"github.com/interfaces-lab/nyte/server/modules/resources"
	"github.com/interfaces-lab/nyte/server/modules/settings"
)

const inlineUISetting = "agents.inline_ui"

func (s *services) addedPrompts() resources.Added {
	added := s.extensions.Added()
	values, _, err := s.settings.Values(context.Background(), settings.Server)
	if err != nil || string(values[inlineUISetting]) != "true" {
		return added
	}
	added.Sections = append(slices.Clip(added.Sections), resources.Section{ID: "inline-ui", Order: 80, Text: canvas.InlineUIFormat})
	return added
}
