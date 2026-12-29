package chats

import (
	"context"
	"time"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/internal/id"
	"github.com/interfaces-lab/nyte/server/store"
)

const dayLayout = "2006-01-02"

type usageParams struct {
	api.Object
	Chat  *id.Chat `json:"chat,omitzero" jsonschema:"only what this chat, which the owner started, and the chats below it spent; without it, what every chat did"`
	Since string   `json:"since,omitzero" jsonschema:"the first day to read, such as 2026-12-01; without it, from the first run that spent"`
	Until string   `json:"until,omitzero" jsonschema:"the last day to read, such as 2026-12-31; without it, today"`
	Zone  string   `json:"zone,omitzero" jsonschema:"the IANA time zone the days are counted in, such as Europe/Berlin; without it, the server's"`
}

type UsageEntry struct {
	Day   string      `json:"day"`
	Chat  id.Chat     `json:"chat"`
	Model store.Model `json:"model"`
	Usage store.Usage `json:"usage"`
}

type UsageChat struct {
	ID      id.Chat `json:"id"`
	Title   string  `json:"title"`
	Folder  string  `json:"folder,omitzero"`
	Project string  `json:"project,omitzero" jsonschema:"the folder the chat belongs to instead of folder, as its row in chats.list says"`
}

type UsageList struct {
	api.Object

	Entries []UsageEntry `json:"entries"`
	Chats   []UsageChat  `json:"chats"`
	First   string       `json:"first,omitzero" jsonschema:"the day the first run that spent anything was claimed, in zone"`
}

func (c *Chats) usageMethod() api.Method {
	return api.Define("usage.list", "Read what the runs spent, by day, by the chat the owner started and by model: for each, the tokens and the cost their responses added up to, as runs.append was given them. A run counts on the day it was claimed, in zone, and toward the chat the owner started: a subagent's or a side chat's run counts toward the chat it was started from. A run a fork copied counts only once, in the chat it ran in. With chat, only that chat's runs and those of the chats below it are read, which costs far less than reading them all. chats names each chat the entries count toward, with its title and folder; first is the day the first run that spent anything was claimed, to offer all of it. A day that isn't a date, until before since, or a zone the server doesn't know is refused.", c.usage, api.Repeatable)
}

func (c *Chats) usage(ctx context.Context, _ api.Owner, p usageParams) (UsageList, error) {
	zone := time.Local
	if p.Zone != "" {
		loaded, err := time.LoadLocation(p.Zone)
		if err != nil {
			return UsageList{}, apiErrf(api.CodeBadRequest, "usage.list: zone is %q; give an IANA time zone such as Europe/Berlin", p.Zone)
		}
		zone = loaded
	}
	now := time.Now().In(zone)
	until := time.Date(now.Year(), now.Month(), now.Day(), 0, 0, 0, 0, zone)
	if p.Until != "" {
		day, err := time.ParseInLocation(dayLayout, p.Until, zone)
		if err != nil {
			return UsageList{}, apiErrf(api.CodeBadRequest, "usage.list: until is %q; give a day such as 2026-12-31", p.Until)
		}
		until = day
	}
	var since time.Time
	if p.Since != "" {
		day, err := time.ParseInLocation(dayLayout, p.Since, zone)
		if err != nil {
			return UsageList{}, apiErrf(api.CodeBadRequest, "usage.list: since is %q; give a day such as 2026-12-01", p.Since)
		}
		if day.After(until) {
			return UsageList{}, apiErrf(api.CodeBadRequest, "usage.list: since is %s, after until, %s", p.Since, until.Format(dayLayout))
		}
		since = day
	}

	list := UsageList{Entries: []UsageEntry{}, Chats: []UsageChat{}}
	err := c.store.Read(ctx, func(from *store.Snapshot) error {
		first, spent, err := store.FirstSpent(ctx, from)
		if err != nil || !spent {
			return err
		}
		list.First = first.In(zone).Format(dayLayout)

		var runs []store.Spent
		if end := until.AddDate(0, 0, 1); p.Chat == nil {
			runs, err = store.Spending(ctx, from, since, end)
		} else {
			runs, err = store.SpendingBelow(ctx, from, *p.Chat, since, end)
		}
		if err != nil {
			return err
		}
		started, err := startedBy(ctx, from, runs)
		if err != nil {
			return err
		}
		list.Entries, list.Chats = addUp(runs, started, zone)
		return nil
	})
	return list, err
}

// startedBy finds the chat the owner started for each chat that spent, reading
// the chats a level of the tree at a time.
func startedBy(ctx context.Context, from store.Reader, runs []store.Spent) (map[id.Chat]store.Origin, error) {
	origins := map[id.Chat]store.Origin{}
	var level []id.Chat
	reach := func(chat id.Chat) {
		if _, reached := origins[chat]; !reached {
			origins[chat] = store.Origin{ID: chat}
			level = append(level, chat)
		}
	}
	for _, run := range runs {
		reach(run.Chat)
	}
	for len(level) > 0 {
		found, err := store.Origins(ctx, from, level)
		if err != nil {
			return nil, err
		}
		level = nil
		for _, origin := range found {
			origins[origin.ID] = origin
			if origin.Parent != nil {
				reach(*origin.Parent)
			}
		}
	}

	started := make(map[id.Chat]store.Origin, len(origins))
	for chat, origin := range origins {
		for origin.Parent != nil {
			origin = origins[*origin.Parent]
		}
		started[chat] = origin
	}
	return started, nil
}

// addUp sums the runs, which come in the order they were claimed, by day,
// chat and model, and names the chats they count toward.
func addUp(runs []store.Spent, started map[id.Chat]store.Origin, zone *time.Location) ([]UsageEntry, []UsageChat) {
	type key struct {
		day   string
		chat  id.Chat
		model store.Model
	}
	entries, chats := []UsageEntry{}, []UsageChat{}
	at := map[key]int{}
	named := map[id.Chat]bool{}
	for _, run := range runs {
		chat := started[run.Chat]
		if !named[chat.ID] {
			named[chat.ID] = true
			title, _ := clip(chat.Title, titleSize)
			chats = append(chats, UsageChat{ID: chat.ID, Title: title, Folder: chat.Folder, Project: chat.Project})
		}
		k := key{day: run.At.In(zone).Format(dayLayout), chat: chat.ID, model: run.Model}
		i, seen := at[k]
		if !seen {
			i = len(entries)
			at[k] = i
			entries = append(entries, UsageEntry{Day: k.day, Chat: chat.ID, Model: run.Model})
		}
		total := &entries[i].Usage
		total.Input += run.Usage.Input
		total.Output += run.Usage.Output
		total.CacheRead += run.Usage.CacheRead
		total.CacheWrite += run.Usage.CacheWrite
		total.Cost += run.Usage.Cost
	}
	return entries, chats
}
