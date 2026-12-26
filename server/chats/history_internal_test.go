package chats

import (
	"context"
	"fmt"
	"reflect"
	"slices"
	"testing"
	"time"

	"github.com/interfaces-lab/nyte/server/internal/id"
	"github.com/interfaces-lab/nyte/server/internal/storetest"
	"github.com/interfaces-lab/nyte/server/store"
)

// historyReadWhole is how a claim read the history when it read all of it in its write.
func historyReadWhole(ctx context.Context, tx *store.Tx, chat store.Chat, run store.Run) (path []store.Node[Message], untitled bool, err error) {
	outline, err := store.Outline(ctx, tx, chat.ID, *chat.Head)
	if err != nil {
		return nil, false, err
	}
	from, wanted := 0, make([]id.Entry, 0, len(outline))
	for i, entry := range outline {
		if entry.ID == run.Input {
			break
		}
		if Role(entry.Role) == RoleCompaction {
			from = i
		}
	}
	for _, entry := range outline[from:] {
		wanted = append(wanted, entry.ID)
	}
	if path, err = store.EntriesByID[Message](ctx, tx, chat.ID, wanted); err != nil {
		return nil, false, err
	}
	first := path[0]
	if from > 0 {
		if first, _, err = store.Lookup[Message](ctx, tx, outline[0].ID); err != nil {
			return nil, false, err
		}
	}
	return path, titledByFirst(chat, first), nil
}

func TestAHistoryIsTheSameWhateverWasReadAhead(t *testing.T) {
	t.Parallel()

	ctx := t.Context()
	s, err := store.Open(ctx, storetest.Database(t))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = s.Close() })

	type at struct {
		chat store.Chat
		run  store.Run
	}
	var points []at
	// grow adds entries of these roles below head, and claims from each of them for a run that any entry above it started.
	grow := func(tx *store.Tx, chat store.Chat, by id.Run, above []id.Entry, roles ...Role) ([]id.Entry, error) {
		for n, role := range roles {
			var parent *id.Entry
			if len(above) > 0 {
				parent = &above[len(above)-1]
			}
			message := textMessage(role, fmt.Sprintf("%s %d", role, len(above)))
			if role == RoleTool {
				message.Call, message.Calls, message.MoreCalls = "c", []NestedCall{{Name: "read"}}, n
			}
			added, err := store.Append(ctx, tx, chat.ID, id.NewEntry(), parent, by, message)
			if err != nil {
				return nil, err
			}
			above = append(slices.Clip(above), added.ID)
			chat.Head = &added.ID
			for _, input := range above {
				points = append(points, at{chat, store.Run{Input: input}})
			}
		}
		return above, nil
	}
	if err := s.Write(ctx, func(tx *store.Tx) error {
		for _, title := range []string{"user 0", "renamed"} {
			chat := store.Chat{ID: id.NewChat(), Title: title, CreatedAt: time.Now().UTC()}
			if err := store.InsertChat(ctx, tx, chat); err != nil {
				return err
			}
			by := id.NewRun()
			trunk, err := grow(tx, chat, by, nil, RoleUser, RoleAssistant, RoleTool, RoleCompaction, RoleUser, RoleAssistant, RoleCompaction, RoleUser)
			if err != nil {
				return err
			}
			if err := store.AdmitRun(ctx, tx, by, chat.ID, trunk[0]); err != nil {
				return err
			}
			for _, branch := range [][]id.Entry{nil, trunk[:3], trunk[:5]} {
				if _, err := grow(tx, chat, by, branch, RoleUser, RoleAssistant, RoleCompaction); err != nil {
					return err
				}
			}
		}
		return nil
	}); err != nil {
		t.Fatal(err)
	}

	ahead := [][]store.Node[Message]{nil}
	for _, p := range points {
		if err := s.Read(ctx, func(from *store.Snapshot) error {
			read, _, err := history(ctx, from, p.chat, p.run, nil)
			if !slices.ContainsFunc(ahead, func(had []store.Node[Message]) bool { return reflect.DeepEqual(had, read) }) {
				ahead = append(ahead, read)
			}
			return err
		}); err != nil {
			t.Fatal(err)
		}
	}

	for i, p := range points {
		if err := s.Write(ctx, func(tx *store.Tx) error {
			want, untitled, err := historyReadWhole(ctx, tx, p.chat, p.run)
			if err != nil {
				return err
			}
			for j, read := range ahead {
				before := slices.Clone(read)
				got, replaceable, err := history(ctx, tx, p.chat, p.run, read)
				if err != nil {
					return err
				}
				if !reflect.DeepEqual(got, want) || replaceable != untitled {
					t.Errorf("claim %d given history %d read ahead has the history %v, untitled %t; want %v, untitled %t", i, j, got, replaceable, want, untitled)
				}
				if !reflect.DeepEqual(read, before) {
					return fmt.Errorf("claim %d changed history %d, which was read ahead", i, j)
				}
			}
			return nil
		}); err != nil {
			t.Fatal(err)
		}
	}
}
