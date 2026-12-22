package api_test

import (
	"context"
	"encoding/json/jsontext"
	"encoding/json/v2"
	"math/rand/v2"
	"slices"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/interfaces-lab/nyte/server/api"
)

type shownPart struct {
	ID      string         `json:"id"`
	Kind    string         `json:"kind,omitzero"`
	Text    string         `json:"text"`
	Offset  int            `json:"offset,omitzero"`
	Input   api.JSONObject `json:"input,omitzero"`
	Files   []shownFile    `json:"files,omitzero"`
	EndedAt time.Time      `json:"ended_at,omitzero"`
	hidden  int
}

type shownFile struct {
	Path string `json:"path"`
	Size int    `json:"size"`
}

type shownChat struct {
	api.Object
	Title  string            `json:"title,omitzero"`
	Head   *string           `json:"head,omitzero"`
	Parts  []shownPart       `json:"parts"`
	Names  []string          `json:"names"`
	Counts map[string]int    `json:"counts,omitzero"`
	Live   *shownPart        `json:"live,omitzero"`
	Labels map[string]string `json:"labels,omitzero"`
}

func changeShown(r *rand.Rand, was shownChat) shownChat {
	now := was
	text := func() string { return strings.Repeat(string(rune('a'+r.IntN(26)))+`é"🚀 `, r.IntN(60)) }
	part := func() shownPart { return shownPart{ID: strconv.Itoa(r.IntN(40)), Text: text(), hidden: r.IntN(9)} }
	for range 1 + r.IntN(3) {
		switch r.IntN(12) {
		case 0:
			now.Title = text()
		case 1:
			now.Head = nil
			if r.IntN(2) == 0 {
				now.Head = new(text())
			}
		case 2, 3:
			now.Parts = append(slices.Clone(now.Parts[max(0, len(now.Parts)-20):]), part())
		case 4:
			now.Parts = slices.Clone(now.Parts[min(len(now.Parts), r.IntN(3)):])
		case 5, 6:
			if len(now.Parts) > 0 {
				now.Parts = slices.Clone(now.Parts)
				changed := &now.Parts[r.IntN(len(now.Parts))]
				changed.Text += text()
				changed.Offset = r.IntN(2)
				changed.Files = append(slices.Clone(changed.Files), shownFile{Path: text(), Size: r.IntN(3)})
				changed.EndedAt = time.Unix(r.Int64N(1000), 0).UTC()
			}
		case 7:
			now.Names = append(slices.Clone(now.Names[max(0, len(now.Names)-20):]), text())
		case 8:
			now.Counts = map[string]int{"a": r.IntN(3), "b": r.IntN(3)}
		case 9:
			now.Live = nil
		default:
			next := part()
			if now.Live != nil {
				next = *now.Live
				next.Text = next.Text[len(next.Text)/3/9*9:] + text()
				if next.Text = strings.ToValidUTF8(next.Text, ""); r.IntN(3) == 0 {
					next.Input = api.JSONObject(`{"path":"x"}`)
				}
			}
			now.Live = &next
		}
	}
	return now
}

func TestASnapshotStreamsPatchesRebuildEverySnapshot(t *testing.T) {
	t.Parallel()

	r := rand.New(rand.NewPCG(5, 2))
	shown := make([]shownChat, 1000)
	for i := 1; i < len(shown); i++ {
		shown[i] = changeShown(r, shown[i-1])
	}
	method := api.SnapshotStream("test.watch", "Follow a chat.", func(_ context.Context, _ api.Owner, _ api.None, s *api.Snapshotter[shownChat]) (api.None, error) {
		for _, next := range shown {
			if err := s.Send(next); err != nil {
				return api.None{}, err
			}
		}
		return api.None{}, nil
	})

	var built []string
	var last jsontext.Value
	patches, patched, whole := 0, 0, 0
	keep := func(event jsontext.Value) error {
		last = event
		built = append(built, string(event))
		return nil
	}
	ctx := api.WithPatchEmitter(t.Context(), func(patch jsontext.Value) error {
		next, err := api.ApplyPatch(last, patch)
		if err != nil {
			return err
		}
		patches, patched, whole = patches+1, patched+len(patch), whole+len(next)
		return keep(next)
	})
	if _, err := api.NewRegistry(method).Call(ctx, api.Owner{}, "test.watch", nil, keep); err != nil {
		t.Fatal(err)
	}

	var want []string
	for _, next := range shown {
		encoded, err := json.Marshal(next, json.Deterministic(true))
		if err != nil {
			t.Fatal(err)
		}
		if len(want) == 0 || want[len(want)-1] != string(encoded) {
			want = append(want, string(encoded))
		}
	}
	for i := range min(len(want), len(built)) {
		if built[i] != want[i] {
			at := 0
			for at < min(len(built[i]), len(want[i])) && built[i][at] == want[i][at] {
				at++
			}
			from := max(at-40, 0)
			t.Fatalf("snapshot %d was rebuilt, from byte %d on, as\n%.200q\nwant\n%.200q", i, from, built[i][from:], want[i][from:])
		}
	}
	if len(built) != len(want) {
		t.Errorf("%d snapshots arrived, want one for each of the %d that changed", len(built), len(want))
	}
	if patches < len(want)/2 || patched*4 > whole {
		t.Errorf("%d of %d snapshots came as patches, of %d bytes for %d", patches, len(want), patched, whole)
	}
}
