package store_test

import (
	"errors"
	"testing"
	"time"

	"github.com/interfaces-lab/nyte/server/internal/id"
	"github.com/interfaces-lab/nyte/server/internal/storetest"
	"github.com/interfaces-lab/nyte/server/store"
)

func TestAppendingAnEntryIDTwiceSaysTheEntryExists(t *testing.T) {
	t.Parallel()

	s, err := store.Open(t.Context(), storetest.Database(t))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = s.Close() })

	chat, run, entry := id.NewChat(), id.NewRun(), id.NewEntry()
	if err := s.Write(t.Context(), func(tx *store.Tx) error {
		if err := store.InsertChat(t.Context(), tx, store.Chat{ID: chat, CreatedAt: time.Now()}); err != nil {
			return err
		}
		if _, err := store.Append(t.Context(), tx, chat, entry, nil, run, message{Role: "user", Text: "first"}); err != nil {
			return err
		}
		return store.AdmitRun(t.Context(), tx, run, chat, entry)
	}); err != nil {
		t.Fatal(err)
	}

	err = s.Write(t.Context(), func(tx *store.Tx) error {
		_, err := store.Append(t.Context(), tx, chat, entry, &entry, run, message{Role: "assistant", Text: "again"})
		return err
	})
	if !errors.Is(err, store.ErrEntryExists) {
		t.Errorf("appending entry %s again got %v, want store.ErrEntryExists", entry, err)
	}
}
