package store

import (
	"context"
	"encoding/json"
	"path/filepath"
	"strconv"
	"testing"

	"github.com/interfaces-lab/nyte/server/proto"
)

func BenchmarkStoreSaveSession(b *testing.B) {
	ctx := context.Background()
	st, err := Open(ctx, filepath.Join(b.TempDir(), "nyte.db"))
	if err != nil {
		b.Fatal(err)
	}
	defer func() { _ = st.Close() }()

	blocks := make([]BlockRecord, 5)
	for i := range blocks {
		blocks[i] = BlockRecord{
			ID:      proto.BlockID("b_" + strconv.Itoa(i)),
			Creator: "terminal",
			Flavor:  "shell",
			Owner:   "c_1",
			Options: json.RawMessage(`{"rows":40,"cols":120}`),
		}
	}
	rec := SessionRecord{
		ID:       "s_bench",
		Name:     "Workspace",
		Revision: 1,
		Position: 0,
		Layout:   json.RawMessage(`{"windows":[{"id":"w1","layers":[{"id":"l1","root":{"block":"b_0"}}]}],"focus":"b_0"}`),
		Blocks:   blocks,
	}

	b.ReportAllocs()
	for b.Loop() {
		rec.Revision++
		if err := st.SaveSession(ctx, rec); err != nil {
			b.Fatal(err)
		}
	}
}

func BenchmarkStoreLoadSessions(b *testing.B) {
	ctx := context.Background()
	st, err := Open(ctx, filepath.Join(b.TempDir(), "nyte.db"))
	if err != nil {
		b.Fatal(err)
	}
	defer func() { _ = st.Close() }()

	for i := range 10 {
		sessID := proto.SessionID("s_" + strconv.Itoa(i))
		blocks := make([]BlockRecord, 5)
		for j := range blocks {
			blocks[j] = BlockRecord{
				ID:      proto.BlockID("b_" + strconv.Itoa(i) + "_" + strconv.Itoa(j)),
				Creator: "terminal",
				Flavor:  "shell",
				Owner:   "c_1",
				Options: json.RawMessage(`{"rows":40,"cols":120}`),
			}
		}
		rec := SessionRecord{
			ID:       sessID,
			Name:     "Workspace " + strconv.Itoa(i),
			Revision: 10,
			Position: i,
			Layout:   json.RawMessage(`{"windows":[{"id":"w1","layers":[{"id":"l1"}]}]}`),
			Blocks:   blocks,
		}
		if err := st.SaveSession(ctx, rec); err != nil {
			b.Fatal(err)
		}
	}

	b.ReportAllocs()
	for b.Loop() {
		recs, err := st.LoadSessions(ctx)
		if err != nil {
			b.Fatal(err)
		}
		if len(recs) != 10 {
			b.Fatalf("got %d sessions, want 10", len(recs))
		}
	}
}
