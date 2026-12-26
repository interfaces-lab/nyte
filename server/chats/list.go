package chats

import (
	"cmp"
	"context"
	"slices"
	"sync"
	"time"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/internal/id"
	"github.com/interfaces-lab/nyte/server/store"
)

type listParams struct {
	Query string `json:"query,omitzero"`
	api.Object
	Before   *Mark    `json:"before,omitzero"`
	Parent   *id.Chat `json:"parent,omitzero"`
	Archived bool     `json:"archived,omitzero"`
	Side     bool     `json:"side,omitzero" jsonschema:"with parent, list only its side chats"`
}

type watchListParams struct {
	api.Object
	Limit int `json:"limit,omitzero"`
}

type Mark struct {
	Sequence store.Sequence `json:"sequence"`
	Chat     id.Chat        `json:"chat"`
}

type Row struct {
	CreatedAt time.Time       `json:"created_at"`
	Pinned    bool            `json:"pinned,omitzero"`
	ID        id.Chat         `json:"id"`
	Title     string          `json:"title"`
	Folder    string          `json:"folder,omitzero"`
	Project   string          `json:"project,omitzero" jsonschema:"on a chat in a linked work tree, the folder it belongs to instead of folder: the matching one in the repository's main checkout. It stays once the work tree is gone"`
	Parent    *id.Chat        `json:"parent,omitzero"`
	UpdatedAt time.Time       `json:"updated_at"`
	Sequence  store.Sequence  `json:"sequence"`
	Status    store.RunStatus `json:"status,omitzero"`
	Waiting   int             `json:"waiting,omitzero"`
	Archived  bool            `json:"archived,omitzero"`
	Settled   bool            `json:"settled,omitzero" jsonschema:"the owner settled the chat with chats.settle, and no run has started since"`
	Unread    bool            `json:"unread,omitzero"`
	Side      bool            `json:"side,omitzero" jsonschema:"the chat is a side chat of parent"`
	Retrying  bool            `json:"retrying,omitzero" jsonschema:"the chat's run is going and waiting out a provider error before it tries again"`
	Tools     []ToolKind      `json:"tools,omitzero" jsonschema:"the tool kinds the chat's runs may use, absent when they may use every kind"`
	Model     *store.Model    `json:"model,omitzero" jsonschema:"the model the chat's next run answers with, absent when it follows the server's default"`
	StartedAt time.Time       `json:"started_at,omitzero" jsonschema:"when the chat's going run started, while it goes"`
	Error     string          `json:"error,omitzero" jsonschema:"with status failed, the error that ended the run, at most 512 bytes"`
	Failure   store.Failure   `json:"failure,omitzero" jsonschema:"with status failed, the class of error that ended the run, when its engine gave one"`
	New       bool            `json:"new,omitzero" jsonschema:"the chat has never run"`
	// LastFailed is how a client learns of a failure that a waiting message followed at once.
	LastFailed id.Run    `json:"last_failed,omitzero" jsonschema:"the chat's latest run that failed since the server started, also while a later run is going"`
	Activity   *Activity `json:"activity,omitzero" jsonschema:"on a chat an agent started, what its going run is doing now: running its latest open call, else thinking or writing its reply"`
}

type ListChange struct {
	api.Object
	Pinned []Row `json:"pinned,omitzero"`
	Chats  []Row `json:"chats"`
	More   bool  `json:"more,omitzero"`
}

type ListPage = ListChange

const (
	listRows  = 50
	busyRows  = 50
	titleSize = 200
	errorSize = 512
	listBytes = 48 << 10
	listLimit = 1000
)

func fit(rows []Row, budget *int) []Row {
	for i := range rows {
		size := rowJSONSize(&rows[i])
		if size > *budget {
			return rows[:i]
		}
		*budget -= size
	}
	return rows
}

// listLive is what the going runs do that no row in the store says.
func (c *Chats) listLive() (retrying map[id.Chat]bool, now map[id.Chat]doing) {
	retrying, now = map[id.Chat]bool{}, map[id.Chat]doing{}
	c.mu.Lock()
	defer c.mu.Unlock()
	for _, work := range c.working {
		retrying[work.chat], now[work.chat] = work.retry() != nil, work.doing()
	}
	return retrying, now
}

func (c *Chats) rowsWith(rows []store.Row, retrying map[id.Chat]bool, now map[id.Chat]doing) []Row {
	if len(rows) == 0 {
		return []Row{}
	}
	shown := make([]Row, len(rows))
	for i, row := range rows {
		title, _ := clip(row.Title, titleSize)
		status := row.Status
		if status == store.RunCompleted {
			status = ""
		}
		shown[i] = Row{ID: row.ID, Pinned: row.Pinned, CreatedAt: row.CreatedAt, Title: title, Folder: row.Folder, Project: row.Project, Parent: row.Parent, UpdatedAt: row.UpdatedAt, Sequence: row.Sequence, Status: status, Waiting: row.Waiting, Archived: row.Archived, Settled: row.Settled, Unread: row.Unread, Side: row.Side, Tools: recast[ToolKind](row.Tools)}
		shown[i].Retrying = retrying[row.ID] && row.Status.Live()
		shown[i].Model, shown[i].New = row.Model, row.Status == ""
		switch {
		case row.Status.Live():
			shown[i].StartedAt = row.RunCreatedAt
			if row.Parent != nil {
				shown[i].Activity = c.activityOf(now[row.ID])
			}
		case row.Status == store.RunFailed:
			shown[i].Error, _ = clip(row.Error, errorSize)
			shown[i].Failure = row.Failure
		}
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	for i := range shown {
		shown[i].LastFailed = c.failed[shown[i].ID]
	}
	return shown
}

func (c *Chats) fitPage(rows []store.Row, count int, budget *int, retrying map[id.Chat]bool, now map[id.Chat]doing) ([]Row, bool) {
	page := c.rowsWith(rows[:min(len(rows), count)], retrying, now)
	shown := fit(page, budget)
	if len(shown) == 0 && len(page) > 0 {
		shown = page[:1]
	}
	return shown, len(shown) < len(rows)
}

func (c *Chats) list(ctx context.Context, _ api.Owner, p listParams) (ListPage, error) {
	if p.Parent != nil && p.Archived {
		return ListPage{}, apiErr(api.CodeBadRequest, "chats.list: give parent or archived, not both; the chats an agent started are listed whether or not they are archived")
	}
	if p.Side && p.Parent == nil {
		return ListPage{}, apiErr(api.CodeBadRequest, "chats.list: side lists a chat's side chats; give the chat as parent")
	}
	after := store.Top
	if p.Before != nil {
		after = store.Mark{Sequence: p.Before.Sequence, Chat: p.Before.Chat}
	}
	after.Query = p.Query
	var listed []store.Row
	if err := c.store.Read(ctx, func(from *store.Snapshot) error {
		var err error
		switch {
		case p.Side:
			listed, err = store.SideRows(ctx, from, *p.Parent, after, listRows+1)
		case p.Parent != nil:
			listed, err = store.ChildRows(ctx, from, *p.Parent, after, listRows+1)
		case p.Archived:
			listed, err = store.ArchivedRows(ctx, from, after, listRows+1)
		default:
			listed, err = store.RootRows(ctx, from, after, listRows+1)
		}
		return err
	}); err != nil {
		return ListPage{}, err
	}
	left := listBytes
	retrying, now := c.listLive()
	shown, more := c.fitPage(listed, listRows, &left, retrying, now)
	return ListPage{Chats: shown, More: more}, nil
}

func (c *Chats) watchList(ctx context.Context, _ api.Owner, p watchListParams, snap *api.Snapshotter[ListChange]) (api.None, error) {
	if p.Limit < 0 || p.Limit > listLimit {
		return api.None{}, apiErrf(api.CodeBadRequest, "chats.watch: limit is %d; give from 1 to %d", p.Limit, listLimit)
	}
	changed, forget := c.store.WatchList()
	defer forget()
	v, leave := c.listOf(cmp.Or(p.Limit, listRows))
	defer leave()
	for {
		list, err := v.refresh(ctx)
		if err != nil {
			return api.None{}, err
		}
		if err := snap.Send(list); err != nil {
			return api.None{}, err
		}
		select {
		case <-changed:
		case <-ctx.Done():
			return api.None{}, ctx.Err()
		}
	}
}

// listView is the list as its watchers see it, shared by every watch that asks
// for as many chats. It holds the rows of each part of the list, with one more
// root than it shows, which says there are more.
type listView struct {
	chats    *Chats
	count    int
	watches  int // Chats.mu guards it
	follower *store.Follower
	forget   func()

	mu                  sync.Mutex
	loaded              bool
	roots, pinned, busy []store.Row
	shown               ListChange
}

func (c *Chats) listOf(count int) (v *listView, leave func()) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if v = c.lists[count]; v == nil {
		v = &listView{chats: c, count: count}
		v.follower, v.forget = c.store.FollowList()
		c.lists[count] = v
	}
	v.watches++
	return v, func() {
		c.mu.Lock()
		defer c.mu.Unlock()
		if v.watches--; v.watches == 0 {
			delete(c.lists, count)
			v.forget()
		}
	}
}

func (v *listView) refresh(ctx context.Context) (ListChange, error) {
	v.mu.Lock()
	defer v.mu.Unlock()
	changed := v.follower.Changed()
	if v.loaded && len(changed) == 0 {
		return v.shown, nil
	}
	kept, err := v.loaded, error(nil)
	if kept {
		kept, err = v.follow(ctx, changed)
	}
	if !kept && err == nil {
		err = v.load(ctx)
	}
	if v.loaded = err == nil; !v.loaded {
		return ListChange{}, err
	}
	v.show()
	return v.shown, nil
}

func (v *listView) load(ctx context.Context) error {
	return v.chats.store.Read(ctx, func(from *store.Snapshot) (err error) {
		if v.roots, err = store.RootRows(ctx, from, store.Top, v.count+1); err != nil {
			return err
		}
		if v.pinned, err = store.PinnedRows(ctx, from, listRows); err != nil {
			return err
		}
		v.busy, err = store.BusyChildRows(ctx, from)
		return err
	})
}

func (v *listView) parts() [3][]store.Row { return [...][]store.Row{v.roots, v.pinned, v.busy} }

// follow brings the rows held up to date. It says no when a chat came to a part
// of the list, or left one: what belongs there instead has to be read.
func (v *listView) follow(ctx context.Context, changed map[id.Chat]store.Growth) (kept bool, err error) {
	var unread []id.Chat
	for chat, grew := range changed {
		var held [3]*store.Row
		for i, rows := range v.parts() {
			if at := slices.IndexFunc(rows, func(row store.Row) bool { return row.ID == chat }); at >= 0 {
				held[i] = &rows[at]
			}
		}
		root, pinned, busy := held[0], held[1], held[2]
		if grew == (store.Growth{}) || root == nil && busy == nil || root != nil && root.Pinned && pinned == nil {
			unread = append(unread, chat)
			continue
		}
		for _, row := range held {
			// A row read since can be newer than what the follower was told.
			if row != nil && row.Sequence < grew.Sequence {
				row.Sequence, row.UpdatedAt, row.Unread = grew.Sequence, grew.At, true
			}
		}
	}
	if len(unread) > 0 {
		now, err := store.RowsByID(ctx, v.chats.store, unread)
		if err != nil || !v.replace(unread, now) {
			return false, err
		}
	}
	for _, rows := range v.parts() {
		slices.SortFunc(rows, func(a, b store.Row) int {
			return cmp.Or(cmp.Compare(b.Sequence, a.Sequence), b.ID.Compare(a.ID))
		})
	}
	return true, nil
}

func (v *listView) replace(changed []id.Chat, now []store.Row) bool {
	for _, chat := range changed {
		var row store.Row
		if at := slices.IndexFunc(now, func(row store.Row) bool { return row.ID == chat }); at >= 0 {
			row = now[at]
		}
		root := row.ID == chat && row.Parent == nil && !row.Archived
		for i, belongs := range [...]bool{root, root && row.Pinned, row.Parent != nil && row.Status.Live()} {
			part := v.parts()[i]
			at := slices.IndexFunc(part, func(held store.Row) bool { return held.ID == chat })
			if belongs != (at >= 0) {
				return false
			}
			if belongs {
				part[at] = row
			}
		}
	}
	return true
}

func (v *listView) show() {
	retrying, now := v.chats.listLive()
	budget := listBytes * ((v.count + listRows - 1) / listRows)
	roots, more := v.chats.fitPage(v.roots, v.count, &budget, retrying, now)
	beside := listBytes
	var pins []Row
	if len(v.pinned) > 0 {
		pins = fit(v.chats.rowsWith(v.pinned, retrying, now), &beside)
	}
	working := fit(v.chats.rowsWith(v.busy[:min(len(v.busy), busyRows)], retrying, now), &beside)
	v.shown = ListChange{Chats: append(slices.Clip(roots), working...), Pinned: pins, More: more}
}
