package store

import (
	"cmp"
	"context"
	"database/sql"
	"encoding/json/v2"
	"errors"
	"fmt"
	"math"
	"slices"
	"strings"
	"time"
	"unsafe"

	"modernc.org/sqlite"
	sqlite3 "modernc.org/sqlite/lib"

	"github.com/interfaces-lab/nyte/server/internal/id"
	"github.com/interfaces-lab/nyte/server/store/internal/db"
)

type Node[T any] struct {
	ID       id.Entry
	Chat     id.Chat
	Number   int
	Parent   *id.Entry
	Run      id.Run
	At       time.Time
	Sequence Sequence
	Body     T
}

type Outlined struct {
	ID     id.Entry
	Parent *id.Entry
	Run    id.Run
	Number int
	Role   string
}

func marshalIDArray[K id.Kind](ids []id.ID[K]) string {
	var b strings.Builder
	b.Grow(len(ids)*46 + 2)
	b.WriteByte('[')
	seen := make(map[id.ID[K]]struct{}, len(ids))
	wrote := 0
	for _, v := range ids {
		if _, dup := seen[v]; dup {
			continue
		}
		seen[v] = struct{}{}
		if wrote > 0 {
			b.WriteByte(',')
		}
		b.WriteByte('"')
		b.WriteString(v.String())
		b.WriteByte('"')
		wrote++
	}
	b.WriteByte(']')
	return b.String()
}

var ErrEntryExists = errors.New("entry already exists")

func Append[T any](ctx context.Context, tx *Tx, chat id.Chat, entry id.Entry, parent *id.Entry, run id.Run, body T) (Node[T], error) {
	encoded, err := json.Marshal(body)
	if err != nil {
		return Node[T]{}, err
	}
	sequence := tx.grow(chat)
	tx.touching(chat).grew = true

	number, err := tx.write.NextNumber(ctx, chat)
	if err != nil {
		return Node[T]{}, err
	}

	node := Node[T]{ID: entry, Chat: chat, Number: int(number), Parent: parent, Run: run, At: time.Now().UTC(), Sequence: Sequence(sequence), Body: body}
	tx.outlines.from.wrote(chat, node.Number)
	err = tx.insertEntry(ctx, db.InsertEntryParams{
		ID:       node.ID,
		Chat:     chat,
		Parent:   parent,
		At:       timestamp(node.At),
		Body:     string(encoded),
		Number:   number,
		Sequence: sequence,
		Run:      node.Run,
	})
	var failed *sqlite.Error
	if errors.As(err, &failed) && failed.Code() == sqlite3.SQLITE_CONSTRAINT_PRIMARYKEY {
		return Node[T]{}, fmt.Errorf("append entry %s: %w", entry, ErrEntryExists)
	}
	return node, err
}

// insertEntry writes an entry, and keeps in entry_files that it may carry a file.
func (tx *Tx) insertEntry(ctx context.Context, entry db.InsertEntryParams) error {
	if err := tx.write.InsertEntry(ctx, entry); err != nil || !strings.Contains(entry.Body, `"type":"file"`) {
		return err
	}
	return tx.write.InsertEntryFiles(ctx, entry.ID)
}

func Lookup[T any](ctx context.Context, from Reader, entry id.Entry) (Node[T], bool, error) {
	row, err := from.queries().LookupEntry(ctx, entry)
	if errors.Is(err, sql.ErrNoRows) {
		return Node[T]{}, false, nil
	}
	if err != nil {
		return Node[T]{}, false, err
	}
	from.readBodies(len(row.Body))
	node, err := nodeFrom[T](row)
	return node, err == nil, err
}

func Path[T any](ctx context.Context, from Reader, chat id.Chat, tip id.Entry) ([]Node[T], error) {
	rows, err := from.queries().Path(ctx, db.PathParams{Chat: chat, Tip: tip})
	return nodesFrom[T](from, rows, err)
}

func Outline(ctx context.Context, from Reader, chat id.Chat, tip id.Entry) ([]Outlined, error) {
	outlined, _, err := OutlineTail(ctx, from, chat, tip, math.MaxInt)
	return outlined, err
}

// OutlineTail reads the path to tip from where its last maxTurns turns start,
// and says whether more came before.
func OutlineTail(ctx context.Context, from Reader, chat id.Chat, tip id.Entry, maxTurns int) ([]Outlined, bool, error) {
	outlines, uncommitted := from.outlined()
	held := outlines.get(chat)
	if len(held.ids) == 0 && maxTurns < math.MaxInt {
		return readOutlineTail(ctx, from, chat, tip, maxTurns)
	}
	for {
		if at := held.find(tip); at >= 0 {
			return held.path(at, maxTurns)
		}
		rows, err := from.queries().OutlineBefore(ctx, db.OutlineBeforeParams{Chat: chat, Tip: tip, After: int64(held.last()), Count: -1})
		if err != nil {
			return nil, false, err
		}
		grown, whole, err := held.grow(rows)
		if err != nil {
			return nil, false, err
		}
		at := grown.find(tip)
		if len(held.ids) > 0 && (at < 0 || !whole) {
			held = columns{}
			continue
		}
		if at < 0 {
			return nil, false, nil
		}
		outlines.put(chat, grown, uncommitted)
		return grown.path(at, maxTurns)
	}
}

// readOutlineTail is OutlineTail for a chat whose outline isn't held, which
// opening the chat isn't worth reading whole. It guesses how many of the chat's
// entries hold the turns, because the branches beside the path are read with
// it, and reads more when that was too few.
func readOutlineTail(ctx context.Context, from Reader, chat id.Chat, tip id.Entry, maxTurns int) ([]Outlined, bool, error) {
	for count := max(128, 9*min(maxTurns, math.MaxInt32)); ; count *= 4 {
		before, err := from.queries().OutlineBefore(ctx, db.OutlineBeforeParams{Chat: chat, Tip: tip, Count: int64(count)})
		if err != nil || len(before) == 0 {
			return nil, false, err
		}
		var path []db.OutlineBeforeRow
		need, turns := tip.String(), 0
		for _, row := range before {
			if row.ID != need {
				continue
			}
			if len(path) > 0 {
				if below := path[len(path)-1]; below.Role == "user" || below.Role == "compaction" && row.Run != below.Run {
					turns++
				}
			}
			if turns == maxTurns {
				outlined, err := outlineChain(path)
				return outlined, true, err
			}
			path = append(path, row)
			if need = row.Parent; need == "" {
				outlined, err := outlineChain(path)
				return outlined, false, err
			}
		}
		if len(before) < count {
			return nil, false, fmt.Errorf("entry %s: its parent %s isn't in chat %s", tip, need, chat)
		}
	}
}

func outlineChain(path []db.OutlineBeforeRow) ([]Outlined, error) {
	outlined := make([]Outlined, len(path))
	for i, row := range slices.Backward(path) {
		at := len(path) - 1 - i
		out := &outlined[at]
		out.Number, out.Role = int(row.Number), row.Role
		err := out.ID.Scan(row.ID)
		switch {
		case at > 0:
			out.Parent = new(outlined[at-1].ID)
		case row.Parent != "":
			out.Parent = new(id.Entry)
			err = errors.Join(err, out.Parent.Scan(row.Parent))
		}
		if at > 0 && row.Run == path[i+1].Run {
			out.Run = outlined[at-1].Run
		} else {
			err = errors.Join(err, out.Run.Scan(row.Run))
		}
		if err != nil {
			return nil, fmt.Errorf("entry %s: %w", row.ID, err)
		}
	}
	return outlined, nil
}

func ChatOutline(ctx context.Context, from Reader, chat id.Chat) ([]Outlined, error) {
	return outlinedFrom(from.queries().ChatOutline(ctx, chat))
}

// Tips finds the newest entry at or below each of entries, all of one chat, as a
// snapshot or a write sees them.
func Tips(ctx context.Context, from Reader, chat id.Chat, entries []Outlined) (map[id.Entry]id.Entry, error) {
	entries = slices.SortedFunc(slices.Values(entries), func(a, b Outlined) int { return cmp.Compare(a.Number, b.Number) })
	first := entries[0].Number
	outlines, _ := from.outlined()
	held := outlines.get(chat)
	start := max(first, held.last())
	rows, err := from.queries().OutlineFrom(ctx, db.OutlineFromParams{Chat: chat, Number: int64(start)})
	if err == nil && len(rows) == 0 {
		// The outline was held by a reader that sees entries this one doesn't.
		start = first
		rows, err = from.queries().OutlineFrom(ctx, db.OutlineFromParams{Chat: chat, Number: int64(start)})
	}
	if err != nil {
		return nil, err
	}
	if start == held.last() && len(rows) == 1 {
		return held.tips(entries), nil
	}
	added := make([]db.OutlineBeforeRow, len(rows))
	for i, row := range rows {
		added[i] = db.OutlineBeforeRow(row)
	}
	grown, _, err := held.before(start).grow(added)
	if err != nil {
		return nil, err
	}
	return grown.tips(entries), nil
}

func UserSiblings(ctx context.Context, from Reader, chat id.Chat, parents []*id.Entry) ([]Outlined, error) {
	nonNil := make([]id.Entry, 0, len(parents))
	needRoot := false
	for _, p := range parents {
		if p == nil {
			needRoot = true
			continue
		}
		nonNil = append(nonNil, *p)
	}

	var out []Outlined
	if len(nonNil) > 0 {
		rows, err := outlinedFrom(from.queries().UserSiblings(ctx, db.UserSiblingsParams{Chat: chat, Parents: marshalIDArray(nonNil)}))
		if err != nil {
			return nil, err
		}
		out = append(out, rows...)
	}
	if needRoot {
		rows, err := outlinedFrom(from.queries().RootUserSiblings(ctx, chat))
		if err != nil {
			return nil, err
		}
		out = append(out, rows...)
	}
	slices.SortFunc(out, func(a, b Outlined) int { return cmp.Compare(a.Number, b.Number) })
	return out, nil
}

func AttachedFile(ctx context.Context, from Reader, chat id.Chat, path string) (File, bool, error) {
	row, err := from.queries().AttachedFile(ctx, db.AttachedFileParams{Chat: chat, Path: path})
	if errors.Is(err, sql.ErrNoRows) {
		return File{}, false, nil
	}
	if err != nil {
		return File{}, false, err
	}
	return File{Path: row.Path, Name: row.Name, Mime: row.Mime, Size: row.Size}, true, nil
}

func outlinedFrom(rows []db.EntryOutline, err error) ([]Outlined, error) {
	if err != nil {
		return nil, err
	}
	outlined := make([]Outlined, len(rows))
	for i, row := range rows {
		outlined[i] = Outlined{ID: row.ID, Parent: row.Parent, Run: row.Run, Number: int(row.Number), Role: row.Role}
	}
	return outlined, nil
}

func RunTips(ctx context.Context, from Reader, runs []id.Run) (map[id.Run]int, error) {
	if len(runs) == 0 {
		return nil, nil
	}
	rows, err := from.queries().RunTips(ctx, marshalIDArray(runs))
	if err != nil {
		return nil, err
	}
	tips := make(map[id.Run]int, len(rows))
	for _, row := range rows {
		tips[row.Run] = int(row.Number)
	}
	return tips, nil
}

func Outcomes(ctx context.Context, from Reader, chat id.Chat, ids []id.Entry) (map[id.Entry]string, error) {
	if len(ids) == 0 {
		return nil, nil
	}
	rows, err := from.queries().Outcomes(ctx, db.OutcomesParams{Chat: chat, Ids: marshalIDArray(ids)})
	if err != nil {
		return nil, err
	}
	outcomes := make(map[id.Entry]string, len(rows))
	for _, row := range rows {
		outcomes[row.ID] = row.Outcome
	}
	return outcomes, nil
}

func EntriesByID[T any](ctx context.Context, from Reader, chat id.Chat, ids []id.Entry) ([]Node[T], error) {
	if len(ids) == 0 {
		return nil, nil
	}
	rows, err := from.queries().EntriesByID(ctx, db.EntriesByIDParams{Chat: chat, Ids: marshalIDArray(ids)})
	nodes, err := nodesFrom[T](from, rows, err)
	if err != nil {
		return nil, err
	}
	slices.SortFunc(nodes, func(a, b Node[T]) int { return cmp.Compare(a.Number, b.Number) })
	return nodes, nil
}

func EntriesAfter[T any](ctx context.Context, from Reader, chat id.Chat, after Sequence) ([]Node[T], error) {
	rows, err := from.queries().EntriesAfter(ctx, db.EntriesAfterParams{Chat: chat, After: int64(after)})
	return nodesFrom[T](from, rows, err)
}

func RunEntries[T any](ctx context.Context, from Reader, run id.Run) ([]Node[T], error) {
	rows, err := from.queries().RunEntries(ctx, run)
	return nodesFrom[T](from, rows, err)
}

func nodesFrom[T any](from Reader, rows []db.Entry, err error) ([]Node[T], error) {
	if err != nil {
		return nil, err
	}
	nodes := make([]Node[T], len(rows))
	for i, row := range rows {
		from.readBodies(len(row.Body))
		if nodes[i], err = nodeFrom[T](row); err != nil {
			return nil, err
		}
	}
	return nodes, nil
}

func nodeFrom[T any](row db.Entry) (Node[T], error) {
	at, err := time.Parse(time.RFC3339Nano, row.At)
	if err != nil {
		return Node[T]{}, fmt.Errorf("entry %s: %w", row.ID, err)
	}
	node := Node[T]{ID: row.ID, Chat: row.Chat, Number: int(row.Number), Parent: row.Parent, Run: row.Run, At: at, Sequence: Sequence(row.Sequence)}
	raw := unsafe.Slice(unsafe.StringData(row.Body), len(row.Body)) //nolint:gosec // G103: json.Unmarshal reads the immutable string bytes without mutating or aliasing them.
	if err := json.Unmarshal(raw, &node.Body); err != nil {
		return node, fmt.Errorf("entry %s: %w", row.ID, err)
	}
	return node, nil
}
