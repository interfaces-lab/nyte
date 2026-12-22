package store_test

import (
	"database/sql"
	"encoding/json/jsontext"
	"path/filepath"
	"testing"

	"github.com/interfaces-lab/nyte/server/store"
)

func TestEveryKindOfBenchTabKeepsWhatItShowed(t *testing.T) {
	t.Parallel()

	const (
		tabs   = `"tabs":[{"id":"t1","preview":false,"layout":{"root":{"kind":"pane","id":"p1","content":{"kind":"draft","draft":"d1"}}}}]`
		layout = `"layout":{"root":{"kind":"pane","id":"pa","content":"x1"}}`

		before = `{` + tabs + `,"benches":[{"folder":"/work/app",` + layout + `,"tabs":[` +
			`{"id":"x1","kind":"terminal","terminal":"term_1","owner":"job"},` +
			`{"id":"x2","kind":"changes","scope":{"kind":"commit","oid":"abc","base":"def"}},` +
			`{"id":"x3","kind":"editor"},` +
			`{"id":"x4","kind":"file","path":"/work/app/é \"q\".go","preview":true},` +
			`{"id":"x5","kind":"file","path":"/work/app/b.go"},` +
			`{"id":"x6","kind":"browser","url":"http://a/?b=1&c"},` +
			`{"id":"x7","kind":"browser","url":"http://a","surface":"s1"},` +
			`{"id":"x8","kind":"side"},` +
			`{"id":"x9","kind":"canvas","chat":"chat_1","canvas":"canvas_1","version":3}]},` +
			`{"folder":"/empty","tabs":[]}]}`

		after = `{` + tabs + `,"benches":[{"folder":"/work/app",` + layout + `,"tabs":[` +
			`{"id":"x1","kind":"terminal","refs":{"terminal":"term_1"},"state":{"owner":"job"}},` +
			`{"id":"x2","kind":"changes","state":{"scope":{"kind":"commit","oid":"abc","base":"def"}}},` +
			`{"id":"x3","kind":"editor","slot":"editor"},` +
			`{"id":"x4","kind":"file","slot":"editor","state":{"path":"/work/app/é \"q\".go","preview":true}},` +
			`{"id":"x5","kind":"file","slot":"editor","state":{"path":"/work/app/b.go"}},` +
			`{"id":"x6","kind":"browser","state":{"url":"http://a/?b=1&c"}},` +
			`{"id":"x7","kind":"browser","state":{"url":"http://a","surface":"s1"}},` +
			`{"id":"x8","kind":"side"},` +
			`{"id":"x9","kind":"canvas","refs":{"chat":"chat_1"},"state":{"canvas":"canvas_1","version":3}}]},` +
			`{"folder":"/empty","tabs":[]}]}`

		noBenches = `{` + tabs + `,"benches":[]}`
	)

	path := filepath.Join(t.TempDir(), "nyte.db")
	oldDatabase(t.Context(), t, path, orderings(t)["73d040bb18"])
	old, err := sql.Open("sqlite", path)
	if err != nil {
		t.Fatal(err)
	}
	for id, body := range map[string]string{"desk_1": before, "desk_2": noBenches} {
		if _, err := old.ExecContext(t.Context(), "INSERT INTO desks (id, label, position, revision, body) VALUES (?, 'Desk', 0, 4, ?)", id, body); err != nil {
			t.Fatal(err)
		}
	}
	if err := old.Close(); err != nil {
		t.Fatal(err)
	}

	s, err := store.Open(t.Context(), path)
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	err = s.Read(t.Context(), func(from *store.Snapshot) error {
		desks, err := store.Desks(t.Context(), from)
		for _, desk := range desks {
			want := map[string]string{"desk_1": after, "desk_2": noBenches}[desk.ID]
			if got := canonical(t, desk.Body); got != canonical(t, want) {
				t.Errorf("%s migrated to\n%s\nwant\n%s", desk.ID, got, canonical(t, want))
			}
		}
		return err
	})
	if err != nil {
		t.Fatal(err)
	}
}

func canonical(t *testing.T, body string) string {
	t.Helper()

	value := jsontext.Value(body)
	if err := value.Canonicalize(); err != nil {
		t.Fatal(err)
	}
	return string(value)
}
