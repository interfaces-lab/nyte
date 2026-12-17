package store

import (
	"cmp"
	"context"
	"database/sql"
	"encoding/json/v2"
	"errors"
	"fmt"
	"slices"
	"strings"
	"time"
	"unsafe"

	"github.com/interfaces-lab/nyte/server/id"
	"github.com/interfaces-lab/nyte/server/store/internal/db"
)

// Node is an entry on a chat's tree, its body decoded as T.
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

// Outlined is an entry's place on a chat's tree, without its body.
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

// Append adds entry to chat under parent, written by run.
func Append[T any](ctx context.Context, tx *Tx, chat id.Chat, entry id.Entry, parent *id.Entry, run id.Run, body T) (Node[T], error) {
	encoded, err := json.Marshal(body)
	if err != nil {
		return Node[T]{}, err
	}
	sequence, err := tx.stamp(ctx, chat)
	if err != nil {
		return Node[T]{}, err
	}

	node := Node[T]{ID: entry, Chat: chat, Parent: parent, Run: run, At: time.Now().UTC(), Sequence: Sequence(sequence), Body: body}
	number, err := tx.write.InsertEntry(ctx, db.InsertEntryParams{
		ID:       node.ID,
		Chat:     chat,
		Parent:   parent,
		At:       timestamp(node.At),
		Body:     string(encoded),
		Sequence: sequence,
		Run:      node.Run,
	})
	node.Number = int(number)
	return node, err
}

// Lookup reads entry, or reports there is none.
func Lookup[T any](ctx context.Context, from Reader, entry id.Entry) (Node[T], bool, error) {
	row, err := from.queries().LookupEntry(ctx, entry)
	if errors.Is(err, sql.ErrNoRows) {
		return Node[T]{}, false, nil
	}
	if err != nil {
		return Node[T]{}, false, err
	}
	node, err := nodeFrom[T](row)
	return node, err == nil, err
}

// Path reads the entries of chat's path from the root to tip.
func Path[T any](ctx context.Context, from Reader, chat id.Chat, tip id.Entry) ([]Node[T], error) {
	return nodesFrom[T](from.queries().Path(ctx, db.PathParams{Chat: chat, Tip: tip}))
}

// Outline reads the outline of chat's path from the root to tip.
func Outline(ctx context.Context, from Reader, chat id.Chat, tip id.Entry) ([]Outlined, error) {
	outlined, err := outlinedFrom(from.queries().Outline(ctx, db.OutlineParams{Chat: chat, Tip: tip}))
	if err != nil {
		return nil, err
	}
	slices.Reverse(outlined)
	return outlined, nil
}

// OutlineTail walks backwards from tip for at most maxTurns turns and returns
// them oldest first, along with whether older entries exist before the tail.
func OutlineTail(ctx context.Context, from Reader, chat id.Chat, tip id.Entry, maxTurns int) ([]Outlined, bool, error) {
	if maxTurns > 0 {
		limit := max(128, maxTurns*9)
		before, err := from.queries().OutlineBefore(ctx, db.OutlineBeforeParams{Chat: chat, Tip: tip, Count: int64(limit)})
		if err != nil {
			return nil, false, err
		}
		if len(before) == 0 {
			return nil, false, nil
		}
		need := tip.String()
		turns := 0
		picked := make([]int, 0, min(len(before), maxTurns*8))
		var prev *db.OutlineBeforeRow
		done := false
		truncated := false
		for i := range before {
			row := &before[i]
			if row.ID != need {
				continue
			}
			if prev != nil {
				if prev.Role == "user" || (prev.Role == "compaction" && row.Run != prev.Run) {
					turns++
				}
				if turns >= maxTurns {
					done = true
					truncated = true
					break
				}
			}
			picked = append(picked, i)
			if row.Parent == "" {
				done = true
				break
			}
			prev = row
			need = row.Parent
		}
		if done {
			outlined := make([]Outlined, len(picked))
			var prevRun id.Run
			var prevRunStr string
			hasRun := false
			for dst, idx := range slices.Backward(picked) {
				row := &before[idx]
				outIdx := len(picked) - 1 - dst

				var entryID id.Entry
				if err := entryID.Scan(row.ID); err != nil {
					return nil, false, fmt.Errorf("entry %s: %w", row.ID, err)
				}
				var parent *id.Entry
				if row.Parent != "" {
					if outIdx > 0 && row.Parent == before[picked[dst+1]].ID {
						p := outlined[outIdx-1].ID
						parent = &p
					} else {
						var p id.Entry
						if err := p.Scan(row.Parent); err != nil {
							return nil, false, fmt.Errorf("entry %s parent: %w", row.ID, err)
						}
						parent = &p
					}
				}
				if !hasRun || row.Run != prevRunStr {
					if err := prevRun.Scan(row.Run); err != nil {
						return nil, false, fmt.Errorf("entry %s run: %w", row.ID, err)
					}
					prevRunStr = row.Run
					hasRun = true
				}
				outlined[outIdx] = Outlined{ID: entryID, Parent: parent, Run: prevRun, Number: int(row.Number), Role: row.Role}
			}
			return outlined, truncated, nil
		}
	}

	rows, err := from.queries().OutlineTail(ctx, db.OutlineTailParams{Chat: chat, Tip: tip, MaxTurns: int64(maxTurns)})
	if err != nil {
		return nil, false, err
	}
	if len(rows) == 0 {
		return nil, false, nil
	}

	truncated := rows[len(rows)-1].Turns >= int64(maxTurns)
	if truncated {
		rows = rows[:len(rows)-1]
	}

	outlined := make([]Outlined, len(rows))
	var prevRun id.Run
	var prevRunStr string
	hasRun := false

	for i, row := range slices.Backward(rows) {
		dst := len(rows) - 1 - i

		var entryID id.Entry
		if err := entryID.Scan(row.ID); err != nil {
			return nil, false, fmt.Errorf("entry %s: %w", row.ID, err)
		}

		var parent *id.Entry
		if row.Parent.Valid {
			if dst > 0 && row.Parent.String == rows[i+1].ID {
				p := outlined[dst-1].ID
				parent = &p
			} else {
				var p id.Entry
				if err := p.Scan(row.Parent.String); err != nil {
					return nil, false, fmt.Errorf("entry %s parent: %w", row.ID, err)
				}
				parent = &p
			}
		}

		if !hasRun || row.Run != prevRunStr {
			if err := prevRun.Scan(row.Run); err != nil {
				return nil, false, fmt.Errorf("entry %s run: %w", row.ID, err)
			}
			prevRunStr = row.Run
			hasRun = true
		}

		outlined[dst] = Outlined{ID: entryID, Parent: parent, Run: prevRun, Number: int(row.Number), Role: row.Role}
	}
	return outlined, truncated, nil
}

// ChatOutline reads the outline of every entry of chat, in the order they
// were written.
func ChatOutline(ctx context.Context, from Reader, chat id.Chat) ([]Outlined, error) {
	return outlinedFrom(from.queries().ChatOutline(ctx, chat))
}

// UserOutline reads the outline of every message the owner wrote on chat, in
// the order they were written.
func UserOutline(ctx context.Context, from Reader, chat id.Chat) ([]Outlined, error) {
	return outlinedFrom(from.queries().UserOutline(ctx, chat))
}

// UserSiblings returns user entries in chat whose parent is in parents (where
// nil selects root user entries), ordered by entry number within each parent.
func UserSiblings(ctx context.Context, from Reader, chat id.Chat, parents []*id.Entry) ([]Outlined, error) {
	if len(parents) == 0 {
		return nil, nil
	}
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
	if len(out) > 1 {
		slices.SortFunc(out, func(a, b Outlined) int { return cmp.Compare(a.Number, b.Number) })
	}
	return out, nil
}

// AttachedFile finds the newest file part with path attached to an entry of chat.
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

// RunTips reads the number of the last entry each of runs wrote.
func RunTips(ctx context.Context, from Reader, runs []id.Run) (map[id.Run]int, error) {
	if len(runs) == 0 {
		return map[id.Run]int{}, nil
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

// Outcomes reads the outcome of each of the tool results ids names.
func Outcomes(ctx context.Context, from Reader, chat id.Chat, ids []id.Entry) (map[id.Entry]string, error) {
	if len(ids) == 0 {
		return map[id.Entry]string{}, nil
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

// EntriesByID reads chat's entries that ids names.
func EntriesByID[T any](ctx context.Context, from Reader, chat id.Chat, ids []id.Entry) ([]Node[T], error) {
	if len(ids) == 0 {
		return nil, nil
	}
	nodes, err := nodesFrom[T](from.queries().EntriesByID(ctx, db.EntriesByIDParams{Chat: chat, Ids: marshalIDArray(ids)}))
	if err != nil {
		return nil, err
	}
	slices.SortFunc(nodes, func(a, b Node[T]) int { return cmp.Compare(a.Number, b.Number) })
	return nodes, nil
}

// EntriesAfter reads chat's entries written past after, in the order they
// were written.
func EntriesAfter[T any](ctx context.Context, from Reader, chat id.Chat, after Sequence) ([]Node[T], error) {
	return nodesFrom[T](from.queries().EntriesAfter(ctx, db.EntriesAfterParams{Chat: chat, After: int64(after)}))
}

// RunEntries reads the entries run wrote, in the order it wrote them.
func RunEntries[T any](ctx context.Context, from Reader, run id.Run) ([]Node[T], error) {
	return nodesFrom[T](from.queries().RunEntries(ctx, run))
}

func nodesFrom[T any](rows []db.Entry, err error) ([]Node[T], error) {
	if err != nil {
		return nil, err
	}
	nodes := make([]Node[T], len(rows))
	for i, row := range rows {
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
