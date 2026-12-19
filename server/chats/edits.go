package chats

import (
	"context"
	"path/filepath"
	"slices"
	"strings"

	"github.com/google/jsonschema-go/jsonschema"

	"github.com/interfaces-lab/nyte/server/internal/id"
	"github.com/interfaces-lab/nyte/server/store"
)

const diffWork = 1 << 24

// Write is a file a tool wrote, with its text before and after. OldText is nil
// when the file didn't exist before, and NewText is nil when the tool removed
// it.
type Write struct {
	Path    string  `json:"path"`
	OldText *string `json:"old_text,omitzero"`
	NewText *string `json:"new_text,omitzero"`
}

// EditStatus says what an edit did to its file.
type EditStatus string

// The statuses of an edit: the file is new, changed or gone.
const (
	EditAdded    EditStatus = "added"
	EditModified EditStatus = "modified"
	EditDeleted  EditStatus = "deleted"
)

// JSONSchema describes an EditStatus as a string that takes one of the
// statuses.
func (EditStatus) JSONSchema() *jsonschema.Schema {
	return &jsonschema.Schema{Type: "string", Enum: []any{EditAdded, EditModified, EditDeleted}}
}

// Edit is a file a tool call changed: how, the lines it added and removed, and
// the IDs of the git blobs that hold its text before and after. Old and New
// are empty when the file was absent then or its blob couldn't be stored.
type Edit struct {
	Path    string     `json:"path"`
	Status  EditStatus `json:"status"`
	Added   int        `json:"added"`
	Removed int        `json:"removed"`
	Old     string     `json:"old,omitzero"`
	New     string     `json:"new,omitzero"`
}

type trees struct{ before, after string }

// record stores what writes changed as blobs of folder's snapshots and returns
// an Edit for each of the first editRecords files they changed, and how many
// more they changed past those. A write that left its file as it was counts
// for nothing.
func (c *Chats) record(ctx context.Context, folder string, writes []Write) (edits []Edit, more int) {
	edits = make([]Edit, 0, min(len(writes), editRecords))
	for _, w := range writes {
		if w.OldText != nil && w.NewText != nil && *w.OldText == *w.NewText {
			continue
		}
		if len(edits) == editRecords {
			more++
			continue
		}
		var before, after string
		edit := Edit{Path: filepath.Clean(w.Path), Status: EditModified}
		switch {
		case w.OldText == nil:
			edit.Status, after = EditAdded, *w.NewText
		case w.NewText == nil:
			edit.Status, before = EditDeleted, *w.OldText
		default:
			before, after = *w.OldText, *w.NewText
		}
		edit.Added, edit.Removed = changedLines(before, after)
		if w.OldText != nil {
			edit.Old = c.folders.Keep(ctx, folder, edit.Path, []byte(*w.OldText))
		}
		if w.NewText != nil {
			edit.New = c.folders.Keep(ctx, folder, edit.Path, []byte(*w.NewText))
		}
		edits = append(edits, edit)
	}
	return edits, more
}

// review tells c.Review what an agent of chat wrote.
func (c *Chats) review(ctx context.Context, chat id.Chat, writes []Write) {
	if c.Review == nil {
		return
	}
	for _, w := range writes {
		c.Review.Written(context.WithoutCancel(ctx), chat, w.Path, w.OldText, w.NewText)
	}
}

func collectEdits(entries []store.Node[Message]) []Edit {
	var edits []Edit
	for _, node := range entries {
		edits = append(edits, node.Body.Edits...)
	}
	return edits
}

func (c *Chats) writeTreesFrom(ctx context.Context, folder string, edits []Edit) trees {
	if len(edits) == 0 {
		return trees{}
	}
	first, last := make(map[string]Edit, len(edits)), make(map[string]Edit, len(edits))
	for _, edit := range edits {
		if _, seen := first[edit.Path]; !seen {
			first[edit.Path] = edit
		}
		last[edit.Path] = edit
	}
	before, after := make(map[string]string, len(first)), make(map[string]string, len(first))
	named := false
	for path, from := range first {
		to := last[path]
		if from.Status != EditAdded && from.Old == "" || to.Status != EditDeleted && to.New == "" {
			continue
		}
		named = true
		if from.Old != "" {
			before[path] = from.Old
		}
		if to.New != "" {
			after[path] = to.New
		}
	}
	if !named {
		return trees{}
	}
	written := trees{before: c.folders.Tree(ctx, folder, before), after: c.folders.Tree(ctx, folder, after)}
	if written.before == "" || written.after == "" {
		return trees{}
	}
	return written
}

func saveCardFrom(ctx context.Context, tx *store.Tx, run store.Run, net trees, batches ...[]Edit) error {
	var files []store.ChangedFile
	var byPath map[string]int
	for _, batch := range batches {
		for _, edit := range batch {
			if byPath == nil {
				byPath = make(map[string]int, len(batch))
			}
			at, ok := byPath[edit.Path]
			if !ok {
				at = len(files)
				byPath[edit.Path] = at
				files = append(files, store.ChangedFile{Path: edit.Path})
			}
			files[at].Added += edit.Added
			files[at].Removed += edit.Removed
		}
	}
	if len(files) == 0 {
		return nil
	}
	return store.SetRunChanges(ctx, tx, run, store.Changes{Files: files, Before: net.before, After: net.after})
}

func changedLines(before, after string) (added, removed int) {
	if before == after {
		return 0, 0
	}
	a, b := slices.Collect(strings.Lines(before)), slices.Collect(strings.Lines(after))
	for len(a) > 0 && len(b) > 0 && a[0] == b[0] {
		a, b = a[1:], b[1:]
	}
	for len(a) > 0 && len(b) > 0 && a[len(a)-1] == b[len(b)-1] {
		a, b = a[:len(a)-1], b[:len(b)-1]
	}
	n, m := len(a), len(b)
	if n+m == 0 {
		return 0, 0
	}
	limit := min(n+m, max(diffWork/(n+m), 1))
	offset := limit + 1
	reach := make([]int, 2*limit+3)
	for steps := 0; steps <= limit; steps++ {
		for k := -steps; k <= steps; k += 2 {
			var x int
			if k == -steps || k != steps && reach[offset+k-1] < reach[offset+k+1] {
				x = reach[offset+k+1]
			} else {
				x = reach[offset+k-1] + 1
			}
			y := x - k
			for x < n && y < m && a[x] == b[y] {
				x, y = x+1, y+1
			}
			reach[offset+k] = x
			if x >= n && y >= m {
				return (steps + m - n) / 2, (steps + n - m) / 2
			}
		}
	}
	return m, n
}
