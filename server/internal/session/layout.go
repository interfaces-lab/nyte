package session

import "github.com/interfaces-lab/nyte/server/proto"

type layout struct {
	Windows []proto.Window `json:"windows"`
	Focus   proto.BlockID  `json:"focus,omitempty"`
}

func newLayout() layout {
	return layout{Windows: []proto.Window{{ID: "w1", Layers: []proto.Layer{{ID: "l1"}}}}}
}

func (l layout) insert(beside, id proto.BlockID, direction proto.Direction) layout {
	leaf := &proto.Node{Block: id}
	placed := false
	next := l.mapRoots(func(root *proto.Node) *proto.Node {
		if placed {
			return root
		}
		if beside == "" {
			placed = true
			if root == nil {
				return leaf
			}
			return split(root, leaf, direction)
		}
		root, placed = insertBeside(root, beside, leaf, direction)
		return root
	})
	next.Focus = id
	return next
}

func (l layout) remove(id proto.BlockID, remaining []proto.BlockID) layout {
	next := l.mapRoots(func(root *proto.Node) *proto.Node {
		root, _ = removeLeaf(root, id)
		return root
	})
	if next.Focus == id {
		next.Focus = ""
		if len(remaining) > 0 {
			next.Focus = remaining[len(remaining)-1]
		}
	}
	return next
}

func (l layout) mapRoots(fn func(*proto.Node) *proto.Node) layout {
	windows := make([]proto.Window, len(l.Windows))
	for i, w := range l.Windows {
		layers := make([]proto.Layer, len(w.Layers))
		for j, layer := range w.Layers {
			layers[j] = proto.Layer{ID: layer.ID, Root: fn(layer.Root)}
		}
		windows[i] = proto.Window{ID: w.ID, Layers: layers}
	}
	return layout{Windows: windows, Focus: l.Focus}
}

func split(first, second *proto.Node, direction proto.Direction) *proto.Node {
	return &proto.Node{Split: &proto.Split{Direction: direction, Ratio: 0.5, First: first, Second: second}}
}

func insertBeside(n *proto.Node, beside proto.BlockID, leaf *proto.Node, direction proto.Direction) (*proto.Node, bool) {
	if n == nil {
		return nil, false
	}
	if n.Split == nil {
		if n.Block != beside {
			return n, false
		}
		return split(n, leaf, direction), true
	}
	if first, ok := insertBeside(n.Split.First, beside, leaf, direction); ok {
		return withChildren(n, first, n.Split.Second), true
	}
	if second, ok := insertBeside(n.Split.Second, beside, leaf, direction); ok {
		return withChildren(n, n.Split.First, second), true
	}
	return n, false
}

func removeLeaf(n *proto.Node, id proto.BlockID) (*proto.Node, bool) {
	if n == nil {
		return nil, false
	}
	if n.Split == nil {
		if n.Block != id {
			return n, false
		}
		return nil, true
	}
	if first, ok := removeLeaf(n.Split.First, id); ok {
		if first == nil {
			return n.Split.Second, true
		}
		return withChildren(n, first, n.Split.Second), true
	}
	if second, ok := removeLeaf(n.Split.Second, id); ok {
		if second == nil {
			return n.Split.First, true
		}
		return withChildren(n, n.Split.First, second), true
	}
	return n, false
}

func withChildren(n, first, second *proto.Node) *proto.Node {
	return &proto.Node{Split: &proto.Split{Direction: n.Split.Direction, Ratio: n.Split.Ratio, First: first, Second: second}}
}
