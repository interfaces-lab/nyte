package chats

import (
	"context"
	"fmt"
	"path/filepath"
	"slices"
	"strings"

	"github.com/google/jsonschema-go/jsonschema"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/id"
	"github.com/interfaces-lab/nyte/server/store"
)

const diffWork = 1 << 24

type Write struct {
	Path    string  `json:"path"`
	OldText *string `json:"old_text,omitzero"`
	NewText *string `json:"new_text,omitzero"`
}

type EditStatus string

const (
	EditAdded    EditStatus = "added"
	EditModified EditStatus = "modified"
	EditDeleted  EditStatus = "deleted"
)

func (EditStatus) JSONSchema() *jsonschema.Schema {
	return &jsonschema.Schema{Type: "string", Enum: []any{EditAdded, EditModified, EditDeleted}}
}

type Edit struct {
	Path    string     `json:"path"`
	Status  EditStatus `json:"status"`
	Added   int        `json:"added"`
	Removed int        `json:"removed"`
	Old     string     `json:"old,omitzero"`
	New     string     `json:"new,omitzero"`
}

type trees struct {
	before, after string
}

func checkWrites(writes []Write) error {
	for i, write := range writes {
		problem := ""

		switch {
		case !filepath.IsAbs(write.Path):
			problem = fmt.Sprintf("path is %q; give an absolute path", write.Path)
		case write.OldText == nil && write.NewText == nil:
			problem = "give old_text, new_text or both; a write with neither changed no file"
		}

		if problem != "" {
			return &api.Error{Code: api.CodeBadRequest, Message: fmt.Sprintf("runs.result: edits[%d]: %s", i, problem)}
		}
	}

	return nil
}

func (c *Chats) record(ctx context.Context, folder string, writes []Write) []Edit {
	var edits []Edit

	for _, write := range writes {
		var before, after string

		edit := Edit{Path: filepath.Clean(write.Path), Status: EditModified}

		switch {
		case write.OldText == nil:
			edit.Status, after = EditAdded, *write.NewText
		case write.NewText == nil:
			edit.Status, before = EditDeleted, *write.OldText
		case *write.OldText == *write.NewText:
			continue
		default:
			before, after = *write.OldText, *write.NewText
		}

		edit.Added, edit.Removed = changedLines(before, after)
		edit.Old, edit.New = c.keep(ctx, folder, edit.Path, write.OldText), c.keep(ctx, folder, edit.Path, write.NewText)

		edits = append(edits, edit)
	}

	return edits
}

func (c *Chats) keep(ctx context.Context, folder, path string, text *string) string {
	if c.folders == nil || text == nil {
		return ""
	}

	return c.folders.Keep(ctx, folder, path, []byte(*text))
}

func (c *Chats) writeTrees(ctx context.Context, folder string, run id.Run) trees {
	if c.folders == nil {
		return trees{}
	}

	entries, err := store.RunEntries[Message](ctx, c.store, run)
	if err != nil {
		return trees{}
	}

	before, after, named := sides(entries)
	if !named {
		return trees{}
	}

	written := trees{before: c.folders.Tree(ctx, folder, before), after: c.folders.Tree(ctx, folder, after)}

	if written.before == "" || written.after == "" {
		return trees{}
	}

	return written
}

func saveCard(ctx context.Context, tx *store.Tx, run store.Run, net trees) error {
	entries, err := store.RunEntries[Message](ctx, tx, run.ID)
	if err != nil {
		return err
	}

	files := tally(entries)
	if len(files) == 0 {
		return nil
	}

	return store.SetRunChanges(ctx, tx, run, store.Changes{Files: files, Before: net.before, After: net.after})
}

func tally(entries []store.Node[Message]) []store.ChangedFile {
	var files []store.ChangedFile

	for _, node := range entries {
		for _, edit := range node.Body.Edits {
			at := slices.IndexFunc(files, func(file store.ChangedFile) bool { return file.Path == edit.Path })
			if at < 0 {
				at = len(files)
				files = append(files, store.ChangedFile{Path: edit.Path})
			}

			files[at].Added += edit.Added
			files[at].Removed += edit.Removed
		}
	}

	return files
}

func sides(entries []store.Node[Message]) (before, after map[string]string, named bool) {
	first, last := map[string]Edit{}, map[string]Edit{}

	for _, node := range entries {
		for _, edit := range node.Body.Edits {
			if _, seen := first[edit.Path]; !seen {
				first[edit.Path] = edit
			}

			last[edit.Path] = edit
		}
	}

	before, after = map[string]string{}, map[string]string{}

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

	return before, after, named
}

func changedLines(before, after string) (added, removed int) {
	a, b := slices.Collect(strings.Lines(before)), slices.Collect(strings.Lines(after))

	for len(a) > 0 && len(b) > 0 && a[0] == b[0] {
		a, b = a[1:], b[1:]
	}

	for len(a) > 0 && len(b) > 0 && a[len(a)-1] == b[len(b)-1] {
		a, b = a[:len(a)-1], b[:len(b)-1]
	}

	steps, ok := distance(a, b)
	if !ok {
		return len(b), len(a)
	}

	return (steps + len(b) - len(a)) / 2, (steps + len(a) - len(b)) / 2
}

func distance(a, b []string) (int, bool) {
	n, m := len(a), len(b)
	if n+m == 0 {
		return 0, true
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
				return steps, true
			}
		}
	}

	return 0, false
}
