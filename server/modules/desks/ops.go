package desks

import (
	"fmt"
	"path/filepath"
	"slices"
	"strconv"

	"github.com/google/jsonschema-go/jsonschema"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/internal/id"
	"github.com/interfaces-lab/nyte/server/store"
)

const (
	// EditorSlot is the slot the Editor and the files share in a bench.
	EditorSlot = "editor"

	chatGroups  = 6
	benchGroups = 4
)

// Desk is a named set of chat tabs, each with its pane layout, and the bench
// of each folder the desk has worked in.
type Desk struct {
	ID       string `json:"id"`
	Label    string `json:"label"`
	Revision int64  `json:"revision" jsonschema:"counts the desk's changes: one for each desks.change and server cleanup"`
	// Tabs are the chat tabs, in the order they show.
	Tabs []Tab `json:"tabs"`
	// Benches holds one bench for each folder the desk's workbench has
	// shown.
	Benches []Bench `json:"benches"`
}

// Tab is a chat tab: a layout of chat and draft panes.
type Tab struct {
	ID string `json:"id"`
	// Preview marks a preview tab, which the next tab opened as a preview
	// replaces.
	Preview bool   `json:"preview"`
	Layout  Layout `json:"layout"`
}

// Bench is a folder's workbench in a desk: its tabs, and a layout of their
// slots.
type Bench struct {
	// Folder is the folder's absolute path.
	Folder string     `json:"folder"`
	Tabs   []BenchTab `json:"tabs"`
	// Layout lays out the slots of Tabs. It is nil when the bench has no
	// tabs.
	Layout *Layout `json:"layout,omitzero"`
}

// BenchKind says what a bench tab shows.
type BenchKind string

// The kinds of bench tab: a terminal, the changes of a scope, the Editor, a
// file, a browser page, a side chat, and one version of a chat's canvas.
const (
	BenchTerminal BenchKind = "terminal"
	BenchChanges  BenchKind = "changes"
	BenchEditor   BenchKind = "editor"
	BenchFile     BenchKind = "file"
	BenchBrowser  BenchKind = "browser"
	BenchSide     BenchKind = "side"
	BenchCanvas   BenchKind = "canvas"
)

// JSONSchema returns the JSON Schema the API checks a BenchKind against.
func (BenchKind) JSONSchema() *jsonschema.Schema {
	return &jsonschema.Schema{Type: "string", Enum: []any{BenchTerminal, BenchChanges, BenchEditor, BenchFile, BenchBrowser, BenchSide, BenchCanvas}}
}

// Owner says who opened a terminal tab.
type Owner string

// The owners of a terminal tab: the person, whose shell they type into, or an
// agent's job, shown read-only.
const (
	OwnerUser Owner = "user"
	OwnerJob  Owner = "job"
)

// JSONSchema returns the JSON Schema the API checks an Owner against.
func (Owner) JSONSchema() *jsonschema.Schema {
	return &jsonschema.Schema{Type: "string", Enum: []any{OwnerUser, OwnerJob}}
}

// ScopeKind says what a Changes tab compares.
type ScopeKind string

// The scopes a Changes tab compares: everything not committed, the staged or
// the unstaged changes, a chat's changes, one run's, or one commit's.
const (
	ScopeUncommitted ScopeKind = "uncommitted"
	ScopeStaged      ScopeKind = "staged"
	ScopeUnstaged    ScopeKind = "unstaged"
	ScopeThread      ScopeKind = "thread"
	ScopeTurn        ScopeKind = "turn"
	ScopeCommit      ScopeKind = "commit"
)

// JSONSchema returns the JSON Schema the API checks a ScopeKind against.
func (ScopeKind) JSONSchema() *jsonschema.Schema {
	return &jsonschema.Schema{Type: "string", Enum: []any{ScopeUncommitted, ScopeStaged, ScopeUnstaged, ScopeThread, ScopeTurn, ScopeCommit}}
}

// Scope is what a Changes tab compares.
type Scope struct {
	Kind   ScopeKind `json:"kind"`
	TurnID id.Run    `json:"turn_id,omitzero" jsonschema:"turn: the run whose changes show"`
	OID    string    `json:"oid,omitzero" jsonschema:"commit: the commit whose changes show"`
	Base   string    `json:"base,omitzero" jsonschema:"commit: what it is compared against, its first parent or the empty tree"`
}

// BenchTab is a workbench tab, with the fields of its kind.
type BenchTab struct {
	ID       string      `json:"id"`
	Kind     BenchKind   `json:"kind"`
	Terminal id.Terminal `json:"terminal,omitzero" jsonschema:"terminal: the server terminal it shows"`
	Owner    Owner       `json:"owner,omitzero" jsonschema:"terminal: a shell the person opened, or a job an agent started, shown read-only"`
	Scope    Scope       `json:"scope,omitzero" jsonschema:"changes: what it compares"`
	Path     string      `json:"path,omitzero" jsonschema:"file: the file's absolute path"`
	Preview  bool        `json:"preview,omitzero" jsonschema:"file: shown until another file takes its place"`
	URL      string      `json:"url,omitzero" jsonschema:"browser: the page's address"`
	Surface  string      `json:"surface,omitzero" jsonschema:"browser: the surface an agent's page is named by; absent for a page the person opened"`
	Chat     id.Chat     `json:"chat,omitzero" jsonschema:"canvas: the chat that drew it"`
	Canvas   string      `json:"canvas,omitzero" jsonschema:"canvas: the canvas's ID"`
	Version  int         `json:"version,omitzero" jsonschema:"canvas: the version it shows, which stays when the canvas gets newer ones"`
}

// Patch changes a bench tab: only the fields of its kind.
type Patch struct {
	Scope   Scope  `json:"scope,omitzero" jsonschema:"changes"`
	Path    string `json:"path,omitzero" jsonschema:"file"`
	Preview *bool  `json:"preview,omitzero" jsonschema:"file"`
	URL     string `json:"url,omitzero" jsonschema:"browser"`
}

// Target names a layout: a chat tab's, or a folder's bench's. Exactly one of
// its fields is set.
type Target struct {
	// Tab is the ID of the chat tab.
	Tab   string `json:"tab,omitzero"`
	Bench string `json:"bench,omitzero" jsonschema:"the bench's folder"`
}

// NewPane is a pane pane.open adds.
type NewPane struct {
	// ID is the pane's ID, which the caller makes. It must not be in use
	// in the desk.
	ID      string  `json:"id"`
	Content Content `json:"content"`
}

// OpKind says what an Op does. The description of desks.change says what each
// kind does.
type OpKind string

// The ops desks.change applies, named for what they change: a chat tab, a
// pane of a layout, or a bench.
const (
	TabOpen      OpKind = "tab.open"
	TabClose     OpKind = "tab.close"
	TabMove      OpKind = "tab.move"
	TabSet       OpKind = "tab.set"
	PaneOpen     OpKind = "pane.open"
	PaneMove     OpKind = "pane.move"
	PaneClose    OpKind = "pane.close"
	PaneReplace  OpKind = "pane.replace"
	PaneReorder  OpKind = "pane.reorder"
	PaneActivate OpKind = "pane.activate"
	PaneResize   OpKind = "pane.resize"
	PaneZoom     OpKind = "pane.zoom"
	PaneCollapse OpKind = "pane.collapse"
	BenchOpen    OpKind = "bench.open"
	BenchAdd     OpKind = "bench.add"
	BenchClose   OpKind = "bench.close"
	BenchSet     OpKind = "bench.set"
)

// JSONSchema returns the JSON Schema the API checks an OpKind against.
func (OpKind) JSONSchema() *jsonschema.Schema {
	return &jsonschema.Schema{Type: "string", Enum: []any{TabOpen, TabClose, TabMove, TabSet, PaneOpen, PaneMove, PaneClose, PaneReplace, PaneReorder, PaneActivate, PaneResize, PaneZoom, PaneCollapse, BenchOpen, BenchAdd, BenchClose, BenchSet}}
}

// Op is one change to a desk. Its kind says which change, and which fields it
// takes.
type Op struct {
	Kind      OpKind    `json:"kind"`
	Tab       string    `json:"tab,omitzero" jsonschema:"tab.close, tab.move, tab.set: the chat tab; bench.close, bench.set: the bench tab"`
	NewTab    *Tab      `json:"new_tab,omitzero" jsonschema:"tab.open: the tab to open"`
	Index     *int      `json:"index,omitzero" jsonschema:"tab.open, tab.move: the tab's place among the desk's tabs, from 0, last without it; pane.reorder: the pane's place among its stack's"`
	Preview   *bool     `json:"preview,omitzero" jsonschema:"tab.set"`
	Layout    Target    `json:"layout,omitzero" jsonschema:"pane.*: the layout the op is on"`
	Pane      string    `json:"pane,omitzero" jsonschema:"pane.*: the pane; pane.zoom without one ends the zoom; bench.add: the ID of the pane made for a slot that has none, pane- and the tab's ID without one"`
	NewPane   *NewPane  `json:"new_pane,omitzero" jsonschema:"pane.open: the pane to open"`
	Place     *Place    `json:"place,omitzero" jsonschema:"pane.open, pane.move, bench.add"`
	Content   *Content  `json:"content,omitzero" jsonschema:"pane.replace"`
	Split     string    `json:"split,omitzero" jsonschema:"pane.resize"`
	Sizes     []Size    `json:"sizes,omitzero" jsonschema:"pane.resize: one for each of the split's children"`
	Node      string    `json:"node,omitzero" jsonschema:"pane.collapse: a split's child, or a pane in it"`
	Collapsed *bool     `json:"collapsed,omitzero" jsonschema:"pane.collapse"`
	Folder    string    `json:"folder,omitzero" jsonschema:"bench.add, bench.close, bench.set: the bench's folder"`
	BenchTab  *BenchTab `json:"bench_tab,omitzero" jsonschema:"bench.add: the tab to add"`
	Bench     *Bench    `json:"bench,omitzero" jsonschema:"bench.open: the bench to open whole"`
	Patch     *Patch    `json:"patch,omitzero" jsonschema:"bench.set"`
}

// fail returns an *api.Error with code and a message formatted as
// [fmt.Sprintf] does.
func fail(code api.Code, format string, args ...any) error {
	return &api.Error{Code: code, Message: fmt.Sprintf(format, args...)}
}

// apply runs op on d. When it fails it may leave d half changed, so the
// caller then throws d away.
func apply(d *Desk, op Op) error {
	switch op.Kind {
	case TabOpen:
		return openTab(d, op)
	case TabClose:
		at, err := findTab(d, op.Tab)
		if err == nil {
			d.Tabs = slices.Delete(d.Tabs, at, at+1)
		}
		return err
	case TabMove:
		at, err := findTab(d, op.Tab)
		if err != nil {
			return err
		}
		if op.Index == nil {
			return fail(api.CodeInvalid, "tab.move needs an index")
		}
		moved := d.Tabs[at]
		d.Tabs = slices.Delete(d.Tabs, at, at+1)
		d.Tabs = slices.Insert(d.Tabs, max(0, min(len(d.Tabs), *op.Index)), moved)
		return nil
	case TabSet:
		at, err := findTab(d, op.Tab)
		if err != nil {
			return err
		}
		if op.Preview == nil {
			return fail(api.CodeInvalid, "tab.set needs preview")
		}
		d.Tabs[at].Preview = *op.Preview
		return nil
	case BenchOpen:
		return openBench(d, op)
	case BenchAdd:
		return addBenchTab(d, op)
	case BenchClose:
		b, err := findBench(d, op.Folder)
		if err != nil {
			return err
		}
		return closeBenchTab(b, op.Tab)
	case BenchSet:
		return setBenchTab(d, op)
	}
	return changeLayout(d, op)
}

func findTab(d *Desk, tab string) (int, error) {
	at := slices.IndexFunc(d.Tabs, func(t Tab) bool { return t.ID == tab })
	if at < 0 {
		return -1, fail(api.CodeNotFound, "the desk has no tab %q", tab)
	}
	return at, nil
}

func findBench(d *Desk, folder string) (*Bench, error) {
	at := slices.IndexFunc(d.Benches, func(b Bench) bool { return b.Folder == folder })
	if at < 0 {
		return nil, fail(api.CodeNotFound, "the desk has no bench for %q", folder)
	}
	return &d.Benches[at], nil
}

// idsInUse is every ID in the desk: its tabs, every node of every layout,
// and its bench tabs.
func idsInUse(d *Desk) map[string]bool {
	ids := map[string]bool{}
	var walk func(Node)
	walk = func(node Node) {
		ids[node.ID] = true
		for _, pane := range node.Panes {
			walk(pane)
		}
		for _, child := range node.Children {
			walk(child.Node)
		}
	}
	for _, tab := range d.Tabs {
		ids[tab.ID] = true
		walk(tab.Layout.Root)
	}
	for _, b := range d.Benches {
		for _, tab := range b.Tabs {
			ids[tab.ID] = true
		}
		if b.Layout != nil {
			walk(b.Layout.Root)
		}
	}
	return ids
}

// freeID is base, or the first of base-2, base-3 and on that isn't in use.
func freeID(base string, inUse map[string]bool) string {
	free := base
	for n := 2; inUse[free]; n++ {
		free = base + "-" + strconv.Itoa(n)
	}
	return free
}

// openChats lists where each chat is open in the desk's tabs.
func openChats(d *Desk) map[id.Chat]bool {
	open := map[id.Chat]bool{}
	for _, tab := range d.Tabs {
		for _, pane := range listPanes(tab.Layout.Root) {
			if pane.Content.Kind == ContentChat {
				open[pane.Content.Chat] = true
			}
		}
	}
	return open
}

// rule is a layout's kind: what its panes show and which places it takes.
type rule struct {
	what   string
	groups int
	into   bool
}

var (
	chatRule  = rule{what: "a chat tab", groups: chatGroups}
	benchRule = rule{what: "a bench", groups: benchGroups, into: true}
)

func (r rule) checkContent(c Content) error {
	switch {
	case r.into && c.Kind == "" && c.Slot != "":
		return nil
	case r.into:
		return fail(api.CodeInvalid, "a bench's pane shows a slot, a string; not %s", c)
	case c.Kind == ContentChat && c.Chat != id.Chat{} && c.Draft == "" && c.StartedAt == 0:
		return nil
	case c.Kind == ContentDraft && c.Draft != "" && c.Chat == id.Chat{}:
		return nil
	}
	return fail(api.CodeInvalid, "a chat tab's pane shows a chat, with chat, or a draft, with draft; not %s", c)
}

// canPlace is the one place rule. A chat tab takes panes only beside others,
// up to six groups. A bench also takes them into stacks, up to four groups.
func (r rule) canPlace(root Node, source string, place Place) bool {
	if place.Kind == Into {
		return r.into
	}
	group, ok := findGroup(root, source)
	added := 1
	if ok && group.Kind == KindPane {
		added = 0
	}
	return len(listGroups(root))+added <= r.groups
}

// layoutOf finds the layout t names in d, and the rule it follows.
func layoutOf(d *Desk, t Target) (*Layout, rule, error) {
	switch {
	case t.Tab != "" && t.Bench == "":
		at, err := findTab(d, t.Tab)
		if err != nil {
			return nil, rule{}, err
		}
		return &d.Tabs[at].Layout, chatRule, nil
	case t.Bench != "" && t.Tab == "":
		b, err := findBench(d, t.Bench)
		if err != nil {
			return nil, rule{}, err
		}
		if b.Layout == nil {
			return nil, rule{}, fail(api.CodeNotFound, "the bench for %q has no tabs", t.Bench)
		}
		return b.Layout, benchRule, nil
	}
	return nil, rule{}, fail(api.CodeInvalid, "layout names a tab or a bench, one of them")
}

// changeLayout applies a pane op to the layout it names.
func changeLayout(d *Desk, op Op) error {
	l, r, err := layoutOf(d, op.Layout)
	if err != nil {
		return err
	}
	var pane Node
	if op.Kind != PaneOpen && (op.Kind != PaneZoom || op.Pane != "") && op.Kind != PaneResize && op.Kind != PaneCollapse {
		found, ok := findPane(l.Root, op.Pane)
		if !ok {
			return fail(api.CodeNotFound, "the layout has no pane %q", op.Pane)
		}
		pane = found
	}
	switch op.Kind {
	case PaneOpen:
		return openPane(d, l, r, op)
	case PaneMove:
		return movePane(d, l, r, pane, op.Place)
	case PaneClose:
		if r.into {
			return fail(api.CodeInvalid, "a bench's panes come and go with its tabs: close them with bench.close")
		}
		if len(listPanes(l.Root)) == 1 {
			return fail(api.CodeLastPane, "pane %s is the tab's only pane; close the tab instead", pane.ID)
		}
		root, _ := removePane(l.Root, pane.ID)
		*l = normalize(Layout{Root: root, Zoom: l.Zoom})
	case PaneReplace:
		if r.into {
			return fail(api.CodeInvalid, "a bench's pane shows the slot of its tabs; add and close bench tabs instead")
		}
		if op.Content == nil {
			return fail(api.CodeInvalid, "pane.replace needs content")
		}
		if err := r.checkContent(*op.Content); err != nil {
			return err
		}
		if op.Content.Kind == ContentChat && pane.Content != *op.Content && openChats(d)[op.Content.Chat] {
			return fail(api.CodeOpen, "chat %s is open in the desk already", op.Content.Chat)
		}
		l.Root = setContent(l.Root, pane.ID, *op.Content)
	case PaneReorder:
		if op.Index == nil {
			return fail(api.CodeInvalid, "pane.reorder needs an index")
		}
		*l = reorder(*l, pane.ID, *op.Index)
	case PaneActivate:
		*l = reveal(*l, pane.ID)
	case PaneResize:
		return resize(l, op.Split, op.Sizes)
	case PaneZoom:
		if op.Pane == "" {
			l.Zoom = ""
		} else if l.Zoom != pane.ID {
			*l = reveal(Layout{Root: l.Root, Zoom: pane.ID}, pane.ID)
		}
	case PaneCollapse:
		if _, ok := findNode(l.Root, op.Node); !ok {
			return fail(api.CodeNotFound, "the layout has no node %q", op.Node)
		}
		if op.Collapsed == nil {
			return fail(api.CodeInvalid, "pane.collapse needs collapsed")
		}
		*l = collapse(*l, op.Node, *op.Collapsed)
	}
	return nil
}

func resize(l *Layout, split string, sizes []Size) error {
	node, ok := findNode(l.Root, split)
	switch {
	case !ok || node.ID != split:
		return fail(api.CodeNotFound, "the layout has no split %q", split)
	case node.Kind != KindSplit:
		return fail(api.CodeInvalid, "%s isn't a split", describe(node))
	case len(sizes) != len(node.Children):
		return fail(api.CodeBadSizes, "split %s has %d children; give a size for each, not %d", split, len(node.Children), len(sizes))
	}
	l.Root = mapNode(l.Root, split, func(node Node) Node {
		children := slices.Clone(node.Children)
		for i := range children {
			children[i].Size = sizes[i]
		}
		node.Children = children
		return node
	})
	return nil
}

// placeIDs fills in the IDs of the split and stack a place may make for a
// pane: as given, unless in use, or made from the pane's ID.
func placeIDs(place Place, pane string, inUse map[string]bool) (Place, error) {
	for _, given := range []string{place.Split, place.Stack} {
		if given != "" && (inUse[given] || given == pane) {
			return place, fail(api.CodeIDInUse, "the ID %q is in use in the desk", given)
		}
	}
	if place.Split == "" {
		place.Split = freeID("split-"+pane, inUse)
	}
	if place.Stack == "" {
		place.Stack = freeID("stack-"+pane, inUse)
	}
	return place, nil
}

// checkPlace answers whether pane, which is in l when moving, can go at
// place, as tree.ts's canPlaceIn and the place rule decide.
func checkPlace(l Layout, r rule, pane string, place Place, moving bool) (Node, error) {
	target, ok := findNode(l.Root, place.Target)
	if !ok {
		return Node{}, fail(api.CodeNotFound, "the layout has no node %q", place.Target)
	}
	if place.Kind == Beside && place.Edge == "" {
		return Node{}, fail(api.CodeInvalid, "a place beside a node needs an edge")
	}
	if moving {
		group, _ := findGroup(l.Root, pane)
		if place.Kind == Beside && group.Kind == KindPane && target.ID == group.ID {
			return Node{}, fail(api.CodeRefused, "pane %s can't go beside itself", pane)
		}
		if into, found := findGroup(l.Root, place.Target); place.Kind == Into && found && into.ID == group.ID {
			return Node{}, fail(api.CodeRefused, "pane %s is in that group already", pane)
		}
	}
	if !r.canPlace(l.Root, pane, place) {
		if place.Kind == Into {
			return Node{}, fail(api.CodeRefused, "%s takes panes only beside others", r.what)
		}
		return Node{}, fail(api.CodeRefused, "%s holds up to %d groups", r.what, r.groups)
	}
	return target, nil
}

func openPane(d *Desk, l *Layout, r rule, op Op) error {
	if op.NewPane == nil || op.Place == nil {
		return fail(api.CodeInvalid, "pane.open needs new_pane and place")
	}
	if r.into {
		return fail(api.CodeInvalid, "a bench's panes come and go with its tabs: add them with bench.add")
	}
	inUse := idsInUse(d)
	if err := checkNewID(op.NewPane.ID, inUse); err != nil {
		return err
	}
	if err := r.checkContent(op.NewPane.Content); err != nil {
		return err
	}
	if c := op.NewPane.Content; c.Kind == ContentChat && openChats(d)[c.Chat] {
		return fail(api.CodeOpen, "chat %s is open in the desk already", c.Chat)
	}
	pane := Node{Kind: KindPane, ID: op.NewPane.ID, Content: op.NewPane.Content}
	return placePane(l, r, pane, *op.Place, inUse)
}

// placePane puts a new pane in l at place.
func placePane(l *Layout, r rule, pane Node, place Place, inUse map[string]bool) error {
	target, err := checkPlace(*l, r, pane.ID, place, false)
	if err != nil {
		return err
	}
	if place.Kind == Into && target.Kind == KindSplit {
		return fail(api.CodeRefused, "a pane goes into a pane or a stack, not into %s", describe(target))
	}
	if place, err = placeIDs(place, pane.ID, inUse); err != nil {
		return err
	}
	*l = reveal(normalize(Layout{Root: insert(l.Root, pane, place), Zoom: l.Zoom}), pane.ID)
	return nil
}

func movePane(d *Desk, l *Layout, r rule, pane Node, given *Place) error {
	if given == nil {
		return fail(api.CodeInvalid, "pane.move needs a place")
	}
	if len(listPanes(l.Root)) == 1 {
		return fail(api.CodeRefused, "pane %s is the layout's only pane", pane.ID)
	}
	target, err := checkPlace(*l, r, pane.ID, *given, true)
	if err != nil {
		return err
	}
	place, err := placeIDs(*given, pane.ID, idsInUse(d))
	if err != nil {
		return err
	}
	at := slices.IndexFunc(listPanes(target), func(p Node) bool { return p.ID != pane.ID })
	anchor := listPanes(target)[at]
	removed, _ := removePane(l.Root, pane.ID)
	flat := normalizeRoot(removed)
	place.Target = anchor.ID
	if _, ok := findNode(flat, target.ID); ok && place.Kind == Beside {
		place.Target = target.ID
	}
	*l = reveal(normalize(Layout{Root: insert(flat, pane, place)}), pane.ID)
	return nil
}

func checkNewID(given string, inUse map[string]bool) error {
	switch {
	case given == "":
		return fail(api.CodeInvalid, "give an ID")
	case inUse[given]:
		return fail(api.CodeIDInUse, "the ID %q is in use in the desk", given)
	}
	return nil
}

// checkLayout checks a layout given whole, by its rule, and marks its IDs in use.
func checkLayout(l Layout, r rule, inUse map[string]bool) error {
	var walk func(Node) error
	walk = func(node Node) error {
		if err := checkNewID(node.ID, inUse); err != nil {
			return err
		}
		inUse[node.ID] = true
		switch node.Kind {
		case KindPane:
			if len(node.Panes) > 0 || len(node.Children) > 0 || node.Active != "" || node.Direction != "" {
				return fail(api.CodeInvalid, "pane %s has only an ID and content", node.ID)
			}
			return r.checkContent(node.Content)
		case KindStack:
			switch {
			case !r.into:
				return fail(api.CodeInvalid, "stack %s can't be there: %s has stacks only of panes, outside stacks", node.ID, r.what)
			case len(node.Panes) < 2 || !hasPane(node, node.Active):
				return fail(api.CodeInvalid, "stack %s has two or more panes, and active names one", node.ID)
			case node.Content != Content{} || len(node.Children) > 0 || node.Direction != "":
				return fail(api.CodeInvalid, "stack %s has only an ID, panes and active", node.ID)
			}
			for _, pane := range node.Panes {
				if pane.Kind != KindPane {
					return fail(api.CodeInvalid, "stack %s holds only panes", node.ID)
				}
				if err := walk(pane); err != nil {
					return err
				}
			}
			return nil
		}
		switch {
		case len(node.Children) < 2 || node.Direction == "":
			return fail(api.CodeInvalid, "split %s has two or more children and a direction", node.ID)
		case node.Content != Content{} || len(node.Panes) > 0 || node.Active != "":
			return fail(api.CodeInvalid, "split %s has only an ID, a direction and children", node.ID)
		}
		for _, child := range node.Children {
			if err := walk(child.Node); err != nil {
				return err
			}
		}
		return nil
	}
	if err := walk(l.Root); err != nil {
		return err
	}
	if _, ok := findPane(l.Root, l.Zoom); l.Zoom != "" && !ok {
		return fail(api.CodeInvalid, "zoom names pane %q, which isn't in the layout", l.Zoom)
	}
	if groups := len(listGroups(l.Root)); groups > r.groups {
		return fail(api.CodeRefused, "%s holds up to %d groups, not %d", r.what, r.groups, groups)
	}
	return nil
}

func openTab(d *Desk, op Op) error {
	if op.NewTab == nil {
		return fail(api.CodeInvalid, "tab.open needs new_tab")
	}
	tab := *op.NewTab
	inUse := idsInUse(d)
	if err := checkNewID(tab.ID, inUse); err != nil {
		return err
	}
	inUse[tab.ID] = true
	if err := checkLayout(tab.Layout, chatRule, inUse); err != nil {
		return err
	}
	open := openChats(d)
	for _, pane := range listPanes(tab.Layout.Root) {
		if pane.Content.Kind == ContentChat {
			if open[pane.Content.Chat] {
				return fail(api.CodeOpen, "chat %s is open in the desk already", pane.Content.Chat)
			}
			open[pane.Content.Chat] = true
		}
	}
	tab.Layout = normalize(tab.Layout)
	at := len(d.Tabs)
	if op.Index != nil {
		at = max(0, min(at, *op.Index))
	}
	d.Tabs = slices.Insert(d.Tabs, at, tab)
	return nil
}

// slotOf is the slot tab shows in: EditorSlot for the Editor and files, and
// its own ID for any other tab.
func slotOf(tab BenchTab) string {
	if tab.Kind == BenchEditor || tab.Kind == BenchFile {
		return EditorSlot
	}
	return tab.ID
}

// slotKind is the kind a slot shows: the files show in the Editor.
func slotKind(tabs []BenchTab, slot string) BenchKind {
	if slot == EditorSlot {
		return BenchEditor
	}
	at := slices.IndexFunc(tabs, func(t BenchTab) bool { return t.ID == slot })
	return tabs[at].Kind
}

// checkBenchTab checks that tab sets the fields of its kind, and only those.
func checkBenchTab(tab BenchTab) error {
	if tab.ID == EditorSlot {
		return fail(api.CodeInvalid, "%q is the Editor's slot, not a tab's ID", EditorSlot)
	}
	fields := BenchTab{ID: tab.ID, Kind: tab.Kind}
	ok := true
	switch tab.Kind {
	case BenchTerminal:
		fields.Terminal, fields.Owner = tab.Terminal, tab.Owner
		ok = tab.Terminal != id.Terminal{} && (tab.Owner == OwnerUser || tab.Owner == OwnerJob)
	case BenchChanges:
		fields.Scope = tab.Scope
		switch scope := tab.Scope; scope.Kind {
		case ScopeUncommitted, ScopeStaged, ScopeUnstaged, ScopeThread:
			ok = scope == Scope{Kind: scope.Kind}
		case ScopeTurn:
			ok = scope.TurnID != id.Run{} && scope.OID == "" && scope.Base == ""
		case ScopeCommit:
			ok = scope.TurnID == id.Run{} && scope.OID != "" && scope.Base != ""
		default:
			ok = false
		}
	case BenchFile:
		fields.Path, fields.Preview = tab.Path, tab.Preview
		ok = filepath.IsAbs(tab.Path)
	case BenchBrowser:
		fields.URL, fields.Surface = tab.URL, tab.Surface
		ok = tab.URL != ""
	case BenchCanvas:
		fields.Chat, fields.Canvas, fields.Version = tab.Chat, tab.Canvas, tab.Version
		ok = tab.Chat != id.Chat{} && tab.Canvas != "" && tab.Version > 0
	}
	if !ok || fields != tab {
		return fail(api.CodeInvalid, "bench tab %s has the fields of a %s tab, and only those: terminal and owner for a terminal, scope for changes, an absolute path for a file, url for a browser, chat, canvas and version for a canvas", tab.ID, tab.Kind)
	}
	return nil
}

// openBench opens a whole bench given in op, in place of an empty bench for
// the same folder.
func openBench(d *Desk, op Op) error {
	if op.Bench == nil {
		return fail(api.CodeInvalid, "bench.open needs a bench")
	}
	b := *op.Bench
	if !filepath.IsAbs(b.Folder) {
		return fail(api.CodeInvalid, "a bench's folder is an absolute path, not %q", b.Folder)
	}
	at := slices.IndexFunc(d.Benches, func(have Bench) bool { return have.Folder == b.Folder })
	if at >= 0 && len(d.Benches[at].Tabs) > 0 {
		return fail(api.CodeOpen, "the desk has a bench for %q already", b.Folder)
	}
	if at >= 0 {
		d.Benches = slices.Delete(d.Benches, at, at+1)
	}
	inUse := idsInUse(d)
	slots := map[string]bool{}
	for _, tab := range b.Tabs {
		if err := checkBenchTab(tab); err != nil {
			return err
		}
		if err := checkNewID(tab.ID, inUse); err != nil {
			return err
		}
		inUse[tab.ID], slots[slotOf(tab)] = true, true
	}
	if (b.Layout == nil) != (len(b.Tabs) == 0) {
		return fail(api.CodeInvalid, "a bench has a layout when it has tabs, and only then")
	}
	if b.Layout != nil {
		if err := checkLayout(*b.Layout, benchRule, inUse); err != nil {
			return err
		}
		visible := map[string]bool{}
		for _, pane := range listPanes(b.Layout.Root) {
			if !slots[pane.Content.Slot] || visible[pane.Content.Slot] {
				return fail(api.CodeInvalid, "a bench's layout has a pane for each slot of its tabs, and only one")
			}
			visible[pane.Content.Slot] = true
		}
		if len(visible) != len(slots) {
			return fail(api.CodeInvalid, "a bench's layout has a pane for each slot of its tabs, and only one")
		}
		normalized := normalize(*b.Layout)
		b.Layout = &normalized
	}
	d.Benches = append(d.Benches, b)
	return nil
}

// addBenchTab adds a tab to a folder's bench. When the tab's slot has no pane,
// it adds one at the place given, or else into the first group that holds a
// slot of the same kind, or else into the first group that shows.
func addBenchTab(d *Desk, op Op) error {
	if op.BenchTab == nil {
		return fail(api.CodeInvalid, "bench.add needs bench_tab")
	}
	tab := *op.BenchTab
	if !filepath.IsAbs(op.Folder) {
		return fail(api.CodeInvalid, "a bench's folder is an absolute path, not %q", op.Folder)
	}
	if err := checkBenchTab(tab); err != nil {
		return err
	}
	inUse := idsInUse(d)
	if err := checkNewID(tab.ID, inUse); err != nil {
		return err
	}
	inUse[tab.ID] = true
	paneID := op.Pane
	if paneID == "" {
		paneID = freeID("pane-"+tab.ID, inUse)
	} else if err := checkNewID(paneID, inUse); err != nil {
		return err
	}
	at := slices.IndexFunc(d.Benches, func(b Bench) bool { return b.Folder == op.Folder })
	if at < 0 {
		d.Benches = append(d.Benches, Bench{Folder: op.Folder})
		at = len(d.Benches) - 1
	}
	b := &d.Benches[at]
	slot := slotOf(tab)
	b.Tabs = append(b.Tabs, tab)
	if b.Layout != nil && slices.ContainsFunc(listPanes(b.Layout.Root), func(p Node) bool { return p.Content.Slot == slot }) {
		return nil
	}
	pane := Node{Kind: KindPane, ID: paneID, Content: Content{Slot: slot}}
	if b.Layout == nil {
		b.Layout = &Layout{Root: pane}
		return nil
	}
	if op.Place != nil {
		return placePane(b.Layout, benchRule, pane, *op.Place, inUse)
	}
	kind := slotKind(b.Tabs, slot)
	groups := listGroups(b.Layout.Root)
	group := groups[0]
	if visible := visibleGroups(*b.Layout); len(visible) > 0 {
		group = visible[0]
	}
	if kin := slices.IndexFunc(groups, func(g Node) bool {
		return slices.ContainsFunc(listPanes(g), func(p Node) bool { return slotKind(b.Tabs, p.Content.Slot) == kind })
	}); kin >= 0 {
		group = groups[kin]
	}
	return placePane(b.Layout, benchRule, pane, Place{Kind: Into, Target: group.ID}, inUse)
}

// closeBenchTab takes a tab out of its bench, and its slot's pane when no
// tab is left in the slot.
func closeBenchTab(b *Bench, tab string) error {
	at := slices.IndexFunc(b.Tabs, func(t BenchTab) bool { return t.ID == tab })
	if at < 0 {
		return fail(api.CodeNotFound, "the bench for %q has no tab %q", b.Folder, tab)
	}
	slot := slotOf(b.Tabs[at])
	b.Tabs = slices.Delete(b.Tabs, at, at+1)
	if slices.ContainsFunc(b.Tabs, func(t BenchTab) bool { return slotOf(t) == slot }) {
		return nil
	}
	panes := listPanes(b.Layout.Root)
	i := slices.IndexFunc(panes, func(p Node) bool { return p.Content.Slot == slot })
	if len(panes) == 1 {
		b.Layout = nil
		return nil
	}
	root, _ := removePane(b.Layout.Root, panes[i].ID)
	normalized := normalize(Layout{Root: root, Zoom: b.Layout.Zoom})
	b.Layout = &normalized
	return nil
}

func setBenchTab(d *Desk, op Op) error {
	b, err := findBench(d, op.Folder)
	if err != nil {
		return err
	}
	at := slices.IndexFunc(b.Tabs, func(t BenchTab) bool { return t.ID == op.Tab })
	if at < 0 {
		return fail(api.CodeNotFound, "the bench for %q has no tab %q", op.Folder, op.Tab)
	}
	if op.Patch == nil || *op.Patch == (Patch{}) {
		return fail(api.CodeInvalid, "bench.set needs a patch")
	}
	tab, patch := b.Tabs[at], *op.Patch
	if patch.Scope != (Scope{}) {
		tab.Scope = patch.Scope
	}
	if patch.Path != "" {
		tab.Path = patch.Path
	}
	if patch.Preview != nil {
		tab.Preview = *patch.Preview
	}
	if patch.URL != "" {
		tab.URL = patch.URL
	}
	if err := checkBenchTab(tab); err != nil {
		return fail(api.CodeInvalid, "bench.set changes only the fields of the tab's kind: scope for changes, path and preview for a file, url for a browser")
	}
	b.Tabs[at] = tab
	return nil
}

// forget closes in d what gone names: the panes of its chats, any tab those
// leave empty, and the bench tabs of its terminals. It reports whether
// anything changed.
func forget(d *Desk, gone store.Gone) bool {
	changed := false
	tabs := d.Tabs[:0]
	for _, tab := range d.Tabs {
		for _, pane := range listPanes(tab.Layout.Root) {
			if pane.Content.Kind != ContentChat || !slices.Contains(gone.Chats, pane.Content.Chat) {
				continue
			}
			changed = true
			root, left := removePane(tab.Layout.Root, pane.ID)
			if !left {
				tab.ID = ""
				break
			}
			tab.Layout = normalize(Layout{Root: root, Zoom: tab.Layout.Zoom})
		}
		if tab.ID != "" {
			tabs = append(tabs, tab)
		}
	}
	d.Tabs = tabs
	for i := range d.Benches {
		b := &d.Benches[i]
		for _, tab := range slices.Clone(b.Tabs) {
			if tab.Kind == BenchTerminal && slices.Contains(gone.Terminals, tab.Terminal) {
				changed = true
				_ = closeBenchTab(b, tab.ID)
			}
		}
	}
	return changed
}
