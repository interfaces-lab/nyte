package chats

import (
	"context"
	"time"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/id"
	"github.com/interfaces-lab/nyte/server/store"
)

const (
	usageDays   = 366
	usageOffset = 14 * 60
)

type usageParams struct {
	api.Object
	From   string   `json:"from" jsonschema:"the first day, such as 2026-05-01"`
	To     string   `json:"to" jsonschema:"the last day, counted whole"`
	Offset int      `json:"offset,omitzero" jsonschema:"the minutes east of UTC days begin at midnight in, such as -420 for UTC-7; without it days are UTC's"`
	Chat   *id.Chat `json:"chat,omitzero"`
	Folder string   `json:"folder,omitzero"`
}

type usageResult struct {
	api.Object
	Days []DayUsage `json:"days"`
}

type DayUsage struct {
	Day   string       `json:"day"`
	Model *store.Model `json:"model,omitzero"`
	Runs  int          `json:"runs"`
	Usage store.Usage  `json:"usage"`
}

func (c *Chats) usage(ctx context.Context, _ api.Owner, p usageParams) (usageResult, error) {
	if p.Offset < -usageOffset || p.Offset > usageOffset {
		return usageResult{}, apiErrf(api.CodeBadRequest, "usage.list: offset is %d minutes; give one from %d to %d", p.Offset, -usageOffset, usageOffset)
	}
	zone := time.FixedZone("", p.Offset*60)
	first, err := time.ParseInLocation(time.DateOnly, p.From, zone)
	if err != nil {
		return usageResult{}, apiErrf(api.CodeBadRequest, "usage.list: from is %q; give a day such as 2026-05-01", p.From)
	}
	last, err := time.ParseInLocation(time.DateOnly, p.To, zone)
	if err != nil {
		return usageResult{}, apiErrf(api.CodeBadRequest, "usage.list: to is %q; give a day such as 2026-05-31", p.To)
	}
	end := last.AddDate(0, 0, 1)
	if !end.After(first) || end.After(first.AddDate(0, 0, usageDays)) {
		return usageResult{}, apiErrf(api.CodeBadRequest, "usage.list: from %s to %s isn't a range of 1 to %d days; give a to on or after from", p.From, p.To, usageDays)
	}

	spent, err := store.SpentByDay(ctx, c.store, store.Spending{Start: first, End: end, Offset: time.Duration(p.Offset) * time.Minute, Chat: p.Chat, Folder: p.Folder})
	if err != nil {
		return usageResult{}, err
	}
	days := make([]DayUsage, len(spent))
	for i, day := range spent {
		days[i] = DayUsage{Day: day.Day, Runs: day.Runs, Usage: day.Usage}
		if day.Model != (store.Model{}) {
			days[i].Model = &day.Model
		}
	}
	return usageResult{Days: days}, nil
}
