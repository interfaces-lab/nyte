package desks_test

import (
	"encoding/json/v2"
	"fmt"
	"os"
	"reflect"
	"slices"
	"testing"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/internal/nytetest"
)

type params = nytetest.Params

type fixture struct {
	Name string         `json:"name"`
	Desk map[string]any `json:"desk"`
	Ops  []any          `json:"ops"`
	Want map[string]any `json:"want"`
}

type deskList struct {
	Desks []map[string]any `json:"desks"`
}

func stop(stream *nytetest.Stream) {
	stream.Cancel()
	stream.End().AssertCode(api.CodeCanceled)
}

func desk(t *testing.T, owner *nytetest.Client, id string) map[string]any {
	t.Helper()
	for _, d := range owner.First("desks.watch", nil).Decode[deskList]("").Desks {
		if d["id"] == id {
			return d
		}
	}
	t.Fatalf("desks.watch has no desk %s", id)
	return nil
}

func withoutRevision(d map[string]any) map[string]any {
	kept := map[string]any{}
	for k, v := range d {
		if k != "revision" {
			kept[k] = v
		}
	}
	return kept
}

func open(t *testing.T, owner *nytetest.Client, d map[string]any) {
	t.Helper()
	owner.Call("desks.create", params{"id": d["id"], "label": d["label"], "tab": "seed-tab", "pane": "seed-pane", "draft": "seed-draft"}).AssertOK()
	var ops []any
	for _, tab := range d["tabs"].([]any) {
		ops = append(ops, params{"kind": "tab.open", "new_tab": tab})
	}
	for _, bench := range d["benches"].([]any) {
		ops = append(ops, params{"kind": "bench.open", "bench": bench})
	}
	ops = append(ops, params{"kind": "tab.close", "tab": "seed-tab"})
	owner.Call("desks.change", params{"desk": d["id"], "ops": ops}).AssertOK()
}

func encode(v any) string {
	out, _ := json.Marshal(v, json.Deterministic(true))
	return string(out)
}

func same(a, b any) bool {
	var left, right any
	_ = json.Unmarshal([]byte(encode(a)), &left)
	_ = json.Unmarshal([]byte(encode(b)), &right)
	return reflect.DeepEqual(left, right)
}

func TestOpsMatchTheSharedFixtures(t *testing.T) {
	t.Parallel()

	raw, err := os.ReadFile("testdata/ops.json")
	if err != nil {
		t.Fatal(err)
	}
	var cases []fixture
	if err := json.Unmarshal(raw, &cases); err != nil {
		t.Fatal(err)
	}

	owner := nytetest.New(t).Owner()
	names := map[string]bool{}

	for i, c := range cases {
		if names[c.Name] {
			t.Errorf("two cases are named %q", c.Name)
		}
		names[c.Name] = true

		id := fmt.Sprintf("desk-%d", i)
		c.Desk["id"] = id
		open(t, owner, c.Desk)
		before := desk(t, owner, id)
		if got := withoutRevision(before); !reflect.DeepEqual(got, c.Desk) {
			t.Errorf("%s: the desk opened as\n%s\nwant\n%s", c.Name, encode(got), encode(c.Desk))
			continue
		}

		changed := owner.Call("desks.change", params{"desk": id, "base": before["revision"], "ops": c.Ops})
		after := desk(t, owner, id)

		if code, failing := c.Want["error"].(string); failing {
			changed.AssertCode(api.Code(code))
			if !reflect.DeepEqual(after, before) {
				t.Errorf("%s: a failed desks.change changed the desk to\n%s", c.Name, encode(after))
			}
			continue
		}

		if refused := changed.Err(); refused != nil {
			t.Errorf("%s: desks.change was refused with %s: %s", c.Name, refused.Code, refused.Message)
			continue
		}
		if got, want := changed.Decode[float64]("revision"), before["revision"].(float64)+1; got != want {
			t.Errorf("%s: desks.change answered revision %v, want %v", c.Name, got, want)
		}
		c.Want["id"] = id
		if got := withoutRevision(after); !reflect.DeepEqual(got, c.Want) {
			t.Errorf("%s: the desk is\n%s\nwant\n%s", c.Name, encode(got), encode(c.Want))
		}
	}
}

func TestDesksWatchFollowsTheDesksInTheirOrder(t *testing.T) {
	t.Parallel()

	owner := nytetest.New(t).Owner()
	next := owner.Watch("desks.watch", nil)
	defer stop(next)
	next.Until(func(event *nytetest.JSON) bool { return len(event.Decode[deskList]("").Desks) == 0 })

	created := owner.Call("desks.create", params{"id": "d1", "label": "Work", "tab": "t1", "pane": "p1", "draft": "r1"})
	created.JSON().Count("tabs", 1).Equals("tabs.0.id", "t1").Equals("tabs.0.preview", false).Missing("tabs.0.layout.zoom").
		Equals("tabs.0.layout.root.kind", "pane").Equals("tabs.0.layout.root.id", "p1").
		Equals("tabs.0.layout.root.content.kind", "draft").Equals("tabs.0.layout.root.content.draft", "r1").
		Count("benches", 0).Equals("revision", 1)
	first := created.Decode[map[string]any]("")
	owner.Call("desks.create", params{"id": "d2", "label": "Play", "tab": "t1", "pane": "p1", "draft": "r1"}).AssertOK()
	again := owner.Call("desks.create", params{"id": "d1", "label": "Work", "tab": "t9", "pane": "p9", "draft": "r9"}).Decode[map[string]any]("")
	if !reflect.DeepEqual(again, first) {
		t.Errorf("desks.create again answered %s, want the desk as it was, %s", encode(again), encode(first))
	}
	owner.Call("desks.create", params{"id": "d1", "label": "Other", "tab": "t1", "pane": "p1", "draft": "r1"}).AssertCode(api.CodeIDInUse)
	owner.Call("desks.create", params{"id": "d3", "label": " ", "tab": "t1", "pane": "p1", "draft": "r1"}).AssertCode(api.CodeInvalid)
	next.Until(func(event *nytetest.JSON) bool {
		return slices.EqualFunc(event.Decode[deskList]("").Desks, []string{"Work", "Play"}, func(d map[string]any, label string) bool { return d["label"] == label })
	})

	owner.Call("desks.change", params{"desk": "d2", "ops": []any{params{"kind": "tab.set", "tab": "t1", "preview": true}}}).AssertOK()
	changed := next.Until(func(event *nytetest.JSON) bool { return event.Decode[bool]("desks.1.tabs.0.preview") }).Decode[deskList]("")
	if revision := changed.Desks[1]["revision"]; revision != 2.0 || changed.Desks[0]["label"] != "Work" {
		t.Errorf("after a change of the second desk the desks are %s; want Work first and the changed desk at revision 2", encode(changed))
	}

	owner.Call("desks.change", params{"desk": "nope", "ops": []any{params{"kind": "tab.close", "tab": "t1"}}}).AssertCode(api.CodeNotFound)
}

func TestDesksSurviveARestart(t *testing.T) {
	t.Parallel()

	app := nytetest.New(t)
	app.Owner().Call("desks.create", params{"id": "d1", "label": "One", "tab": "t1", "pane": "p1", "draft": "r1"}).AssertOK()
	app.Owner().Call("desks.create", params{"id": "d2", "label": "Two", "tab": "t1", "pane": "p1", "draft": "r1"}).AssertOK()
	app.Owner().Call("desks.change", params{"desk": "d1", "ops": []any{
		params{"kind": "pane.open", "layout": params{"tab": "t1"}, "new_pane": params{"id": "p2", "content": params{"kind": "draft", "draft": "r2"}}, "place": params{"kind": "beside", "target": "p1", "edge": "end"}},
		params{"kind": "bench.add", "folder": "/work", "bench_tab": params{"id": "e1", "kind": "editor"}},
	}}).AssertOK()
	before := app.Owner().First("desks.watch", nil).Decode[deskList]("")

	app.Restart()

	if after := app.Owner().First("desks.watch", nil).Decode[deskList](""); !reflect.DeepEqual(after, before) {
		t.Errorf("after a restart the desks are\n%s\nwant\n%s", encode(after), encode(before))
	}
}

func TestAReplaceMadeOnAStaleViewIsRefusedWhenThePaneChanged(t *testing.T) {
	t.Parallel()

	owner := nytetest.New(t).Owner()
	sent, picked := nytetest.NewID("chat"), nytetest.NewID("chat")
	for _, chat := range []string{sent, picked} {
		owner.Call("chats.create", params{"id": chat}).AssertOK()
	}
	owner.Call("desks.create", params{"id": "d1", "label": "Main", "tab": "t1", "pane": "p1", "draft": "r1"}).AssertOK()
	seen := desk(t, owner, "d1")
	draft := seen["tabs"].([]any)[0].(map[string]any)["layout"].(map[string]any)["root"].(map[string]any)["content"]
	replace := func(chat string) params {
		return params{"kind": "pane.replace", "layout": params{"tab": "t1"}, "pane": "p1", "content": params{"kind": "chat", "chat": chat}}
	}
	expectDraft := []any{params{"layout": params{"tab": "t1"}, "pane": "p1", "content": draft}}

	owner.Call("desks.change", params{"desk": "d1", "base": seen["revision"], "expect": expectDraft, "ops": []any{replace(sent)}}).AssertOK()
	before := desk(t, owner, "d1")

	owner.Call("desks.change", params{"desk": "d1", "base": seen["revision"], "expect": expectDraft, "ops": []any{replace(picked)}}).AssertCode(api.CodeConflict)
	if after := desk(t, owner, "d1"); !reflect.DeepEqual(after, before) {
		t.Errorf("a refused stale replace changed the desk to\n%s\nwant\n%s", encode(after), encode(before))
	}

	owner.Call("desks.change", params{"desk": "d1", "expect": []any{params{"layout": params{"tab": "t1"}, "pane": "gone", "content": draft}}, "ops": []any{replace(picked)}}).AssertCode(api.CodeNotFound)
	owner.Call("desks.change", params{"desk": "d1", "base": seen["revision"], "expect": []any{params{"layout": params{"tab": "t1"}, "pane": "p1", "content": params{"kind": "chat", "chat": sent}}}, "ops": []any{replace(picked)}}).AssertOK()
}

func chatPane(pane, chat string) params {
	return params{"kind": "pane", "id": pane, "content": params{"kind": "chat", "chat": chat}}
}

func TestGoneChatsCloseTheirPanes(t *testing.T) {
	t.Parallel()

	owner := nytetest.New(t).Owner()
	kept, archived, deleted := nytetest.NewID("chat"), nytetest.NewID("chat"), nytetest.NewID("chat")
	for _, chat := range []string{kept, archived, deleted} {
		owner.Call("chats.create", params{"id": chat}).AssertOK()
	}

	open := func(desk string, tabs ...params) {
		owner.Call("desks.create", params{"id": desk, "label": desk, "tab": "seed", "pane": "seed-pane", "draft": "seed-draft"}).AssertOK()
		var ops []any
		for _, tab := range tabs {
			ops = append(ops, params{"kind": "tab.open", "new_tab": tab})
		}
		owner.Call("desks.change", params{"desk": desk, "ops": append(ops, params{"kind": "tab.close", "tab": "seed"})}).AssertOK()
	}
	row := params{"kind": "split", "id": "s1", "direction": "row", "children": []any{
		params{"node": chatPane("a", kept), "size": 1},
		params{"node": chatPane("b", archived), "size": 1},
	}}
	open("d1", params{"id": "t1", "preview": false, "layout": params{"root": row, "zoom": "b"}}, params{"id": "t2", "preview": false, "layout": params{"root": chatPane("c", deleted)}})
	open("d2", params{"id": "t1", "preview": false, "layout": params{"root": chatPane("a", archived)}})

	next := owner.Watch("desks.watch", nil)
	defer stop(next)
	next.Next()

	owner.Call("chats.archive", params{"chat": archived, "archived": true}).AssertOK()
	listed := next.Until(func(event *nytetest.JSON) bool {
		return len(event.Decode[[]any]("desks.1.tabs")) == 0
	}).Decode[deskList]("")
	if got := listed.Desks[0]["tabs"].([]any)[0]; !same(got, params{"id": "t1", "preview": false, "layout": params{"root": chatPane("a", kept)}}) {
		t.Errorf("after the archive, d1's first tab is %s, want only the kept chat's pane, unzoomed", encode(got))
	}
	if listed.Desks[0]["revision"] != 3.0 || listed.Desks[1]["revision"] != 3.0 {
		t.Errorf("the cleanup counts as a change of each desk it changed: revisions %v and %v, want 3", listed.Desks[0]["revision"], listed.Desks[1]["revision"])
	}

	owner.Call("chats.archive", params{"chat": archived, "archived": false}).AssertOK()
	owner.Call("chats.delete", params{"chat": deleted}).AssertOK()
	listed = next.Until(func(event *nytetest.JSON) bool {
		return len(event.Decode[[]any]("desks.0.tabs")) == 1
	}).Decode[deskList]("")
	if listed.Desks[0]["tabs"].([]any)[0].(map[string]any)["id"] != "t1" || listed.Desks[0]["revision"] != 4.0 {
		t.Errorf("after the delete, d1 is %s, want its first tab left, at revision 4", encode(listed.Desks[0]))
	}
}

func TestRemovedTerminalsCloseTheirBenchTabs(t *testing.T) {
	t.Parallel()

	owner := nytetest.New(t).Owner()
	folder := t.TempDir()
	gone, stays := nytetest.NewID("term"), nytetest.NewID("term")
	for _, term := range []string{gone, stays} {
		owner.Call("terminals.start", params{"id": term, "folder": folder, "command": "cat", "columns": 80, "rows": 24}).AssertOK()
	}

	owner.Call("desks.create", params{"id": "d1", "label": "d1", "tab": "t1", "pane": "p1", "draft": "r1"}).AssertOK()
	owner.Call("desks.change", params{"desk": "d1", "ops": []any{
		params{"kind": "bench.add", "folder": folder, "bench_tab": params{"id": "x1", "kind": "terminal", "refs": params{"terminal": gone}, "state": params{"owner": "user"}}},
		params{"kind": "bench.add", "folder": folder, "bench_tab": params{"id": "x2", "kind": "terminal", "refs": params{"terminal": stays}, "state": params{"owner": "job"}}, "place": params{"kind": "beside", "target": "pane-x1", "edge": "end"}},
	}}).AssertOK()

	next := owner.Watch("desks.watch", nil)
	defer stop(next)
	next.Next()

	owner.Call("terminals.stop", params{"id": gone}).AssertOK()
	owner.Call("terminals.remove", params{"id": gone}).AssertOK()
	bench := next.Until(func(event *nytetest.JSON) bool {
		return len(event.Decode[[]any]("desks.0.benches.0.tabs")) == 1
	}).Decode[map[string]any]("desks.0.benches.0")

	want := params{"folder": folder, "tabs": []any{params{"id": "x2", "kind": "terminal", "refs": params{"terminal": stays}, "state": params{"owner": "job"}}}, "layout": params{"root": params{"kind": "pane", "id": "pane-x2", "content": "x2"}}}
	if !same(bench, want) {
		t.Errorf("after the terminal's removal the bench is\n%s\nwant\n%s", encode(bench), encode(want))
	}
	owner.Call("terminals.stop", params{"id": stays}).AssertOK()
}
