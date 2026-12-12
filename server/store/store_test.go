package store_test

import (
	"database/sql"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"

	_ "modernc.org/sqlite"

	"github.com/interfaces-lab/nyte/server/id"
	"github.com/interfaces-lab/nyte/server/store"
)

func TestStoresInOddlyNamedFoldersStayApart(t *testing.T) {
	t.Parallel()

	cases := []struct {
		name          string
		first, second string
	}{
		{"a question mark", "home?one", "home?two"},
		{"a hash", "home#one", "home#two"},
		{"a percent sign", "home%41", "homeA"},
	}

	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			t.Parallel()

			base := t.TempDir()
			opened := make([]*store.Store, 2)

			for i, folder := range []string{c.first, c.second} {
				database := filepath.Join(base, folder, "nyte.db")

				if err := os.Mkdir(filepath.Dir(database), 0o700); err != nil {
					t.Fatal(err)
				}

				records, err := store.Open(t.Context(), database)
				if err != nil {
					t.Fatalf("open the store in %q: %v", folder, err)
				}

				t.Cleanup(func() { _ = records.Close() })

				if _, err := os.Stat(database); err != nil {
					t.Errorf("the store in %q isn't at %s: %v", folder, database, err)
				}

				opened[i] = records
			}

			chat := id.NewChat()

			if err := opened[0].Write(t.Context(), func(tx *store.Tx) error {
				return store.InsertChat(t.Context(), tx, store.Chat{ID: chat, Title: "kept in the first"})
			}); err != nil {
				t.Fatal(err)
			}

			if saved, found, err := store.GetChat(t.Context(), opened[1], chat); err != nil || found {
				t.Errorf("the store in %q reads the chat written in %q: %q, %v", c.second, c.first, saved.Title, err)
			}

			if !store.InUse(filepath.Join(base, c.first, "nyte.db")) {
				t.Errorf("the open store in %q doesn't read as in use", c.first)
			}
		})
	}
}

func TestAFileThisServerCantReadIsRefused(t *testing.T) {
	t.Parallel()

	cases := []struct {
		name    string
		pragmas string
		says    string
	}{
		{name: "another application's database", pragmas: "PRAGMA user_version = 1; PRAGMA application_id = 7", says: "wasn't created by this Nyte server"},
		{name: "a schema newer than this server", pragmas: "PRAGMA user_version = 99; PRAGMA application_id = 1314477121", says: "newer than this nyte server reads"},
	}

	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			t.Parallel()

			database := filepath.Join(t.TempDir(), "nyte.db")

			written, err := sql.Open("sqlite", database)
			if err != nil {
				t.Fatal(err)
			}

			_, err = written.ExecContext(t.Context(), c.pragmas)
			if closeErr := written.Close(); err != nil || closeErr != nil {
				t.Fatal(err, closeErr)
			}

			records, err := store.Open(t.Context(), database)
			if err == nil {
				_ = records.Close()
			}

			if err == nil || !strings.Contains(err.Error(), c.says) {
				t.Errorf("opening it answered %v, want an error saying %q", err, c.says)
			}

			if store.InUse(database) {
				t.Error("the refused store is still held")
			}
		})
	}
}

func TestACursorTravelsAsDecimalDigits(t *testing.T) {
	t.Parallel()

	cases := []struct {
		text  string
		value store.Sequence
		valid bool
	}{
		{text: "0", value: 0, valid: true},
		{text: "9007199254740993", value: 9007199254740993, valid: true},
		{text: "-1"},
		{text: "12a"},
		{text: ""},
		{text: "9223372036854775808"},
	}

	for _, c := range cases {
		var got store.Sequence

		err := got.UnmarshalText([]byte(c.text))

		if (err == nil) != c.valid || got != c.value {
			t.Errorf("reading %q gave %d, %v; want %d, valid %t", c.text, got, err, c.value, c.valid)
		}

		if !c.valid {
			continue
		}

		if text, err := c.value.MarshalText(); err != nil || string(text) != c.text {
			t.Errorf("writing %d gave %q, %v; want %q", c.value, text, err, c.text)
		}
	}
}

func TestSentFilesReadsMessagesThatCarryNone(t *testing.T) {
	t.Parallel()

	records, err := store.Open(t.Context(), filepath.Join(t.TempDir(), "nyte.db"))
	if err != nil {
		t.Fatal(err)
	}

	t.Cleanup(func() { _ = records.Close() })

	chat, waiting, withdrawn := id.NewChat(), id.NewEntry(), id.NewEntry()

	if err := records.Write(t.Context(), func(tx *store.Tx) error {
		return errors.Join(
			store.InsertChat(t.Context(), tx, store.Chat{ID: chat}),
			store.Enqueue(t.Context(), tx, chat, store.Item{ID: waiting, Delivery: store.DeliveryQueue, Text: "no files, waiting"}),
			store.Enqueue(t.Context(), tx, chat, store.Item{ID: withdrawn, Delivery: store.DeliveryQueue, Text: "no files, taken back"}),
		)
	}); err != nil {
		t.Fatal(err)
	}

	if err := records.Write(t.Context(), func(tx *store.Tx) error {
		_, err := store.Withdraw(t.Context(), tx, chat, withdrawn)

		return err
	}); err != nil {
		t.Fatal(err)
	}

	if err := records.WithSentFiles(t.Context(), func(sent []string) error {
		if len(sent) != 0 {
			t.Errorf("messages without files named %v", sent)
		}
		return nil
	}); err != nil {
		t.Fatal(err)
	}
}

func TestCheckpointReturnsUnusedDatabasePages(t *testing.T) {
	t.Parallel()
	ctx := t.Context()
	path := filepath.Join(t.TempDir(), "nyte.db")
	records, err := store.Open(ctx, path)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = records.Close() })
	if err = records.Write(ctx, func(tx *store.Tx) error {
		_, writeErr := store.PutBlob(ctx, tx, "temporary", strings.Repeat("a", 512<<10))
		return writeErr
	}); err != nil {
		t.Fatal(err)
	}
	if err = records.Checkpoint(ctx); err != nil {
		t.Fatal(err)
	}
	before, err := os.Stat(path)
	if err != nil {
		t.Fatal(err)
	}
	if err = records.Write(ctx, func(tx *store.Tx) error { return store.DeleteBlob(ctx, tx, "temporary") }); err != nil {
		t.Fatal(err)
	}
	if err = records.Checkpoint(ctx); err != nil {
		t.Fatal(err)
	}
	after, err := os.Stat(path)
	if err != nil {
		t.Fatal(err)
	}
	if after.Size() >= before.Size() {
		t.Errorf("after removing a 512 KiB blob the database grew or stayed the same: %d -> %d", before.Size(), after.Size())
	}
}
