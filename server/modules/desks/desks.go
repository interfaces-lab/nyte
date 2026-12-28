package desks

import (
	"context"
	"encoding/json/v2"
	"errors"
	"slices"
	"strings"
	"time"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/internal/poll"
	"github.com/interfaces-lab/nyte/server/store"
)

const lookEvery = time.Minute

type Desks struct {
	store    *store.Store
	watching *poll.Group[struct{}, DeskList]
}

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

type changeParams struct {
	api.Object

	Desk   string  `json:"desk"`
	Base   *int64  `json:"base,omitzero" jsonschema:"the revision the ops were made against; advisory, since ops name IDs and apply to whatever the desk holds now"`
	Expect []Shown `json:"expect,omitzero" jsonschema:"panes with the content the caller saw them show, checked before any op applies. When a pane shows other content now, the call is refused as conflict; when it is gone, as not_found. Name the panes your pane.replace ops change, so a change made elsewhere since is not lost"`
	Ops    []Op    `json:"ops"`
}

// Shown is a pane and the content a caller saw it show, for desks.change to check.
type Shown struct {
	Layout  Target  `json:"layout"`
	Pane    string  `json:"pane"`
	Content Content `json:"content"`
}

type changeResult struct {
	api.Object

	Revision int64 `json:"revision"`
}

const opsDescription = ` Every op names what it changes by ID. tab.open opens new_tab, a whole tab, at index, or last without one. Its layout follows the rules below, and a chat in it can't already be open in another tab. tab.close closes a tab, even the desk's last one. tab.move moves a tab to index. tab.set sets a tab's preview. The pane ops work on layout, which names a chat tab's layout ({"tab":ID}) or a bench's ({"bench":folder}). pane.open opens new_pane at place. It is refused as already_open for a chat that is open in any tab of the desk. pane.move moves pane to place. pane.close closes pane, and is refused as last_pane for a tab's only pane. pane.replace gives pane other content. pane.reorder moves pane to index among the panes of its stack. pane.activate shows pane in its stack and unfolds the collapsed splits around it. pane.resize gives the children of split their sizes, one each, or is refused as invalid_sizes. pane.zoom zooms the group of pane to fill the layout, or ends the zoom when pane is left out. pane.collapse folds or unfolds node, a split's child or a pane in it, as collapsed says. A bench's panes come and go with its tabs, so pane.open, pane.close and pane.replace refuse a bench. bench.open opens bench, a folder's whole bench, when the desk has no bench for the folder or has one with no tabs. bench.add adds bench_tab to the bench of folder, and makes the bench when the desk has none. A bench tab shows in its slot, which is its ID unless it names one to share. When the tab's slot has no pane yet, a pane with the ID pane goes at place, or else into the first group that holds a slot of the same kind, or else into the first group that shows. bench.close closes a bench tab, and closes its slot's pane when no tab is left in the slot. bench.set changes members of a bench tab's state by patch, and leaves the others. A place is beside a node, at an edge (start, end, top or bottom) with an optional size, or into a pane or stack at an optional index. A chat tab takes panes only beside others, up to 6 groups. A bench also takes them into stacks, up to 4 groups. Any other place is refused as place_refused. A place that wraps a node in a new split gives the split the ID in split, and one that turns a pane into a stack gives the stack the ID in stack. Without them, the ID is split- or stack- followed by the pane's ID, with -2, -3 and so on added while that ID is in use. The tree keeps its rules after every op. A split holds no split of its own direction unless that child is collapsed. A split of one child becomes that child, and a stack of one pane becomes that pane. A pane placed without a size beside a weighted child takes half of its weight. Beside a fixed length, the length stays and the new pane takes the mean weight of the split's children. A closed pane's weight goes to the child before it, or else to the one after. Every ID in a desk is unique among its tabs, nodes and bench tabs, and a repeated one is refused as id_in_use.`

func (d *Desks) Methods() []api.Method {
	return []api.Method{
		api.Stream("desks.watch", "Follow the desks in their order. Each comes with its ID, label and revision, its chat tabs with their pane layouts, and its benches, one for each folder its workbench has shown, with their tabs and layout. The first event holds every desk. The call sends them all again whenever one changes, and each event replaces what you hold. Cancel the request to stop.", d.watch, api.Repeatable),
		api.Define("desks.create", "Make a desk with the given id and label, last among the desks. It has one tab with the ID tab, holding one pane with the ID pane, which shows a new draft with the ID draft. The caller makes the IDs, so a resend is safe. An id already used for a desk with the same label answers with that desk as it is and changes nothing. An id used for a desk with another label is refused as id_in_use. Answers with the desk.", d.create, api.Repeatable, api.Ordered),
		api.Define("desks.change", "Apply ops to a desk in order. Either all of them apply or, when one fails, none do, and the call fails with that op's code. Answers with the desk's revision, one more than before the call. When a chat is deleted or archived, the server closes its panes in every desk in the same write, along with any tab left with no pane. A bench tab closes when the chat or terminal in its refs goes the same way."+opsDescription, d.change, api.Ordered),
	}
}

func (d *Desks) watch(ctx context.Context, _ api.Owner, _ api.None, emit func(DeskList) error) (api.None, error) {
	return api.None{}, d.watching.Watch(ctx, struct{}{}, emit)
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
		for i, desk := range now {
			if i >= len(was) || desk.Revision != was[i].Revision {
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

func (d *Desks) create(ctx context.Context, _ api.Owner, p createParams) (deskResult, error) {
	if strings.TrimSpace(p.Label) == "" {
		return deskResult{}, fail(api.CodeInvalid, "give the desk a label")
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
		for _, want := range p.Expect {
			if err := checkShown(&desk, want); err != nil {
				return nil, err
			}
		}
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

func checkShown(d *Desk, want Shown) error {
	l, _, err := layoutOf(d, want.Layout)
	if err != nil {
		return err
	}
	pane, ok := findPane(l.Root, want.Pane)
	if !ok {
		return fail(api.CodeNotFound, "the layout has no pane %q", want.Pane)
	}
	have := pane.Content
	if have.Kind != want.Content.Kind || have.Chat != want.Content.Chat || have.Draft != want.Content.Draft || have.Slot != want.Content.Slot {
		return fail(api.CodeConflict, "pane %s shows %s now, not %s: the desk changed since you read it; read it again", pane.ID, have, want.Content)
	}
	return nil
}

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
