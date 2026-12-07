package chats

import (
	"context"
	"fmt"
	"path/filepath"
	"slices"
	"strings"

	"github.com/aymanbagabas/go-udiff"
	"github.com/google/jsonschema-go/jsonschema"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/id"
	"github.com/interfaces-lab/nyte/server/store"
)

// patchLimit is the largest patch an edit record keeps. A bigger change, such
// as a file rewritten whole, keeps only its line counts.
const patchLimit = 1 << 20

// Write is what one tool call wrote to one file, as whoever ran the tool
// hands it over: the file's absolute path and its whole text before and
// after. An absent side is no file: OldText for a file the call made, NewText
// for one it removed.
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

// Edit is an edit record: what one finished tool call did to one file. It is
// saved on the call's result, so it belongs to that chat and that run from
// the moment the file was written, whoever else writes to the folder. Added
// and Removed count the lines the write changed. Old and New name the text
// before and after as git blobs, kept in the workspace's own objects; a side
// that is no file has none, and neither has one that couldn't be kept, as
// outside a git repository. Patch is the write as a unified diff with three
// lines of context, as git diff prints a file's hunks, unless it would be
// longer than patchLimit.
type Edit struct {
	Path    string     `json:"path"`
	Status  EditStatus `json:"status"`
	Added   int        `json:"added"`
	Removed int        `json:"removed"`
	Old     string     `json:"old,omitzero"`
	New     string     `json:"new,omitzero"`
	Patch   string     `json:"patch,omitzero"`
}

// trees are a run's net change written as two trees of its folder's
// repository, holding just the files its records name.
type trees struct {
	before, after string
}

// checkWrites refuses writes an engine hands over that can't be records.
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

// record makes the edit records of a tool call's writes, keeping both sides
// of each in the workspace. A write that left its file as it was records
// nothing. It reads and writes files, so it must never run inside a write.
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

		edit.Added, edit.Removed, edit.Patch = diff(folder, edit, before, after)
		edit.Old, edit.New = c.keep(ctx, folder, edit.Path, write.OldText), c.keep(ctx, folder, edit.Path, write.NewText)

		edits = append(edits, edit)
	}

	return edits
}

// keep stores one side of a write, or names nothing for a side that is no
// file.
func (c *Chats) keep(ctx context.Context, folder, path string, text *string) string {
	if c.folders == nil || text == nil {
		return ""
	}

	return c.folders.Keep(ctx, folder, path, []byte(*text))
}

// writeTrees writes the trees of a run's net change. Without them the card
// is still right and only its review is missing, so a failure leaves them
// out. It reads files, so it must never run inside a write.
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

// saveCard saves the run's change card from the edit records of its entries,
// with the trees of its net change once they are written. A run without
// records has no card.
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

// tally makes a run's change card from its entries: each file its edit
// records name, once, in the order the run first changed it, with the lines
// of all its records summed. An edit and its undoing both count, so a line
// added and then removed is +1 −1.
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

// sides are a run's change to each file its records name: the blob the file
// held before the run's first edit of it and after its last, by path, with
// no entry for a side that is no file. A file with a side that wasn't kept is
// left out, because that side can't be named. named says some file could be,
// so that a run whose edits all cancel out still has trees, which show that
// nothing is left changed.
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

// diff counts the lines a write adds and removes, as a line diff counts them,
// and prints it as a patch. A line keeps its newline, so a last line without
// one differs from the same line with one, as it does to git. The patch names
// the file by its path in folder, the way git does inside a repository, and
// a side that is no file as /dev/null.
func diff(folder string, edit Edit, before, after string) (added, removed int, patch string) {
	changes := udiff.Lines(before, after)

	for _, change := range changes {
		removed += lineCount(before[change.Start:change.End])
		added += lineCount(change.New)
	}

	name := edit.Path
	if inside, err := filepath.Rel(folder, edit.Path); err == nil && folder != "" && !strings.HasPrefix(inside, "..") {
		name = inside
	}

	from, to := "a/"+name, "b/"+name

	switch edit.Status {
	case EditAdded:
		from = "/dev/null"
	case EditDeleted:
		to = "/dev/null"
	}

	printed, err := udiff.ToUnified(from, to, before, changes, udiff.DefaultContextLines)
	if err != nil || len(printed) > patchLimit {
		return added, removed, ""
	}

	return added, removed, printed
}

// lineCount is how many lines text holds, counting a last line without a
// newline.
func lineCount(text string) int {
	lines := strings.Count(text, "\n")

	if text != "" && !strings.HasSuffix(text, "\n") {
		lines++
	}

	return lines
}
