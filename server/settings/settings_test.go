package settings_test

import (
	"context"
	"encoding/json/jsontext"
	"encoding/json/v2"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"math"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/client"
	"github.com/interfaces-lab/nyte/server/connections"
	"github.com/interfaces-lab/nyte/server/settings"
	"github.com/interfaces-lab/nyte/server/store"
)

type params = map[string]any

type listSnapshot struct {
	Settings []settings.Setting `json:"settings"`
	Form     settings.Form      `json:"form"`
}

type harness struct {
	t        *testing.T
	settings *settings.Settings
	owner    *client.Client
}

func start(t *testing.T, builtIn []settings.Declaration) *harness {
	t.Helper()

	dir := t.TempDir()

	db, err := store.Open(t.Context(), filepath.Join(dir, "nyte.db"))
	if err != nil {
		t.Fatal(err)
	}

	svc := settings.New(db, builtIn)
	reg := api.NewRegistry(svc.Methods()...)
	socket := filepath.Join(dir, "s")
	serving, stopServing := context.WithCancel(context.Background())
	served := make(chan error, 1)

	go func() {
		served <- connections.Serve(
			serving,
			reg,
			slog.New(slog.NewTextHandler(io.Discard, nil)),
			connections.Socket{Path: socket, Admit: connections.Owner},
		)
	}()

	t.Cleanup(func() {
		stopServing()

		if err := errors.Join(<-served, db.Close()); err != nil {
			t.Errorf("stopping test server: %v", err)
		}
	})

	var owner *client.Client

	for deadline := time.Now().Add(10 * time.Second); ; time.Sleep(time.Millisecond) {
		var dialErr error

		owner, dialErr = client.Dial(t.Context(), socket)
		if dialErr == nil {
			t.Cleanup(func() { _ = owner.Close() })

			break
		}

		if time.Now().After(deadline) {
			t.Fatalf("server never listened on %s: %v", socket, dialErr)
		}
	}

	return &harness{t: t, settings: svc, owner: owner}
}

type watcher struct {
	t      *testing.T
	events chan listSnapshot
	raw    chan string
	ended  chan error
	cancel context.CancelFunc
}

func (h *harness) watch() *watcher {
	h.t.Helper()

	ctx, cancel := context.WithCancel(h.t.Context())
	w := &watcher{
		t:      h.t,
		events: make(chan listSnapshot, 16),
		raw:    make(chan string, 16),
		ended:  make(chan error, 1),
		cancel: cancel,
	}

	h.t.Cleanup(func() {
		cancel()

		if err := <-w.ended; err != nil && !errors.Is(err, context.Canceled) {
			h.t.Errorf("settings.watch ended with %v", err)
		}
	})

	go func() {
		w.ended <- h.owner.Stream(ctx, "settings.watch", params{}, func(event jsontext.Value) error {
			var snap listSnapshot
			if err := json.Unmarshal(event, &snap); err != nil {
				return err
			}

			w.raw <- string(event)
			w.events <- snap

			return nil
		}, nil)
	}()

	return w
}

func (w *watcher) next() (listSnapshot, string) {
	w.t.Helper()

	select {
	case snap := <-w.events:
		return snap, <-w.raw
	case err := <-w.ended:
		w.t.Fatalf("settings.watch ended early: %v", err)
	case <-time.After(10 * time.Second):
		w.t.Fatal("timed out waiting for settings.watch event")
	}

	return listSnapshot{}, ""
}

func findField(t *testing.T, form settings.Form, id string) settings.FormField {
	t.Helper()

	for _, section := range form.Sections {
		for _, field := range section.Fields {
			if field.ID == id {
				return field
			}
		}
	}

	t.Fatalf("field %q not found in form %+v", id, form)

	return settings.FormField{}
}

func TestWatchInitialForm(t *testing.T) {
	t.Parallel()

	builtIn := []settings.Declaration{
		{
			ID:          "agents.pause_on_sleep",
			Title:       "Pause on sleep",
			Description: "Pause active runs when sleeping.",
			Section:     "Agents",
			Type:        settings.TypeSwitch,
			Default:     api.JSON("true"),
		},
		{
			ID:      "notifications.enabled",
			Title:   "Show notifications",
			Section: "Notifications",
			Type:    settings.TypeSwitch,
			Default: api.JSON("true"),
		},
		{
			ID:          "agents.retries",
			Title:       "Retry count",
			Section:     "Agents",
			Type:        settings.TypeInteger,
			Default:     api.JSON("3"),
			Min:         new(float64(0)),
			Max:         new(float64(10)),
			Step:        new(float64(1)),
			Placeholder: "3",
		},
		{
			ID:          "general.label",
			Title:       "Machine label",
			Type:        settings.TypeText,
			Default:     api.JSON(`"work"`),
			MinLength:   2,
			MaxLength:   32,
			Pattern:     "^[a-z0-9-]+$",
			Placeholder: "workstation",
		},
	}

	h := start(t, builtIn)

	if _, err := h.settings.Declare("zeta", []settings.Declaration{
		{
			ID:      "zeta.ratio",
			Title:   "Ratio",
			Type:    settings.TypeNumber,
			Default: api.JSON("0.5"),
			Min:     new(float64(0)),
			Max:     new(float64(1)),
			Step:    new(0.25),
		},
	}); err != nil {
		t.Fatal(err)
	}

	if _, err := h.settings.Declare("alpha", []settings.Declaration{
		{
			ID:      "alpha.region",
			Title:   "Region",
			Section: "API Access",
			Type:    settings.TypeChoice,
			Choices: []settings.Choice{
				{Value: "eu", Title: "Europe"},
				{Value: "us"},
			},
		},
		{
			ID:          "alpha.token",
			Title:       "API Token",
			Section:     "API Access",
			Type:        settings.TypeSecret,
			MinLength:   8,
			Placeholder: "tok-...",
		},
		{
			ID:    "alpha.note",
			Title: "Note",
			Type:  settings.TypeText,
		},
	}); err != nil {
		t.Fatal(err)
	}

	w := h.watch()
	snap, _ := w.next()

	var listed listSnapshot
	if err := h.owner.Call(t.Context(), "settings.list", params{}, &listed); err != nil {
		t.Fatalf("settings.list: %v", err)
	}

	wantSectionIDs := []string{
		"server.agents",
		"server.notifications",
		"server.general",
		"alpha.api-access",
		"alpha",
		"zeta",
	}

	var gotSectionIDs []string
	for _, sec := range snap.Form.Sections {
		gotSectionIDs = append(gotSectionIDs, sec.ID)
	}

	if !slices.Equal(gotSectionIDs, wantSectionIDs) {
		t.Fatalf("section order = %v, want %v", gotSectionIDs, wantSectionIDs)
	}

	if len(listed.Form.Sections) != len(snap.Form.Sections) {
		t.Fatalf("settings.list returned %d sections, watch returned %d", len(listed.Form.Sections), len(snap.Form.Sections))
	}

	if sec := snap.Form.Sections[0]; sec.Title != "Agents" || sec.Source != settings.Server || len(sec.Fields) != 2 || sec.Fields[0].ID != "agents.pause_on_sleep" || sec.Fields[1].ID != "agents.retries" {
		t.Errorf("server.agents section = %+v, want Agents with pause_on_sleep then retries", sec)
	}

	if sec := snap.Form.Sections[2]; sec.Title != "General" || sec.Source != settings.Server {
		t.Errorf("server.general section = %+v, want title General and source server", sec)
	}

	if sec := snap.Form.Sections[4]; sec.Title != "alpha" || sec.Source != "alpha" {
		t.Errorf("alpha default section = %+v, want title alpha and source alpha", sec)
	}

	toggle := findField(t, snap.Form, "agents.pause_on_sleep")
	if toggle.Kind != settings.KindToggle || string(toggle.Value) != "true" || string(toggle.Default) != "true" || toggle.Set || toggle.Resettable || toggle.Description != "Pause active runs when sleeping." {
		t.Errorf("toggle field = %+v", toggle)
	}

	if toggle.Validation != (settings.FieldValidation{}) {
		t.Errorf("toggle validation = %+v, want empty", toggle.Validation)
	}

	integer := findField(t, snap.Form, "agents.retries")
	if integer.Kind != settings.KindInteger || string(integer.Value) != "3" || !integer.Validation.Integer || integer.Validation.Min == nil || *integer.Validation.Min != 0 || integer.Validation.Max == nil || *integer.Validation.Max != 10 || integer.Validation.Step == nil || *integer.Validation.Step != 1 || integer.Placeholder != "3" {
		t.Errorf("integer field = %+v", integer)
	}

	text := findField(t, snap.Form, "general.label")
	if text.Kind != settings.KindText || string(text.Value) != `"work"` || !text.Validation.Required || text.Validation.MinLength != 2 || text.Validation.MaxLength != 32 || text.Validation.Pattern != "^[a-z0-9-]+$" || text.Placeholder != "workstation" {
		t.Errorf("text field = %+v", text)
	}

	unboundedText := findField(t, snap.Form, "alpha.note")
	if unboundedText.Kind != settings.KindText || unboundedText.Validation.Required || unboundedText.Validation.MaxLength != 64<<10 {
		t.Errorf("unbounded text field = %+v, want max_length=%d", unboundedText, 64<<10)
	}

	number := findField(t, snap.Form, "zeta.ratio")
	if number.Kind != settings.KindNumber || string(number.Value) != "0.5" || number.Validation.Integer || number.Validation.Min == nil || *number.Validation.Min != 0 || number.Validation.Max == nil || *number.Validation.Max != 1 || number.Validation.Step == nil || *number.Validation.Step != 0.25 {
		t.Errorf("number field = %+v", number)
	}

	choice := findField(t, snap.Form, "alpha.region")
	wantOptions := []settings.Choice{{Value: "eu", Title: "Europe"}, {Value: "us", Title: "us"}}
	if choice.Kind != settings.KindSelect || string(choice.Value) != `"eu"` || string(choice.Default) != `"eu"` || !choice.Validation.Required || !slices.Equal(choice.Options, wantOptions) {
		t.Errorf("select field = %+v, want options %+v", choice, wantOptions)
	}

	secret := findField(t, snap.Form, "alpha.token")
	if secret.Kind != settings.KindSecret || len(secret.Value) > 0 || len(secret.Default) > 0 || secret.Set || secret.Resettable || !secret.Validation.Required || secret.Validation.MinLength != 8 || secret.Validation.MaxLength != 64<<10 || secret.Placeholder != "tok-..." {
		t.Errorf("secret field = %+v", secret)
	}
}

func TestEmptyFormSectionsIsArray(t *testing.T) {
	t.Parallel()

	h := start(t, nil)
	w := h.watch()
	snap, raw := w.next()

	if snap.Form.Sections == nil || len(snap.Form.Sections) != 0 {
		t.Fatalf("empty form sections = %#v, want non-nil empty slice", snap.Form.Sections)
	}

	if !strings.Contains(raw, `"sections":[]`) {
		t.Errorf("raw watch event = %s, want empty JSON array for sections", raw)
	}
}

func TestWatchSetAndReset(t *testing.T) {
	t.Parallel()

	h := start(t, []settings.Declaration{
		{
			ID:      "app.mode",
			Title:   "Mode",
			Section: "General",
			Type:    settings.TypeChoice,
			Choices: []settings.Choice{{Value: "fast", Title: "Fast"}, {Value: "safe", Title: "Safe"}},
		},
		{
			ID:      "app.secret",
			Title:   "Secret",
			Section: "General",
			Type:    settings.TypeSecret,
		},
	})

	w := h.watch()
	initial, _ := w.next()

	if f := findField(t, initial.Form, "app.mode"); string(f.Value) != `"fast"` || f.Set || f.Resettable {
		t.Fatalf("initial app.mode = %+v", f)
	}

	if err := h.owner.Call(t.Context(), "settings.set", params{"id": "app.mode", "value": "safe"}, nil); err != nil {
		t.Fatalf("settings.set app.mode: %v", err)
	}

	afterSet, _ := w.next()
	if f := findField(t, afterSet.Form, "app.mode"); string(f.Value) != `"safe"` || string(f.Default) != `"fast"` || !f.Set || !f.Resettable {
		t.Fatalf("after set app.mode = %+v", f)
	}

	const secretValue = "top-secret-value-999"

	if err := h.owner.Call(t.Context(), "settings.set", params{"id": "app.secret", "value": secretValue}, nil); err != nil {
		t.Fatalf("settings.set app.secret: %v", err)
	}

	afterSecret, rawSecret := w.next()
	if strings.Contains(rawSecret, secretValue) {
		t.Fatalf("secret value leaked into settings.watch payload: %s", rawSecret)
	}

	if f := findField(t, afterSecret.Form, "app.secret"); !f.Set || !f.Resettable || len(f.Value) > 0 || len(f.Default) > 0 {
		t.Fatalf("after set app.secret = %+v", f)
	}

	for _, s := range afterSecret.Settings {
		if s.ID == "app.secret" && (len(s.Value) > 0 || !s.Set) {
			t.Fatalf("settings entry for secret = %+v, want set with no value", s)
		}
	}

	values, _, err := h.settings.Values(t.Context(), settings.Server)
	if err != nil {
		t.Fatalf("Values: %v", err)
	}

	if string(values["app.secret"]) != `"`+secretValue+`"` {
		t.Fatalf("Values secret = %s, want %q", values["app.secret"], secretValue)
	}

	if err := h.owner.Call(t.Context(), "settings.reset", params{"id": "app.mode"}, nil); err != nil {
		t.Fatalf("settings.reset app.mode: %v", err)
	}

	afterResetMode, _ := w.next()
	if f := findField(t, afterResetMode.Form, "app.mode"); string(f.Value) != `"fast"` || f.Set || f.Resettable {
		t.Fatalf("after reset app.mode = %+v", f)
	}

	if err := h.owner.Call(t.Context(), "settings.reset", params{"id": "app.secret"}, nil); err != nil {
		t.Fatalf("settings.reset app.secret: %v", err)
	}

	afterResetSecret, _ := w.next()
	if f := findField(t, afterResetSecret.Form, "app.secret"); f.Set || f.Resettable || len(f.Value) > 0 {
		t.Fatalf("after reset app.secret = %+v", f)
	}
}

func TestWatchExtensionLifecycle(t *testing.T) {
	t.Parallel()

	h := start(t, []settings.Declaration{
		{ID: "server.flag", Title: "Flag", Type: settings.TypeSwitch},
	})

	w := h.watch()
	snap0, _ := w.next()
	if len(snap0.Form.Sections) != 1 || snap0.Form.Sections[0].ID != "server.general" {
		t.Fatalf("initial sections = %+v, want only server.general", snap0.Form.Sections)
	}

	withdrawOld, err := h.settings.Declare("deploy", []settings.Declaration{
		{ID: "deploy.region", Title: "Region", Section: "Cloud", Type: settings.TypeText, Default: api.JSON(`"eu"`)},
	})
	if err != nil {
		t.Fatalf("Declare v1: %v", err)
	}

	snap1, _ := w.next()
	if len(snap1.Form.Sections) != 2 || snap1.Form.Sections[1].ID != "deploy.cloud" {
		t.Fatalf("after declare v1 sections = %+v", snap1.Form.Sections)
	}

	withdrawNew, err := h.settings.Declare("deploy", []settings.Declaration{
		{ID: "deploy.cluster", Title: "Cluster", Section: "Runtime", Type: settings.TypeText, Default: api.JSON(`"prod"`)},
	})
	if err != nil {
		t.Fatalf("Declare v2: %v", err)
	}

	snap2, _ := w.next()
	if len(snap2.Form.Sections) != 2 || snap2.Form.Sections[1].ID != "deploy.runtime" {
		t.Fatalf("after declare v2 sections = %+v", snap2.Form.Sections)
	}

	withdrawOld()

	var afterOld listSnapshot
	if err = h.owner.Call(t.Context(), "settings.list", params{}, &afterOld); err != nil {
		t.Fatalf("settings.list after old withdraw: %v", err)
	}

	if len(afterOld.Form.Sections) != 2 || afterOld.Form.Sections[1].ID != "deploy.runtime" {
		t.Fatalf("old withdraw clobbered superseded declaration: %+v", afterOld.Form.Sections)
	}

	withdrawNew()

	snap3, _ := w.next()
	if len(snap3.Form.Sections) != 1 || snap3.Form.Sections[0].ID != "server.general" {
		t.Fatalf("after new withdraw sections = %+v, want only server.general", snap3.Form.Sections)
	}

	withdrawEmpty, err := h.settings.Declare("empty_ext", nil)
	if err != nil {
		t.Fatalf("Declare empty: %v", err)
	}

	_, _ = w.next()
	withdrawEmpty()
	snap4, _ := w.next()

	if len(snap4.Form.Sections) != 1 || snap4.Form.Sections[0].ID != "server.general" {
		t.Fatalf("after empty withdraw sections = %+v", snap4.Form.Sections)
	}
}

func TestSetValidation(t *testing.T) {
	t.Parallel()

	h := start(t, []settings.Declaration{
		{ID: "val.flag", Title: "Flag", Type: settings.TypeSwitch},
		{ID: "val.count", Title: "Count", Type: settings.TypeInteger, Min: new(float64(1)), Max: new(float64(5)), Default: api.JSON("2")},
		{ID: "val.rate", Title: "Rate", Type: settings.TypeNumber, Min: new(0.5), Max: new(2.5), Default: api.JSON("1")},
		{ID: "val.choice", Title: "Choice", Type: settings.TypeChoice, Choices: []settings.Choice{{Value: "a", Title: "A"}, {Value: "b", Title: "B"}}},
		{ID: "val.slug", Title: "Slug", Type: settings.TypeText, MinLength: 3, MaxLength: 6, Pattern: "^[a-z]+$"},
		{ID: "val.utf8", Title: "Label", Type: settings.TypeText, MinLength: 3, MaxLength: 4},
		{ID: "val.body", Title: "Body", Type: settings.TypeText},
		{ID: "val.secret", Title: "Secret", Type: settings.TypeSecret, MinLength: 4, MaxLength: 8, Pattern: "^[A-Z0-9]+$"},
	})

	reject := func(id string, value any, want api.Code) {
		t.Helper()

		err := h.owner.Call(t.Context(), "settings.set", params{"id": id, "value": value}, nil)
		if refused, ok := errors.AsType[*api.Error](err); !ok || refused.Code != want {
			t.Errorf("settings.set(%q, %#v) = %v, want %s", id, value, err, want)
		}
	}

	accept := func(id string, value any) {
		t.Helper()

		if err := h.owner.Call(t.Context(), "settings.set", params{"id": id, "value": value}, nil); err != nil {
			t.Errorf("settings.set(%q, %#v) failed: %v", id, value, err)
		}
	}

	reject("val.missing", true, api.CodeNotFound)

	reject("val.flag", "yes", api.CodeBadRequest)
	reject("val.flag", nil, api.CodeBadRequest)
	reject("val.count", 0, api.CodeBadRequest)
	reject("val.count", 6, api.CodeBadRequest)
	reject("val.count", 2.5, api.CodeBadRequest)
	reject("val.count", nil, api.CodeBadRequest)
	reject("val.rate", 0.4, api.CodeBadRequest)
	reject("val.rate", 2.6, api.CodeBadRequest)
	reject("val.rate", nil, api.CodeBadRequest)
	reject("val.choice", "c", api.CodeBadRequest)
	reject("val.choice", nil, api.CodeBadRequest)
	reject("val.slug", "ab", api.CodeBadRequest)
	reject("val.slug", "abcdefg", api.CodeBadRequest)
	reject("val.slug", "ABC", api.CodeBadRequest)
	reject("val.slug", nil, api.CodeBadRequest)
	reject("val.utf8", "éé", api.CodeBadRequest)
	reject("val.utf8", "ééééé", api.CodeBadRequest)
	reject("val.secret", "ABC", api.CodeBadRequest)
	reject("val.secret", "ABCDEFGHI", api.CodeBadRequest)
	reject("val.secret", "lower", api.CodeBadRequest)
	reject("val.secret", nil, api.CodeBadRequest)
	reject("val.body", strings.Repeat("é", (64<<10)/2+1), api.CodeBadRequest)

	accept("val.flag", true)
	accept("val.count", 1)
	accept("val.count", 5)
	accept("val.rate", 0.5)
	accept("val.rate", 2.5)
	accept("val.choice", "b")
	accept("val.slug", "abc")
	accept("val.slug", "abcdef")
	accept("val.utf8", "ééé")
	accept("val.body", strings.Repeat("a", 64<<10))
	accept("val.secret", "ABCD1234")
}

func TestCheckDeclarations(t *testing.T) {
	t.Parallel()

	bad := []struct {
		name   string
		source string
		decls  []settings.Declaration
	}{
		{
			name:   "unknown type",
			source: settings.Server,
			decls:  []settings.Declaration{{ID: "a.b", Title: "B", Type: settings.Type("color")}},
		},
		{
			name:   "empty type",
			source: settings.Server,
			decls:  []settings.Declaration{{ID: "a.b", Title: "B"}},
		},
		{
			name:   "min greater than max",
			source: settings.Server,
			decls:  []settings.Declaration{{ID: "a.b", Title: "B", Type: settings.TypeNumber, Min: new(float64(10)), Max: new(float64(5))}},
		},
		{
			name:   "zero step",
			source: settings.Server,
			decls:  []settings.Declaration{{ID: "a.b", Title: "B", Type: settings.TypeNumber, Step: new(float64(0))}},
		},
		{
			name:   "negative step",
			source: settings.Server,
			decls:  []settings.Declaration{{ID: "a.b", Title: "B", Type: settings.TypeInteger, Step: new(float64(-1))}},
		},
		{
			name:   "nan min",
			source: settings.Server,
			decls:  []settings.Declaration{{ID: "a.b", Title: "B", Type: settings.TypeNumber, Min: new(math.NaN())}},
		},
		{
			name:   "inf max",
			source: settings.Server,
			decls:  []settings.Declaration{{ID: "a.b", Title: "B", Type: settings.TypeNumber, Max: new(math.Inf(1))}},
		},
		{
			name:   "inf step",
			source: settings.Server,
			decls:  []settings.Declaration{{ID: "a.b", Title: "B", Type: settings.TypeNumber, Step: new(math.Inf(-1))}},
		},
		{
			name:   "bad regex",
			source: settings.Server,
			decls:  []settings.Declaration{{ID: "a.b", Title: "B", Type: settings.TypeText, Pattern: "[unclosed"}},
		},
		{
			name:   "negative min_length",
			source: settings.Server,
			decls:  []settings.Declaration{{ID: "a.b", Title: "B", Type: settings.TypeText, MinLength: -1}},
		},
		{
			name:   "max_length over limit",
			source: settings.Server,
			decls:  []settings.Declaration{{ID: "a.b", Title: "B", Type: settings.TypeText, MaxLength: 64<<10 + 1}},
		},
		{
			name:   "min_length over max_length",
			source: settings.Server,
			decls:  []settings.Declaration{{ID: "a.b", Title: "B", Type: settings.TypeText, MinLength: 10, MaxLength: 5}},
		},
		{
			name:   "empty choices",
			source: settings.Server,
			decls:  []settings.Declaration{{ID: "a.b", Title: "B", Type: settings.TypeChoice}},
		},
		{
			name:   "empty choice value",
			source: settings.Server,
			decls:  []settings.Declaration{{ID: "a.b", Title: "B", Type: settings.TypeChoice, Choices: []settings.Choice{{Value: "", Title: "None"}}}},
		},
		{
			name:   "duplicate choice",
			source: settings.Server,
			decls:  []settings.Declaration{{ID: "a.b", Title: "B", Type: settings.TypeChoice, Choices: []settings.Choice{{Value: "x"}, {Value: "x"}}}},
		},
		{
			name:   "secret with default",
			source: settings.Server,
			decls:  []settings.Declaration{{ID: "a.b", Title: "B", Type: settings.TypeSecret, Default: api.JSON(`"nope"`)}},
		},
		{
			name:   "wrong extension prefix",
			source: "deploy",
			decls:  []settings.Declaration{{ID: "other.b", Title: "B", Type: settings.TypeSwitch}},
		},
		{
			name:   "default violates min",
			source: settings.Server,
			decls:  []settings.Declaration{{ID: "a.b", Title: "B", Type: settings.TypeInteger, Min: new(float64(5)), Default: api.JSON("2")}},
		},
		{
			name:   "default violates pattern",
			source: settings.Server,
			decls:  []settings.Declaration{{ID: "a.b", Title: "B", Type: settings.TypeText, Pattern: "^[0-9]+$", Default: api.JSON(`"abc"`)}},
		},
		{
			name:   "duplicate setting id",
			source: settings.Server,
			decls: []settings.Declaration{
				{ID: "a.b", Title: "First", Type: settings.TypeSwitch},
				{ID: "a.b", Title: "Second", Type: settings.TypeSwitch},
			},
		},
	}

	for _, tc := range bad {
		if err := settings.Check(tc.source, tc.decls); err == nil {
			t.Errorf("%s: Check accepted invalid declarations %+v", tc.name, tc.decls)
		}
	}

	valid := []settings.Declaration{
		{ID: "ext.flag", Title: "Flag", Type: settings.TypeSwitch, Default: api.JSON("true")},
		{ID: "ext.num", Title: "Num", Type: settings.TypeNumber, Min: new(float64(0)), Max: new(float64(1)), Step: new(0.1), Default: api.JSON("0.5")},
		{ID: "ext.int", Title: "Int", Type: settings.TypeInteger, Min: new(float64(1)), Max: new(float64(10)), Default: api.JSON("5")},
		{ID: "ext.text", Title: "Text", Type: settings.TypeText, MinLength: 2, MaxLength: 10, Pattern: "^[a-z]+$", Default: api.JSON(`"hello"`)},
		{ID: "ext.choice", Title: "Choice", Type: settings.TypeChoice, Choices: []settings.Choice{{Value: "a"}, {Value: "b"}}},
		{ID: "ext.secret", Title: "Secret", Type: settings.TypeSecret, MinLength: 8, MaxLength: 64, Pattern: "^[a-zA-Z0-9]+$"},
	}

	if err := settings.Check("ext", valid); err != nil {
		t.Errorf("Check rejected valid declarations: %v", err)
	}
}

func TestManifestSchema(t *testing.T) {
	t.Parallel()

	svc := settings.New(nil, []settings.Declaration{
		{ID: "agents.pause_on_sleep", Title: "Pause", Section: "Agents", Type: settings.TypeSwitch},
	})
	manifest := api.NewRegistry(svc.Methods()...).Manifest()

	for _, def := range []string{
		"settings.Form",
		"settings.FormSection",
		"settings.FormField",
		"settings.FieldKind",
		"settings.FieldValidation",
	} {
		if _, ok := manifest.Defs[def]; !ok {
			t.Errorf("manifest missing definition %q", def)
		}
	}

	for _, method := range manifest.Methods {
		switch method.Name {
		case "settings.list":
			if method.Result == nil || method.Result.Properties["settings"] == nil || method.Result.Properties["form"] == nil {
				t.Errorf("settings.list result schema missing settings/form properties: %+v", method.Result)
			}
		case "settings.watch":
			if method.Events == nil || method.Events.Properties["settings"] == nil || method.Events.Properties["form"] == nil {
				t.Errorf("settings.watch events schema missing settings/form properties: %+v", method.Events)
			}
		}
	}
}

func TestFormSectionSlugCollisions(t *testing.T) {
	t.Parallel()

	h := start(t, []settings.Declaration{
		{ID: "srv.untitled", Title: "Untitled", Type: settings.TypeSwitch},
		{ID: "srv.explicit_general", Title: "Explicit General", Section: "General", Type: settings.TypeSwitch},
		{ID: "srv.bang_one", Title: "Bang One", Section: "!!!", Type: settings.TypeSwitch},
		{ID: "srv.question", Title: "Question", Section: "???", Type: settings.TypeSwitch},
		{ID: "srv.bang_two", Title: "Bang Two", Section: "  !!!  ", Type: settings.TypeSwitch},
	})

	if _, err := h.settings.Declare("ext", []settings.Declaration{
		{ID: "ext.untitled_one", Title: "Untitled One", Type: settings.TypeSwitch},
		{ID: "ext.emoji_one", Title: "Emoji One", Section: "⚙️", Type: settings.TypeSwitch},
		{ID: "ext.japanese", Title: "Japanese", Section: "日本語", Type: settings.TypeSwitch},
		{ID: "ext.chinese", Title: "Chinese", Section: "中文", Type: settings.TypeSwitch},
		{ID: "ext.emoji_two", Title: "Emoji Two", Section: "⚙️", Type: settings.TypeSwitch},
		{ID: "ext.untitled_two", Title: "Untitled Two", Section: "   ", Type: settings.TypeSwitch},
		{ID: "ext.auth_slash_one", Title: "Auth Slash One", Section: "Auth / OAuth", Type: settings.TypeSwitch},
		{ID: "ext.auth_colon", Title: "Auth Colon", Section: "Auth: OAuth", Type: settings.TypeSwitch},
		{ID: "ext.auth_slash_two", Title: "Auth Slash Two", Section: "Auth / OAuth", Type: settings.TypeSwitch},
		{ID: "ext.auth_two", Title: "Auth Two", Section: "Auth OAuth 2", Type: settings.TypeSwitch},
	}); err != nil {
		t.Fatal(err)
	}

	w := h.watch()
	watched, _ := w.next()

	var listed listSnapshot
	if err := h.owner.Call(t.Context(), "settings.list", params{}, &listed); err != nil {
		t.Fatalf("settings.list: %v", err)
	}

	type wantSection struct {
		id     string
		title  string
		source string
		fields []string
	}

	want := []wantSection{
		{id: "server.general", title: "General", source: settings.Server, fields: []string{"srv.untitled", "srv.explicit_general"}},
		{id: "server.section", title: "!!!", source: settings.Server, fields: []string{"srv.bang_one", "srv.bang_two"}},
		{id: "server.section-2", title: "???", source: settings.Server, fields: []string{"srv.question"}},
		{id: "ext", title: "ext", source: "ext", fields: []string{"ext.untitled_one", "ext.untitled_two"}},
		{id: "ext.section", title: "⚙️", source: "ext", fields: []string{"ext.emoji_one", "ext.emoji_two"}},
		{id: "ext.section-2", title: "日本語", source: "ext", fields: []string{"ext.japanese"}},
		{id: "ext.section-3", title: "中文", source: "ext", fields: []string{"ext.chinese"}},
		{id: "ext.auth-oauth", title: "Auth / OAuth", source: "ext", fields: []string{"ext.auth_slash_one", "ext.auth_slash_two"}},
		{id: "ext.auth-oauth-2", title: "Auth: OAuth", source: "ext", fields: []string{"ext.auth_colon"}},
		{id: "ext.auth-oauth-2-2", title: "Auth OAuth 2", source: "ext", fields: []string{"ext.auth_two"}},
	}

	for _, snap := range []struct {
		name string
		form settings.Form
	}{
		{name: "settings.watch", form: watched.Form},
		{name: "settings.list", form: listed.Form},
	} {
		if len(snap.form.Sections) != len(want) {
			t.Fatalf("%s returned %d sections, want %d: %+v", snap.name, len(snap.form.Sections), len(want), snap.form.Sections)
		}

		for i, w := range want {
			got := snap.form.Sections[i]

			var gotFields []string
			for _, f := range got.Fields {
				gotFields = append(gotFields, f.ID)
			}

			if got.ID != w.id || got.Title != w.title || got.Source != w.source || !slices.Equal(gotFields, w.fields) {
				t.Errorf("%s section[%d] = {id:%q title:%q source:%q fields:%v}, want {id:%q title:%q source:%q fields:%v}",
					snap.name, i, got.ID, got.Title, got.Source, gotFields, w.id, w.title, w.source, w.fields)
			}
		}
	}
}

func BenchmarkSettingsList(b *testing.B) {
	db, err := store.Open(b.Context(), filepath.Join(b.TempDir(), "nyte.db"))
	if err != nil {
		b.Fatal(err)
	}

	b.Cleanup(func() { _ = db.Close() })

	svc := settings.New(db, []settings.Declaration{
		{ID: "agents.pause_on_sleep", Title: "Pause", Section: "Agents", Type: settings.TypeSwitch, Default: api.JSON("true")},
		{ID: "notifications.enabled", Title: "Show notifications", Section: "Notifications", Type: settings.TypeSwitch, Default: api.JSON("true")},
		{ID: "notifications.waiting", Title: "Needs you", Section: "Notifications", Type: settings.TypeSwitch, Default: api.JSON("true")},
		{ID: "notifications.failed", Title: "Failed", Section: "Notifications", Type: settings.TypeSwitch, Default: api.JSON("true")},
		{ID: "notifications.done", Title: "Done", Section: "Notifications", Type: settings.TypeSwitch, Default: api.JSON("false")},
		{ID: "notifications.subagents", Title: "Include subagent chats", Section: "Notifications", Type: settings.TypeSwitch, Default: api.JSON("false")},
	})

	if _, err := svc.Declare("deploy", []settings.Declaration{
		{ID: "deploy.region", Title: "Region", Section: "Cloud", Type: settings.TypeChoice, Choices: []settings.Choice{{Value: "eu", Title: "Europe"}, {Value: "us", Title: "America"}}},
		{ID: "deploy.retries", Title: "Retries", Section: "Cloud", Type: settings.TypeInteger, Min: new(float64(0)), Max: new(float64(10)), Default: api.JSON("3")},
		{ID: "deploy.token", Title: "Token", Section: "Cloud", Type: settings.TypeSecret, MinLength: 8},
	}); err != nil {
		b.Fatal(err)
	}

	reg := api.NewRegistry(svc.Methods()...)
	ctx := b.Context()

	b.ReportAllocs()
	b.ResetTimer()

	for b.Loop() {
		if _, err := reg.Call(ctx, api.Owner{}, "settings.list", nil, nil); err != nil {
			b.Fatal(err)
		}
	}
}

func BenchmarkSettingsSetPattern(b *testing.B) {
	db, err := store.Open(b.Context(), filepath.Join(b.TempDir(), "nyte.db"))
	if err != nil {
		b.Fatal(err)
	}

	b.Cleanup(func() { _ = db.Close() })

	decls := make([]settings.Declaration, 0, 20)
	for i := range 19 {
		decls = append(decls, settings.Declaration{
			ID:      fmt.Sprintf("app.flag_%d", i),
			Title:   fmt.Sprintf("Flag %d", i),
			Section: "General",
			Type:    settings.TypeSwitch,
		})
	}

	decls = append(decls, settings.Declaration{
		ID:        "app.hostname",
		Title:     "Hostname",
		Section:   "Network",
		Type:      settings.TypeText,
		MinLength: 3,
		MaxLength: 64,
		Pattern:   `^[a-z0-9][a-z0-9._-]{1,62}[a-z0-9]$`,
		Default:   api.JSON(`"workstation.local"`),
	})

	svc := settings.New(db, decls)
	reg := api.NewRegistry(svc.Methods()...)
	ctx := b.Context()
	raw := jsontext.Value(`{"id":"app.hostname","value":"workstation.local"}`)

	if _, err := reg.Call(ctx, api.Owner{}, "settings.set", raw, nil); err != nil {
		b.Fatal(err)
	}

	b.ReportAllocs()
	b.ResetTimer()

	for b.Loop() {
		if _, err := reg.Call(ctx, api.Owner{}, "settings.set", raw, nil); err != nil {
			b.Fatal(err)
		}
	}
}

func BenchmarkSettingsListCold(b *testing.B) {
	db, err := store.Open(b.Context(), filepath.Join(b.TempDir(), "nyte.db"))
	if err != nil {
		b.Fatal(err)
	}

	b.Cleanup(func() { _ = db.Close() })

	svc := settings.New(db, []settings.Declaration{
		{ID: "agents.pause_on_sleep", Title: "Pause", Section: "Agents", Type: settings.TypeSwitch, Default: api.JSON("true")},
		{ID: "notifications.enabled", Title: "Show notifications", Section: "Notifications", Type: settings.TypeSwitch, Default: api.JSON("true")},
		{ID: "notifications.waiting", Title: "Needs you", Section: "Notifications", Type: settings.TypeSwitch, Default: api.JSON("true")},
		{ID: "notifications.failed", Title: "Failed", Section: "Notifications", Type: settings.TypeSwitch, Default: api.JSON("true")},
		{ID: "notifications.done", Title: "Done", Section: "Notifications", Type: settings.TypeSwitch, Default: api.JSON("false")},
		{ID: "notifications.subagents", Title: "Include subagent chats", Section: "Notifications", Type: settings.TypeSwitch, Default: api.JSON("false")},
	})

	extDecls := []settings.Declaration{
		{ID: "deploy.region", Title: "Region", Section: "Cloud", Type: settings.TypeChoice, Choices: []settings.Choice{{Value: "eu", Title: "Europe"}, {Value: "us", Title: "America"}}},
		{ID: "deploy.retries", Title: "Retries", Section: "Cloud", Type: settings.TypeInteger, Min: new(float64(0)), Max: new(float64(10)), Default: api.JSON("3")},
		{ID: "deploy.token", Title: "Token", Section: "Cloud", Type: settings.TypeSecret, MinLength: 8},
	}

	reg := api.NewRegistry(svc.Methods()...)
	ctx := b.Context()

	b.ReportAllocs()
	b.ResetTimer()

	for b.Loop() {
		if _, err := svc.Declare("deploy", extDecls); err != nil {
			b.Fatal(err)
		}

		if _, err := reg.Call(ctx, api.Owner{}, "settings.list", nil, nil); err != nil {
			b.Fatal(err)
		}
	}
}
