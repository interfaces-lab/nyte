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
	Since string `json:"since,omitzero" jsonschema:"the first day to read, such as 2026-12-01; without it, from the first run that spent"`
	Until string `json:"until,omitzero" jsonschema:"the last day to read, such as 2026-12-31; without it, today"`
	Zone  string `json:"zone,omitzero" jsonschema:"the IANA time zone the days are counted in, such as Europe/Berlin; without it, the server's"`
}

// UsageEntry is what one model spent for one chat on one day.
type UsageEntry struct {
	Day   string      `json:"day"`
	Chat  id.Chat     `json:"chat"`
	Model store.Model `json:"model"`
	Usage store.Usage `json:"usage"`
}

// UsageChat names a chat an entry counts toward.
type UsageChat struct {
	ID      id.Chat `json:"id"`
	Title   string  `json:"title"`
	Folder  string  `json:"folder,omitzero"`
	Project string  `json:"project,omitzero" jsonschema:"the folder the chat belongs to instead of folder, as its row in chats.list says"`
}

// UsageList is what usage.list answers with: what the runs spent, by day,
// chat and model, and the chats those entries count toward.
type UsageList struct {
	api.Object

	Entries []UsageEntry `json:"entries"`
	Chats   []UsageChat  `json:"chats"`
	First   string       `json:"first,omitzero" jsonschema:"the day the first run that spent anything was claimed, in zone"`
}

func (c *Chats) usageMethod() api.Method {
	return api.Define("usage.list", "Read what the runs spent, by day, by the chat the owner started and by model: for each, the tokens and the cost their responses added up to, as runs.append was given them. A run counts on the day it was claimed, in zone, and toward the chat the owner started: a subagent's or a side chat's run counts toward the chat it was started from. A run a fork copied counts only once, in the chat it ran in. chats names each chat the entries count toward, with its title and folder; first is the day the first run that spent anything was claimed, to offer all of it. A day that isn't a date, until before since, or a zone the server doesn't know is refused.", c.usage, api.Repeatable)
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

	type key struct {
		day   string
		chat  id.Chat
		model store.Model
	}
	list := UsageList{Entries: []UsageEntry{}, Chats: []UsageChat{}}
	err := c.store.Read(ctx, func(from *store.Snapshot) error {
		first, spent, err := store.FirstSpent(ctx, from)
		if err != nil || !spent {
			return err
		}
		list.First = first.In(zone).Format(dayLayout)

		runs, err := store.Spending(ctx, from, since, until.AddDate(0, 0, 1))
		if err != nil {
			return err
		}
		roots := map[id.Chat]id.Chat{}
		at := map[key]int{}
		for _, run := range runs {
			root, known := roots[run.Chat]
			if !known {
				root, err = c.startedFrom(ctx, from, run.Chat, roots, &list.Chats)
				if err != nil {
					return err
				}
			}
			k := key{day: run.At.In(zone).Format(dayLayout), chat: root, model: run.Model}
			i, seen := at[k]
			if !seen {
				i = len(list.Entries)
				at[k] = i
				list.Entries = append(list.Entries, UsageEntry{Day: k.day, Chat: root, Model: run.Model})
			}
			total := &list.Entries[i].Usage
			total.Input += run.Usage.Input
			total.Output += run.Usage.Output
			total.CacheRead += run.Usage.CacheRead
			total.CacheWrite += run.Usage.CacheWrite
			total.Cost += run.Usage.Cost
		}
		return nil
	})
	return list, err
}

// startedFrom answers with the chat the owner started that chat comes from,
// following its parents and the chats it sits beside, remembering each chat
// it passes in roots and adding the one it reaches to named.
func (c *Chats) startedFrom(ctx context.Context, from store.Reader, chat id.Chat, roots map[id.Chat]id.Chat, named *[]UsageChat) (id.Chat, error) {
	var passed []id.Chat
	at := chat
	for {
		if root, known := roots[at]; known {
			at = root
			break
		}
		found, exists, err := store.GetChat(ctx, from, at)
		if err != nil {
			return at, err
		}
		passed = append(passed, at)
		switch {
		case exists && found.Parent != nil:
			at = found.Parent.Chat
			continue
		case exists && found.Side != nil:
			at = found.Side.Chat
			continue
		}
		roots[at] = at
		title, _ := clip(found.Title, titleSize)
		*named = append(*named, UsageChat{ID: at, Title: title, Folder: found.Folder, Project: found.Project})
		break
	}
	for _, p := range passed {
		roots[p] = at
	}
	return at, nil
}
