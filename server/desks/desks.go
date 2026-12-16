// Package desks keeps the arrangement every paired device shares: desks,
// each a named set of chat tabs with their pane layouts, and the workbench
// of each folder a desk has worked in. The server applies each change as an
// operation on IDs the caller chose. Each device keeps its own focus, scroll
// and widths.
package desks

import (
	"context"
	"encoding/json/v2"
	"errors"
	"slices"
	"strings"
	"time"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/poll"
	"github.com/interfaces-lab/nyte/server/store"
)

// lookEvery is how often a watch reads the desks again when no write woke it.
const lookEvery = time.Minute

// Desks is the service that keeps the desks.
type Desks struct {
	store    *store.Store
	watching *poll.Group[struct{}, DeskList]
}

// New returns the service. It keeps the desks in s.
func New(s *store.Store) *Desks {
	d := &Desks{store: s}
	d.watching = poll.New(
		func(ctx context.Context, _ struct{}) (DeskList, error) { return d.list(ctx) },
		func(bool, time.Duration) time.Duration { return lookEvery },
	)
	if s != nil {
		d.watching.Wake(s.WatchDesks)
	}
	return d
}

// DeskList is every desk in order, as desks.watch sends them.
type DeskList struct {
	api.Object

	Desks []Desk `json:"desks"`
}

type deskResult struct {
	api.Object

	Desk
}

type createParams struct {
	api.Object

	ID    string `json:"id"`
	Label string `json:"label"`
	Tab   string `json:"tab" jsonschema:"the ID of the desk's first tab"`
	Pane  string `json:"pane" jsonschema:"the ID of that tab's pane"`
	Draft string `json:"draft" jsonschema:"the ID of the draft the pane shows"`
}

type renameParams struct {
	api.Object

	Desk  string `json:"desk"`
	Label string `json:"label"`
}

type deskParams struct {
	api.Object

	Desk string `json:"desk"`
}

type moveParams struct {
	api.Object

	Desk  string `json:"desk"`
	Index int    `json:"index"`
}

type changeParams struct {
	api.Object

	Desk string `json:"desk"`
	Base *int64 `json:"base,omitzero" jsonschema:"the revision the ops were made against; advisory, since ops name IDs and apply to whatever the desk holds now"`
	Ops  []Op   `json:"ops"`
}

type changeResult struct {
	api.Object

	Revision int64 `json:"revision"`
}

const opsDescription = ` Every op names what it changes by ID. tab.open opens new_tab, a tab whole, at index or last; its layout follows the rules below, and a chat in it can't be open in another tab already. tab.close closes a tab, the desk's last one too. tab.move moves a tab to index. tab.set sets a tab's preview. The pane ops work on layout, a chat tab's ({"tab":ID}) or a bench's ({"bench":folder}): pane.open opens new_pane at place, refused as already_open for a chat open in any tab of the desk; pane.move moves pane to place; pane.close closes pane, refused as last_pane for a tab's only pane; pane.replace gives pane other content; pane.reorder moves pane to index among its stack's panes; pane.activate shows pane in its stack and unfolds the collapsed splits around it; pane.resize gives split's children sizes, one each, or invalid_sizes; pane.zoom zooms pane's group to fill the layout, or ends the zoom without pane; pane.collapse folds node, a split's child or a pane in it, or unfolds it. A bench's panes come and go with its tabs, so pane.open, pane.close and pane.replace refuse a bench. bench.open opens bench, a folder's bench whole, where the desk has none for the folder or one with no tabs. bench.add adds bench_tab to folder's bench, made if the desk has none; when its slot (its ID; the Editor's and the files' is editor) has no pane yet, a pane of ID pane goes at place, else into the first group holding a slot of its kind, else into the first group that shows. bench.close closes a bench tab, and its slot's pane when no tab is left in the slot. bench.set changes a bench tab by patch, only fields of its kind. A place is beside a node, at an edge (start, end, top or bottom) with an optional size, or into a pane or stack, at an optional index; a chat tab takes panes only beside others, up to 6 groups, and a bench into stacks too, up to 4 groups, or place_refused. A place that wraps a node in a new split takes split as its ID, and one that turns a pane into a stack takes stack: given, or else split- and the pane's ID, or stack- and it, with -2, -3 and on added while that is in use. The tree keeps its rules after every op: a split holds no split of its own direction unless that child is collapsed, a split of one child is that child, a stack of one pane is that pane. A split beside a weighted child halves its weight, and beside a fixed length keeps the length and gives the new child the mean weight; a closed pane's weight goes to the child before it, or else the one after. Every ID in a desk is unique among its tabs, nodes and bench tabs, or id_in_use.`

// Methods returns the API methods the service serves.
func (d *Desks) Methods() []api.Method {
	return []api.Method{
		api.Stream("desks.watch", "Follow the desks, in their order: each with its ID, label and revision, its chat tabs with their pane layouts, and its benches, one for each folder its workbench has shown, with their tabs and layout. The first event is every desk; the call then sends them all again whenever one changes: replace what you hold. Cancel the request to stop.", d.watch, api.Repeatable),
		api.Define("desks.list", "Read the desks once: the first event desks.watch would send, as a plain result.", d.listDesks, api.Repeatable),
		api.Define("desks.create", "Make a desk with the ID and label given, last among the desks, with one tab, of ID tab, holding one pane, of ID pane, that shows a new draft of ID draft. The caller makes the IDs, and they make a resend safe: an ID already used for a desk of the same label answers with that desk as it is and changes nothing; for another label it is refused as id_in_use. Answers with the desk.", d.create, api.Repeatable, api.Ordered),
		api.Define("desks.rename", "Give a desk another label. It counts as a change of the desk, so its revision goes up.", d.rename, api.Repeatable, api.Ordered),
		api.Define("desks.remove", "Remove a desk with its tabs and benches; the chats and terminals they show stay as they are. Removing one already removed changes nothing.", d.remove, api.Repeatable, api.Ordered),
		api.Define("desks.move", "Move a desk to index among the desks, counted from 0 in the order desks.watch sends them.", d.move, api.Repeatable, api.Ordered),
		api.Define("desks.change", "Apply ops to a desk in order, all of them or, when one fails, none: the call fails with that op's code. Answers with the desk's revision, one more than before the call. When a chat is deleted or archived, the server closes its panes in every desk, and a tab left with no pane, in the same write; when a terminal is removed, its bench tabs close."+opsDescription, d.change, api.Ordered),
	}
}

func (d *Desks) watch(ctx context.Context, _ api.Owner, _ api.None, emit func(DeskList) error) (api.None, error) {
	return api.None{}, d.watching.Watch(ctx, struct{}{}, emit)
}

func (d *Desks) listDesks(ctx context.Context, _ api.Owner, _ api.None) (DeskList, error) {
	return d.list(ctx)
}

func (d *Desks) list(ctx context.Context) (DeskList, error) {
	var list DeskList
	err := d.store.Read(ctx, func(from *store.Snapshot) error {
		var err error
		list.Desks, err = read(ctx, from)
		return err
	})
	return list, err
}

// body is what a desk's row keeps as JSON.
type body struct {
	Tabs    []Tab   `json:"tabs"`
	Benches []Bench `json:"benches"`
}

func read(ctx context.Context, from store.Reader) ([]Desk, error) {
	rows, err := store.Desks(ctx, from)
	if err != nil {
		return nil, err
	}
	desks := make([]Desk, len(rows))
	for i, row := range rows {
		var b body
		if err := json.Unmarshal([]byte(row.Body), &b); err != nil {
			return nil, err
		}
		desks[i] = Desk{ID: row.ID, Label: row.Label, Revision: row.Revision, Tabs: b.Tabs, Benches: b.Benches}
	}
	return desks, nil
}

func put(ctx context.Context, tx *store.Tx, desk Desk, position int) error {
	data, err := json.Marshal(body{Tabs: desk.Tabs, Benches: desk.Benches})
	if err != nil {
		return err
	}
	return store.PutDesk(ctx, tx, store.Desk{ID: desk.ID, Label: desk.Label, Position: position, Revision: desk.Revision, Body: string(data)})
}

// edit runs change on the desks in tx, and saves those whose revision it
// raised, and every position when it reorders or removes any.
func (d *Desks) edit(ctx context.Context, change func([]Desk) ([]Desk, error)) error {
	return d.store.Write(ctx, func(tx *store.Tx) error {
		was, err := read(ctx, tx)
		if err != nil {
			return err
		}
		now, err := change(slices.Clone(was))
		if err != nil {
			return err
		}
		reordered := len(now) != len(was)
		for i := range now {
			reordered = reordered || now[i].ID != was[i].ID
		}
		for _, desk := range was {
			if !slices.ContainsFunc(now, func(have Desk) bool { return have.ID == desk.ID }) {
				if err := store.DeleteDesk(ctx, tx, desk.ID); err != nil {
					return err
				}
			}
		}
		for i, desk := range now {
			if reordered || desk.Revision != was[i].Revision {
				if err := put(ctx, tx, desk, i); err != nil {
					return err
				}
			}
		}
		return nil
	})
}

func find(desks []Desk, desk string) (int, error) {
	at := slices.IndexFunc(desks, func(have Desk) bool { return have.ID == desk })
	if at < 0 {
		return -1, fail(api.CodeNotFound, "desk %q doesn't exist", desk)
	}
	return at, nil
}

func checkLabel(label string) error {
	if strings.TrimSpace(label) == "" {
		return fail(api.CodeInvalid, "give the desk a label")
	}
	return nil
}

func (d *Desks) create(ctx context.Context, _ api.Owner, p createParams) (deskResult, error) {
	if err := checkLabel(p.Label); err != nil {
		return deskResult{}, err
	}
	if slices.Contains([]string{p.ID, p.Tab, p.Pane, p.Draft}, "") {
		return deskResult{}, fail(api.CodeInvalid, "desks.create needs an id, a tab, a pane and a draft")
	}
	if p.Tab == p.Pane {
		return deskResult{}, fail(api.CodeIDInUse, "the tab and the pane need IDs of their own")
	}
	var desk Desk
	err := d.edit(ctx, func(desks []Desk) ([]Desk, error) {
		if at := slices.IndexFunc(desks, func(have Desk) bool { return have.ID == p.ID }); at >= 0 {
			if desks[at].Label != p.Label {
				return nil, fail(api.CodeIDInUse, "the ID %q is already a desk's, with another label; make a new ID for each desk", p.ID)
			}
			desk = desks[at]
			return desks, nil
		}
		pane := Node{Kind: KindPane, ID: p.Pane, Content: Content{Kind: ContentDraft, Draft: p.Draft, StartedAt: time.Now().UnixMilli()}}
		desk = Desk{ID: p.ID, Label: p.Label, Revision: 1, Tabs: []Tab{{ID: p.Tab, Layout: Layout{Root: pane}}}, Benches: []Bench{}}
		return append(desks, desk), nil
	})
	return deskResult{Desk: desk}, err
}

func (d *Desks) rename(ctx context.Context, _ api.Owner, p renameParams) (api.None, error) {
	if err := checkLabel(p.Label); err != nil {
		return api.None{}, err
	}
	return api.None{}, d.edit(ctx, func(desks []Desk) ([]Desk, error) {
		at, err := find(desks, p.Desk)
		if err == nil && desks[at].Label != p.Label {
			desks[at].Label = p.Label
			desks[at].Revision++
		}
		return desks, err
	})
}

func (d *Desks) remove(ctx context.Context, _ api.Owner, p deskParams) (api.None, error) {
	return api.None{}, d.edit(ctx, func(desks []Desk) ([]Desk, error) {
		return slices.DeleteFunc(desks, func(have Desk) bool { return have.ID == p.Desk }), nil
	})
}

func (d *Desks) move(ctx context.Context, _ api.Owner, p moveParams) (api.None, error) {
	return api.None{}, d.edit(ctx, func(desks []Desk) ([]Desk, error) {
		at, err := find(desks, p.Desk)
		if err != nil {
			return nil, err
		}
		moved := desks[at]
		desks = slices.Delete(desks, at, at+1)
		return slices.Insert(desks, max(0, min(len(desks), p.Index)), moved), nil
	})
}

func (d *Desks) change(ctx context.Context, _ api.Owner, p changeParams) (changeResult, error) {
	if len(p.Ops) == 0 {
		return changeResult{}, fail(api.CodeInvalid, "desks.change needs ops")
	}
	var result changeResult
	err := d.edit(ctx, func(desks []Desk) ([]Desk, error) {
		at, err := find(desks, p.Desk)
		if err != nil {
			return nil, err
		}
		desk := desks[at]
		for i, op := range p.Ops {
			if err := apply(&desk, op); err != nil {
				refused, _ := errors.AsType[*api.Error](err)
				return nil, fail(refused.Code, "op %d, %s: %s", i, op.Kind, refused.Message)
			}
		}
		desk.Revision++
		desks[at], result.Revision = desk, desk.Revision
		return desks, nil
	})
	return result, err
}

// Forget closes, in every desk, what tx took away for good: the panes of a
// deleted chat, with a tab they leave empty, and the bench tabs of a removed
// terminal. It is the store's Forget.
func (d *Desks) Forget(ctx context.Context, tx *store.Tx, gone store.Gone) error {
	desks, err := read(ctx, tx)
	if err != nil {
		return err
	}
	for i, desk := range desks {
		if forget(&desk, gone) {
			desk.Revision++
			if err := put(ctx, tx, desk, i); err != nil {
				return err
			}
		}
	}
	return nil
}
