package settings_test

import (
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/internal/nytetest"
	"github.com/interfaces-lab/nyte/server/modules/settings"
	"github.com/interfaces-lab/nyte/server/store"
)

type params = nytetest.Params

func start(t *testing.T, builtIn []settings.Declaration) (*nytetest.Client, *settings.Settings) {
	t.Helper()

	db, err := store.Open(t.Context(), filepath.Join(t.TempDir(), "nyte.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if err := db.Close(); err != nil {
			t.Error(err)
		}
	})
	svc := settings.New(db, builtIn, nil)
	return nytetest.NewRegistry(t, api.NewRegistry(svc.Methods()...)).Owner(), svc
}

func shown(w *nytetest.Stream) map[string]settings.Setting {
	byID := map[string]settings.Setting{}
	for _, s := range w.Next().Decode[[]settings.Setting]("settings") {
		byID[s.ID] = s
	}
	return byID
}

func TestTheOwnerSetsAValueAndASecretsValueIsNeverShown(t *testing.T) {
	t.Parallel()

	owner, svc := start(t, []settings.Declaration{
		{ID: "app.mode", Title: "Mode", Type: settings.TypeChoice, Choices: []settings.Choice{{Value: "fast", Title: "Fast"}, {Value: "safe", Title: "Safe"}}},
		{ID: "app.secret", Title: "Secret", Type: settings.TypeSecret},
	})

	w := owner.Watch("settings.watch", params{})
	if mode := shown(w)["app.mode"]; string(mode.Value) != `"fast"` || mode.Set || mode.Source != settings.Server {
		t.Fatalf("app.mode first shows as %+v, want the server's, fast by default", mode)
	}

	owner.Call("settings.set", params{"id": "app.mode", "value": "safe"}).AssertOK()
	if mode := shown(w)["app.mode"]; string(mode.Value) != `"safe"` || !mode.Set {
		t.Fatalf("after setting it, app.mode shows as %+v", mode)
	}

	const secret = "top-secret-value-999"
	owner.Call("settings.set", params{"id": "app.secret", "value": secret}).AssertOK()
	event := w.Next()
	if strings.Contains(string(event.Raw("")), secret) {
		t.Fatalf("settings.watch sent the secret: %s", event.Raw(""))
	}
	values, _, err := svc.Values(t.Context(), settings.Server)
	if err != nil || string(values["app.secret"]) != `"`+secret+`"` || string(values["app.mode"]) != `"safe"` {
		t.Fatalf("Values = %v, %v; want the secret and safe", values, err)
	}

	owner.Call("settings.set", params{"id": "app.mode", "value": "fast"}).AssertOK()
	if mode := shown(w)["app.mode"]; string(mode.Value) != `"fast"` || mode.Set {
		t.Fatalf("set back to its default, app.mode shows as %+v, want it unset", mode)
	}
}

func TestNullPutsASettingBackAndLeavesASecretWithNoValue(t *testing.T) {
	t.Parallel()

	owner, svc := start(t, []settings.Declaration{
		{ID: "app.count", Title: "Count", Type: settings.TypeInteger, Default: api.JSON("2")},
		{ID: "app.key", Title: "Key", Type: settings.TypeSecret},
	})
	w := owner.Watch("settings.watch", params{})
	shown(w)

	owner.Call("settings.set", params{"id": "app.count", "value": 4}).AssertOK()
	shown(w)
	owner.Call("settings.set", params{"id": "app.key", "value": "sk-123"}).AssertOK()
	if key := shown(w)["app.key"]; !key.Set {
		t.Fatalf("after saving it, app.key shows as %+v, want it set", key)
	}

	owner.Call("settings.set", params{"id": "app.key", "value": nil}).AssertOK()
	if key := shown(w)["app.key"]; key.Set {
		t.Fatalf("after removing it, app.key shows as %+v, want it unset", key)
	}
	owner.Call("settings.set", params{"id": "app.count", "value": nil}).AssertOK()
	if count := shown(w)["app.count"]; count.Set || string(count.Value) != "2" {
		t.Fatalf("after setting it to null, app.count shows as %+v, want its default, 2", count)
	}
	values, _, err := svc.Values(t.Context(), settings.Server)
	if _, ok := values["app.key"]; err != nil || ok || string(values["app.count"]) != "2" {
		t.Fatalf("Values = %v, %v; want no key and the count's default", values, err)
	}

	owner.Call("settings.set", params{"id": "app.key", "value": nil}).AssertOK()
}

func TestAValueThatDoesntFitItsSettingIsRefused(t *testing.T) {
	t.Parallel()

	owner, _ := start(t, []settings.Declaration{
		{ID: "val.flag", Title: "Flag", Type: settings.TypeSwitch},
		{ID: "val.count", Title: "Count", Type: settings.TypeInteger, Min: new(1.0), Max: new(5.0), Default: api.JSON("2")},
		{ID: "val.choice", Title: "Choice", Type: settings.TypeChoice, Choices: []settings.Choice{{Value: "a"}, {Value: "b"}}},
		{ID: "val.body", Title: "Body", Type: settings.TypeText},
	})

	owner.Call("settings.set", params{"id": "val.missing", "value": true}).AssertCode(api.CodeNotFound)
	for _, bad := range []params{
		{"id": "val.flag", "value": "yes"},
		{"id": "val.count", "value": 0},
		{"id": "val.count", "value": 6},
		{"id": "val.count", "value": 2.5},
		{"id": "val.choice", "value": "c"},
		{"id": "val.body", "value": 3},
	} {
		owner.Call("settings.set", bad).AssertCode(api.CodeBadRequest)
	}
	for _, good := range []params{
		{"id": "val.flag", "value": true},
		{"id": "val.count", "value": 5},
		{"id": "val.choice", "value": "b"},
		{"id": "val.body", "value": "é"},
	} {
		owner.Call("settings.set", good).AssertOK()
	}
}

func TestAnExtensionsSettingsAreItsOwnUntilItWithdrawsThem(t *testing.T) {
	t.Parallel()

	owner, svc := start(t, []settings.Declaration{{ID: "server.flag", Title: "Flag", Type: settings.TypeSwitch}})
	w := owner.Watch("settings.watch", params{})
	ids := func() []string {
		var listed []string
		for _, s := range w.Next().Decode[[]settings.Setting]("settings") {
			listed = append(listed, s.Source+"/"+s.ID)
		}
		return listed
	}
	ids()

	withdrawOld, err := svc.Declare("deploy", []settings.Declaration{{ID: "deploy.region", Title: "Region", Type: settings.TypeText, Default: api.JSON(`"eu"`)}}, nil)
	if err != nil {
		t.Fatal(err)
	}
	if got := ids(); !slices.Equal(got, []string{"server/server.flag", "deploy/deploy.region"}) {
		t.Fatalf("after deploy declared, settings.watch has %v", got)
	}
	if _, refused := svc.Declare("other", []settings.Declaration{{ID: "deploy.region", Title: "Mine", Type: settings.TypeSwitch}}, nil); refused == nil {
		t.Error("another source took deploy's setting")
	}

	withdrawNew, err := svc.Declare("deploy", []settings.Declaration{{ID: "deploy.cluster", Title: "Cluster", Type: settings.TypeText}}, nil)
	if err != nil {
		t.Fatal(err)
	}
	ids()
	withdrawOld()
	values, _, err := svc.Values(t.Context(), "deploy")
	if err != nil || len(values) != 1 || string(values["deploy.cluster"]) != `""` {
		t.Fatalf("after the old declaration's withdraw, deploy's values are %v, %v; want the new one's", values, err)
	}

	withdrawNew()
	if got := ids(); !slices.Equal(got, []string{"server/server.flag"}) {
		t.Fatalf("after deploy withdrew, settings.watch has %v", got)
	}
}

func TestAnExtensionDeclaresOnlyItsOwnSettings(t *testing.T) {
	t.Parallel()

	if settings.Check("deploy", []settings.Declaration{{ID: "other.b", Title: "B", Type: settings.TypeSwitch}}) == nil {
		t.Error("deploy declared other.b")
	}
	if settings.Check("deploy", []settings.Declaration{{ID: "deploy.b", Title: "B", Type: settings.TypeChoice}}) == nil {
		t.Error("deploy declared a choice with nothing to choose")
	}
	if settings.Check("deploy", []settings.Declaration{{ID: "deploy.b", Title: "B", Type: settings.TypeMultiple}}) == nil {
		t.Error("deploy declared a multiple with nothing to choose")
	}
	if err := settings.Check("deploy", []settings.Declaration{{ID: "deploy.b", Title: "B", Type: settings.TypeSwitch}}); err != nil {
		t.Errorf("deploy couldn't declare deploy.b: %v", err)
	}
}

func TestTheFirstSourceToGiveASectionAnIconKeepsIt(t *testing.T) {
	t.Parallel()

	db, err := store.Open(t.Context(), filepath.Join(t.TempDir(), "nyte.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if err := db.Close(); err != nil {
			t.Error(err)
		}
	})
	svc := settings.New(db, nil, []settings.Section{{Title: "Storage", Icon: "archive"}})
	owner := nytetest.NewRegistry(t, api.NewRegistry(svc.Methods()...)).Owner()
	w := owner.Watch("settings.watch", params{})
	sections := func() []settings.Section { return w.Next().Decode[[]settings.Section]("sections") }

	if got := sections(); !slices.Equal(got, []settings.Section{{Title: "Storage", Icon: "archive"}}) {
		t.Fatalf("at first settings.watch has the sections %v, want the server's", got)
	}

	withdraw, err := svc.Declare("web", nil, []settings.Section{{Title: "Storage", Icon: "database"}, {Title: "Web Search", Icon: "globe"}})
	if err != nil {
		t.Fatal(err)
	}
	if got := sections(); !slices.Equal(got, []settings.Section{{Title: "Storage", Icon: "archive"}, {Title: "Web Search", Icon: "globe"}}) {
		t.Fatalf("after web declared, settings.watch has the sections %v, want Storage's icon kept and Web Search's added", got)
	}

	withdraw()
	if got := sections(); !slices.Equal(got, []settings.Section{{Title: "Storage", Icon: "archive"}}) {
		t.Fatalf("after web withdrew, settings.watch has the sections %v", got)
	}
}

func TestAMultipleKeepsEachOfItsChoicesOnceInTheirOrder(t *testing.T) {
	t.Parallel()

	db, err := store.Open(t.Context(), filepath.Join(t.TempDir(), "nyte.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if err := db.Close(); err != nil {
			t.Error(err)
		}
	})
	choices := []settings.Choice{{Value: "waiting", Title: "Needs you"}, {Value: "failed", Title: "Fails"}, {Value: "done", Title: "Finishes"}}
	declared := []settings.Declaration{
		{ID: "app.when", Title: "When", Page: settings.PageNotifications, Type: settings.TypeMultiple, Default: api.JSON(`["failed","waiting","failed"]`), Choices: choices},
		{ID: "app.none", Title: "None", Type: settings.TypeMultiple, Choices: choices},
	}
	owner := nytetest.NewRegistry(t, api.NewRegistry(settings.New(db, declared, nil).Methods()...)).Owner()

	w := owner.Watch("settings.watch", params{})
	first := shown(w)
	if when := first["app.when"]; string(when.Default) != `["waiting","failed"]` || string(when.Value) != `["waiting","failed"]` || when.Set || when.Page != settings.PageNotifications {
		t.Fatalf("app.when first shows as %+v, want its default in the order of its choices, unset, on notifications", when)
	}
	if none := first["app.none"]; string(none.Value) != "[]" || none.Page != "" {
		t.Fatalf("a multiple declared without a default or a page shows as %+v, want none chosen and no page", none)
	}

	for _, bad := range []any{"waiting", []string{"waiting", "later"}, []any{1}, []any{nil}, map[string]bool{"done": true}} {
		owner.Call("settings.set", params{"id": "app.when", "value": bad}).AssertCode(api.CodeBadRequest)
	}

	owner.Call("settings.set", params{"id": "app.when", "value": []string{"done", "waiting", "done"}}).AssertOK()
	if when := shown(w)["app.when"]; string(when.Value) != `["waiting","done"]` || !when.Set {
		t.Fatalf("set to done, waiting and done, app.when shows as %+v, want waiting and done, set", when)
	}

	owner.Call("settings.set", params{"id": "app.when", "value": []string{}}).AssertOK()
	if when := shown(w)["app.when"]; string(when.Value) != "[]" || !when.Set {
		t.Fatalf("set to none, app.when shows as %+v, want none, set", when)
	}

	again := nytetest.NewRegistry(t, api.NewRegistry(settings.New(db, declared, nil).Methods()...)).Owner()
	if when := shown(again.Watch("settings.watch", params{}))["app.when"]; string(when.Value) != "[]" || !when.Set {
		t.Fatalf("read again from the store, app.when shows as %+v, want none, set", when)
	}

	owner.Call("settings.set", params{"id": "app.when", "value": []string{"failed", "waiting"}}).AssertOK()
	if when := shown(w)["app.when"]; string(when.Value) != `["waiting","failed"]` || when.Set {
		t.Fatalf("set to its default in another order, app.when shows as %+v, want it unset", when)
	}
}
