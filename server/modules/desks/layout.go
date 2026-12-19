package desks

import (
	"encoding/json/jsontext"
	"encoding/json/v2"
	"slices"

	"github.com/google/jsonschema-go/jsonschema"

	"github.com/interfaces-lab/nyte/server/internal/id"
)

// A layout is a tree of panes, stacks of panes that show one at a time, and
// splits that lay their children in a row or a column. It is the tree of the
// desktop's layout kit, without focus, and every function here does what the
// kit does, so a client and the server reach the same tree from the same ops.

// NodeKind says what a Node is.
type NodeKind string

// The kinds of node are a pane, which shows content, a stack of panes that
// shows one at a time, and a split, which lays its children in a row or a
// column.
const (
	KindPane  NodeKind = "pane"
	KindStack NodeKind = "stack"
	KindSplit NodeKind = "split"
)

// Direction is the way a split lays its children.
type Direction string

// The directions of a split: side by side, or one above the other.
const (
	Row    Direction = "row"
	Column Direction = "column"
)

// Edge is the edge of a node that a pane goes beside.
type Edge string

// The edges of a node. Start and end are left and right in a left-to-right
// layout.
const (
	EdgeStart  Edge = "start"
	EdgeEnd    Edge = "end"
	EdgeTop    Edge = "top"
	EdgeBottom Edge = "bottom"
)

// JSONSchema returns the JSON Schema the API checks an Edge against.
func (Edge) JSONSchema() *jsonschema.Schema {
	return &jsonschema.Schema{Type: "string", Enum: []any{EdgeStart, EdgeEnd, EdgeTop, EdgeBottom}}
}

// Size is a weight shared with a split's other weighted children, or with Px
// a fixed length in pixels. On the wire it is a number, or {"px": number}.
type Size struct {
	// Value is the weight, or the length in pixels when Px is set.
	Value float64
	// Px makes Value a fixed length in pixels.
	Px bool
}

// MarshalJSONTo writes s as a number, or as {"px": number} for a fixed
// length.
func (s Size) MarshalJSONTo(enc *jsontext.Encoder) error {
	if s.Px {
		return json.MarshalEncode(enc, struct {
			Px float64 `json:"px"`
		}{s.Value})
	}
	return json.MarshalEncode(enc, s.Value)
}

// UnmarshalJSONFrom reads what MarshalJSONTo writes.
func (s *Size) UnmarshalJSONFrom(dec *jsontext.Decoder) error {
	if dec.PeekKind() == '{' {
		var fixed struct {
			Px float64 `json:"px"`
		}
		if err := json.UnmarshalDecode(dec, &fixed); err != nil {
			return err
		}
		*s = Size{Value: fixed.Px, Px: true}
		return nil
	}
	*s = Size{}
	return json.UnmarshalDecode(dec, &s.Value)
}

func sizeSchema() *jsonschema.Schema {
	return &jsonschema.Schema{
		Types:                []string{"number", "object"},
		Description:          "a weight shared with the split's other weighted children, or a fixed length in pixels",
		Minimum:              new(0.0),
		Properties:           map[string]*jsonschema.Schema{"px": {Type: "number", Minimum: new(0.0)}},
		Required:             []string{"px"},
		AdditionalProperties: &jsonschema.Schema{Not: &jsonschema.Schema{}},
	}
}

// JSONSchema returns the JSON Schema the API checks a Size against.
func (Size) JSONSchema() *jsonschema.Schema { return sizeSchema() }

// ContentKind says what a chat tab's pane shows.
type ContentKind string

// The content of a chat tab's pane: a chat, or the draft of a chat not
// started yet.
const (
	ContentChat  ContentKind = "chat"
	ContentDraft ContentKind = "draft"
)

// Content is what a pane shows. A chat tab's pane shows a chat or a draft,
// written as an object. A bench's pane shows a slot, written as a string: the
// ID of the bench tab it shows, or "editor" for the Editor and the files.
type Content struct {
	// Kind is ContentChat or ContentDraft for a chat tab's pane, and empty
	// for a bench's pane.
	Kind ContentKind
	// Chat is the chat a ContentChat pane shows.
	Chat id.Chat
	// Draft is the ID of the draft a ContentDraft pane shows.
	Draft string
	// StartedAt is when the draft started, in milliseconds since 1970.
	StartedAt int64
	// Slot is the slot a bench's pane shows.
	Slot string
}

type contentObject struct {
	Kind      ContentKind `json:"kind"`
	Chat      id.Chat     `json:"chat,omitzero"`
	Draft     string      `json:"draft,omitzero"`
	StartedAt int64       `json:"started_at,omitzero"`
}

// MarshalJSONTo writes c as an object for a chat or a draft, and as a string
// for a slot.
func (c Content) MarshalJSONTo(enc *jsontext.Encoder) error {
	if c.Kind == "" {
		return json.MarshalEncode(enc, c.Slot)
	}
	return json.MarshalEncode(enc, contentObject{Kind: c.Kind, Chat: c.Chat, Draft: c.Draft, StartedAt: c.StartedAt})
}

// UnmarshalJSONFrom reads what MarshalJSONTo writes.
func (c *Content) UnmarshalJSONFrom(dec *jsontext.Decoder) error {
	*c = Content{}
	if dec.PeekKind() == '"' {
		return json.UnmarshalDecode(dec, &c.Slot)
	}
	var object contentObject
	if err := json.UnmarshalDecode(dec, &object); err != nil {
		return err
	}
	*c = Content{Kind: object.Kind, Chat: object.Chat, Draft: object.Draft, StartedAt: object.StartedAt}
	return nil
}

func contentSchema() *jsonschema.Schema {
	return &jsonschema.Schema{
		Types:       []string{"object", "string"},
		Description: "a chat tab's pane shows a chat or a draft; a bench's pane shows a slot, the ID of the bench tab it shows or editor for the Editor and the files",
		Properties: map[string]*jsonschema.Schema{
			"kind":       {Type: "string", Enum: []any{ContentChat, ContentDraft}},
			"chat":       id.Chat{}.JSONSchema(),
			"draft":      {Type: "string"},
			"started_at": {Type: "integer", Description: "when the draft started, in milliseconds since 1970"},
		},
		Required:             []string{"kind"},
		AdditionalProperties: &jsonschema.Schema{Not: &jsonschema.Schema{}},
	}
}

// JSONSchema returns the JSON Schema the API checks a Content against.
func (Content) JSONSchema() *jsonschema.Schema { return contentSchema() }

// String describes c for an error message, such as chat chat_ and its UUID.
func (c Content) String() string {
	switch c.Kind {
	case ContentChat:
		return "chat " + c.Chat.String()
	case ContentDraft:
		return "draft " + c.Draft
	}
	return "slot " + c.Slot
}

// Node is a pane, a stack or a split. A pane has content, a stack has its
// panes and the one that shows, and a split has a direction and children.
type Node struct {
	Kind NodeKind `json:"kind"`
	ID   string   `json:"id"`
	// Content is what a pane shows.
	Content Content `json:"content,omitzero"`
	// Panes are a stack's panes, two or more.
	Panes []Node `json:"panes,omitzero"`
	// Active is the ID of the pane a stack shows.
	Active string `json:"active,omitzero"`
	// Direction is the way a split lays its children.
	Direction Direction `json:"direction,omitzero"`
	// Children are a split's children, two or more.
	Children []Child `json:"children,omitzero"`
}

// Child is a child of a split, with its size. A collapsed child is folded to
// nothing along the split and keeps its size for later.
type Child struct {
	Node      Node `json:"node"`
	Size      Size `json:"size"`
	Collapsed bool `json:"collapsed,omitzero"`
}

const nodeRef = "#/$defs/desks.Node"

// JSONSchema describes the tree by referring to itself, so Node is a scalar
// to the API: its schema is this one, not one made from its fields.
func (Node) JSONSchema() *jsonschema.Schema {
	ref := func() *jsonschema.Schema { return &jsonschema.Schema{Ref: nodeRef} }
	closed := func() *jsonschema.Schema { return &jsonschema.Schema{Not: &jsonschema.Schema{}} }
	return &jsonschema.Schema{
		Type:        "object",
		Description: "a pane, which shows content; a stack of two or more panes, of which active shows; or a split of two or more children laid in a row or a column",
		Properties: map[string]*jsonschema.Schema{
			"kind":      {Type: "string", Enum: []any{KindPane, KindStack, KindSplit}},
			"id":        {Type: "string", MinLength: new(1)},
			"content":   contentSchema(),
			"panes":     {Type: "array", Items: ref()},
			"active":    {Type: "string"},
			"direction": {Type: "string", Enum: []any{Row, Column}},
			"children": {Type: "array", Items: &jsonschema.Schema{
				Type: "object",
				Properties: map[string]*jsonschema.Schema{
					"node":      ref(),
					"size":      sizeSchema(),
					"collapsed": {Type: "boolean", Description: "folded to nothing along the split; it keeps its size for later"},
				},
				Required:             []string{"node", "size"},
				AdditionalProperties: closed(),
			}},
		},
		Required:             []string{"kind", "id"},
		AdditionalProperties: closed(),
	}
}

// Layout is a tree and the pane whose group fills it while zoomed.
type Layout struct {
	Root Node   `json:"root"`
	Zoom string `json:"zoom,omitzero" jsonschema:"the pane whose group fills the layout; absent when none does"`
}

// PlaceKind says whether a Place is beside a node or into a stack.
type PlaceKind string

// The kinds of place: beside a node, at one of its edges, or into a pane's or
// a stack's panes.
const (
	Beside PlaceKind = "beside"
	Into   PlaceKind = "into"
)

// JSONSchema returns the JSON Schema the API checks a PlaceKind against.
func (PlaceKind) JSONSchema() *jsonschema.Schema {
	return &jsonschema.Schema{Type: "string", Enum: []any{Beside, Into}}
}

// Place is where a pane goes: beside a node, or into the stack of a pane.
type Place struct {
	Kind   PlaceKind `json:"kind"`
	Target string    `json:"target" jsonschema:"beside: a node, where a pane of a stack means its stack and the root means an edge of the layout; into: a pane, or a stack"`
	Edge   Edge      `json:"edge,omitzero" jsonschema:"beside: the target's edge the pane goes at"`
	Size   *Size     `json:"size,omitzero" jsonschema:"beside: the new child's size; without it, it takes half of the target's"`
	Index  *int      `json:"index,omitzero" jsonschema:"into: where among the stack's panes, from 0; without it, last"`
	Split  string    `json:"split,omitzero" jsonschema:"the ID of the split made when the place wraps a node in a new one; without it, split- and the pane's ID"`
	Stack  string    `json:"stack,omitzero" jsonschema:"the ID of the stack made when the place turns a pane into a stack; without it, stack- and the pane's ID"`
}

// edgeAxis is the direction of the split that puts a node beside edge.
func edgeAxis(edge Edge) Direction {
	if edge == EdgeStart || edge == EdgeEnd {
		return Row
	}
	return Column
}

// before reports whether a node placed at edge comes before its target.
func before(edge Edge) bool {
	return edge == EdgeStart || edge == EdgeTop
}

// listPanes lists every pane, the hidden ones of stacks included, in tree order.
func listPanes(node Node) []Node {
	switch node.Kind {
	case KindPane:
		return []Node{node}
	case KindStack:
		return node.Panes
	}
	var panes []Node
	for _, child := range node.Children {
		panes = append(panes, listPanes(child.Node)...)
	}
	return panes
}

// listGroups lists every pane or stack in tree order.
func listGroups(node Node) []Node {
	if node.Kind != KindSplit {
		return []Node{node}
	}
	var groups []Node
	for _, child := range node.Children {
		groups = append(groups, listGroups(child.Node)...)
	}
	return groups
}

func hasPane(node Node, pane string) bool {
	return slices.ContainsFunc(listPanes(node), func(p Node) bool { return p.ID == pane })
}

func findPane(root Node, pane string) (Node, bool) {
	at := slices.IndexFunc(listPanes(root), func(p Node) bool { return p.ID == pane })
	if at < 0 {
		return Node{}, false
	}
	return listPanes(root)[at], true
}

// findGroup finds the pane, or the stack holding it. A stack's own ID finds
// nothing.
func findGroup(root Node, pane string) (Node, bool) {
	for _, group := range listGroups(root) {
		if group.Kind == KindPane && group.ID == pane || group.Kind == KindStack && hasPane(group, pane) {
			return group, true
		}
	}
	return Node{}, false
}

// findNode finds the node of an ID. A pane in a stack finds its stack.
func findNode(node Node, nodeID string) (Node, bool) {
	if node.ID == nodeID {
		return node, true
	}
	switch node.Kind {
	case KindStack:
		return node, hasPane(node, nodeID)
	case KindPane:
		return Node{}, false
	}
	for _, child := range node.Children {
		if found, ok := findNode(child.Node, nodeID); ok {
			return found, true
		}
	}
	return Node{}, false
}

// visibleGroups lists the groups that show, in visual order: none folded
// away, and only the zoomed one while zoomed.
func visibleGroups(l Layout) []Node {
	if l.Zoom != "" {
		if zoomed, ok := findGroup(l.Root, l.Zoom); ok {
			return []Node{zoomed}
		}
	}
	var walk func(Node) []Node
	walk = func(node Node) []Node {
		if node.Kind != KindSplit {
			return []Node{node}
		}
		var groups []Node
		for _, child := range node.Children {
			if !child.Collapsed {
				groups = append(groups, walk(child.Node)...)
			}
		}
		return groups
	}
	return walk(l.Root)
}

// mapNode returns node with update applied to the node of nodeID, which may
// be node itself or a group inside a split. It doesn't look inside stacks.
func mapNode(node Node, nodeID string, update func(Node) Node) Node {
	if node.ID == nodeID {
		return update(node)
	}
	if node.Kind != KindSplit {
		return node
	}
	return mapChildren(node, func(child Node) Node { return mapNode(child, nodeID, update) })
}

// mapChildren returns split with update applied to each child's node.
func mapChildren(split Node, update func(Node) Node) Node {
	children := make([]Child, len(split.Children))
	for i, child := range split.Children {
		children[i] = child
		children[i].Node = update(child.Node)
	}
	split.Children = children
	return split
}

// setContent gives the pane of an ID other content, in its stack or alone.
func setContent(root Node, pane string, content Content) Node {
	group, _ := findGroup(root, pane)
	return mapNode(root, group.ID, func(node Node) Node {
		if node.Kind == KindPane {
			node.Content = content
			return node
		}
		panes := slices.Clone(node.Panes)
		for i := range panes {
			if panes[i].ID == pane {
				panes[i].Content = content
			}
		}
		node.Panes = panes
		return node
	})
}

// reveal is tree.ts's focus without the focus list: the stack holding the
// pane shows it, the collapsed splits around it unfold, and a zoom on
// another group ends.
func reveal(l Layout, pane string) Layout {
	group, _ := findGroup(l.Root, pane)
	root := l.Root
	if group.Kind == KindStack && group.Active != pane {
		root = mapNode(root, group.ID, func(node Node) Node {
			node.Active = pane
			return node
		})
	}
	zoom := l.Zoom
	if zoomed, _ := findGroup(l.Root, zoom); zoomed.ID != group.ID {
		zoom = ""
	}
	return Layout{Root: expandAround(root, group.ID), Zoom: zoom}
}

// expandAround unfolds every collapsed split child on the way to the node of
// nodeID.
func expandAround(node Node, nodeID string) Node {
	if node.Kind != KindSplit {
		return node
	}
	children := make([]Child, len(node.Children))
	for i, child := range node.Children {
		children[i] = child
		if _, ok := findNode(child.Node, nodeID); ok {
			children[i] = Child{Node: expandAround(child.Node, nodeID), Size: child.Size}
		}
	}
	node.Children = children
	return node
}

// insert puts pane at place, which names a target in root.
func insert(root, pane Node, place Place) Node {
	target, _ := findNode(root, place.Target)
	if place.Kind == Into {
		if target.Kind == KindPane {
			panes := []Node{target, pane}
			if place.Index != nil && *place.Index == 0 {
				panes = []Node{pane, target}
			}
			return mapNode(root, target.ID, func(Node) Node {
				return Node{Kind: KindStack, ID: place.Stack, Panes: panes, Active: pane.ID}
			})
		}
		at := len(target.Panes)
		if place.Index != nil {
			at = max(0, min(at, *place.Index))
		}
		return mapNode(root, target.ID, func(stack Node) Node {
			stack.Panes = slices.Insert(slices.Clone(stack.Panes), at, pane)
			stack.Active = pane.ID
			return stack
		})
	}
	return besideNode(root, target.ID, pane, place)
}

// besideNode puts pane at an edge of the node of targetID. It joins a split
// that runs the same way, the target or the split around it, and wraps the
// target in a new split otherwise.
func besideNode(node Node, targetID string, pane Node, place Place) Node {
	direction := edgeAxis(place.Edge)
	if node.ID == targetID {
		if node.Kind == KindSplit && node.Direction == direction {
			added := Child{Node: pane, Size: Size{Value: meanWeight(node.Children)}}
			if place.Size != nil {
				added.Size = *place.Size
			}
			if before(place.Edge) {
				node.Children = slices.Concat([]Child{added}, node.Children)
			} else {
				node.Children = slices.Concat(node.Children, []Child{added})
			}
			return node
		}
		return wrap(node, pane, place)
	}
	if node.Kind != KindSplit {
		return node
	}
	index := slices.IndexFunc(node.Children, func(child Child) bool { return child.Node.ID == targetID })
	if index < 0 {
		return mapChildren(node, func(child Node) Node { return besideNode(child, targetID, pane, place) })
	}
	sibling := node.Children[index]
	if node.Direction != direction {
		children := slices.Clone(node.Children)
		children[index].Node = wrap(sibling.Node, pane, place)
		node.Children = children
		return node
	}
	keptSize, addedSize := splitSize(sibling.Size, place.Size, node.Children)
	added := Child{Node: pane, Size: addedSize}
	kept := sibling
	kept.Size = keptSize
	pair := []Child{kept, added}
	if before(place.Edge) {
		pair = []Child{added, kept}
	}
	node.Children = slices.Concat(node.Children[:index], pair, node.Children[index+1:])
	return node
}

// wrap returns a new split of node and pane, with pane at the edge of place.
func wrap(node, pane Node, place Place) Node {
	added := Child{Node: pane, Size: Size{Value: 1}}
	if place.Size != nil {
		added.Size = *place.Size
	}
	kept := Child{Node: node, Size: Size{Value: 1}}
	children := []Child{kept, added}
	if before(place.Edge) {
		children = []Child{added, kept}
	}
	return Node{Kind: KindSplit, ID: place.Split, Direction: edgeAxis(place.Edge), Children: children}
}

// splitSize shares the target's size with the pane placed beside it. A
// requested size is the pane's, and comes out of the target's weight when
// both are weights. Without one, a weight is halved between them, and a fixed
// length stays the target's while the pane takes the mean weight.
func splitSize(target Size, requested *Size, siblings []Child) (kept, added Size) {
	if requested != nil {
		if !target.Px && !requested.Px {
			return Size{Value: max(0, target.Value-requested.Value)}, *requested
		}
		return target, *requested
	}
	if !target.Px {
		return Size{Value: target.Value / 2}, Size{Value: target.Value / 2}
	}
	return target, Size{Value: meanWeight(siblings)}
}

// meanWeight is the mean weight of the weighted children, or 1 when none is.
func meanWeight(children []Child) float64 {
	var sum float64
	var count int
	for _, child := range children {
		if !child.Size.Px {
			sum += child.Size.Value
			count++
		}
	}
	if count == 0 {
		return 1
	}
	return sum / float64(count)
}

// removePane takes the pane out of node, and reports false when nothing of
// node is left. A stack then shows the pane after it, or else the one before.
// A split's child that empties gives its weight to the sibling before it, or
// else the one after.
func removePane(node Node, pane string) (Node, bool) {
	switch node.Kind {
	case KindPane:
		return node, node.ID != pane
	case KindStack:
		index := slices.IndexFunc(node.Panes, func(p Node) bool { return p.ID == pane })
		panes := slices.Delete(slices.Clone(node.Panes), index, index+1)
		if len(panes) == 1 {
			return panes[0], true
		}
		if node.Active == pane {
			node.Active = panes[min(index, len(panes)-1)].ID
		}
		node.Panes = panes
		return node, true
	}
	at := slices.IndexFunc(node.Children, func(child Child) bool { return hasPane(child.Node, pane) })
	child := node.Children[at]
	if next, ok := removePane(child.Node, pane); ok {
		children := slices.Clone(node.Children)
		children[at].Node = next
		node.Children = children
		return node, true
	}
	heir := 1
	if at > 0 {
		heir = at - 1
	}
	var kept []Child
	for i, entry := range node.Children {
		switch {
		case i == at:
			continue
		case i == heir && !entry.Size.Px && !child.Size.Px:
			entry.Size = Size{Value: entry.Size.Value + child.Size.Value}
		}
		kept = append(kept, entry)
	}
	if len(kept) == 1 {
		return kept[0].Node, true
	}
	node.Children = kept
	return node, true
}

// normalizeRoot keeps the one rule of the tree that ops can break: a split
// holds no split of its own direction unless that child is collapsed. It puts
// such a child's children in its place and shares the child's weight among
// them. checkLayout, insert and removePane keep the other rules: a split has
// two or more children, and a stack has two or more panes with one showing.
func normalizeRoot(node Node) Node {
	if node.Kind != KindSplit {
		return node
	}
	var children []Child
	for _, child := range node.Children {
		inner := normalizeRoot(child.Node)
		if inner.Kind != KindSplit || inner.Direction != node.Direction || child.Collapsed {
			child.Node = inner
			children = append(children, child)
			continue
		}
		var total float64
		for _, entry := range inner.Children {
			if !entry.Size.Px {
				total += entry.Size.Value
			}
		}
		for _, entry := range inner.Children {
			if !entry.Size.Px && !child.Size.Px && total > 0 {
				entry.Size = Size{Value: entry.Size.Value / total * child.Size.Value}
			}
			children = append(children, entry)
		}
	}
	node.Children = children
	return node
}

// normalize applies normalizeRoot, and ends a zoom on a pane that is gone.
func normalize(l Layout) Layout {
	root := normalizeRoot(l.Root)
	zoom := l.Zoom
	if _, ok := findPane(root, zoom); !ok {
		zoom = ""
	}
	return Layout{Root: root, Zoom: zoom}
}

// reorder moves a pane among its stack's panes.
func reorder(l Layout, pane string, index int) Layout {
	group, _ := findGroup(l.Root, pane)
	if group.Kind != KindStack {
		return l
	}
	from := slices.IndexFunc(group.Panes, func(p Node) bool { return p.ID == pane })
	to := max(0, min(len(group.Panes)-1, index))
	moved := group.Panes[from]
	panes := slices.Insert(slices.Delete(slices.Clone(group.Panes), from, from+1), to, moved)
	l.Root = mapNode(l.Root, group.ID, func(stack Node) Node {
		stack.Panes = panes
		return stack
	})
	return l
}

// collapse folds or unfolds the split child that is the node or holds the
// pane of that ID, as tree.ts does: through nested splits by their panes.
func collapse(l Layout, nodeID string, collapsed bool) Layout {
	var fold func(Node) Node
	fold = func(node Node) Node {
		if node.Kind != KindSplit {
			return node
		}
		children := make([]Child, len(node.Children))
		for i, child := range node.Children {
			children[i] = child
			if child.Node.ID != nodeID && !hasPane(child.Node, nodeID) {
				continue
			}
			if child.Node.ID != nodeID && child.Node.Kind == KindSplit {
				children[i].Node = fold(child.Node)
				continue
			}
			children[i].Collapsed = collapsed
		}
		node.Children = children
		return node
	}
	l.Root = fold(l.Root)
	return l
}

// describe names node for an error message, such as "split split-a".
func describe(node Node) string {
	return string(node.Kind) + " " + node.ID
}
