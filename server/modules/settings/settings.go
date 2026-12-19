// Package settings keeps the owner's settings: the server's own, and those
// the connected extensions declare. A client shows each with its type,
// default and value, and the owner changes it with settings.set. An extension
// is sent the values of its settings as they change.
package settings

import (
	"bytes"
	"context"
	"encoding/json/jsontext"
	"encoding/json/v2"
	"errors"
	"fmt"
	"maps"
	"math"
	"slices"
	"strconv"
	"strings"
	"sync"

	"github.com/google/jsonschema-go/jsonschema"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/store"
)

const (
	// Server is the source of the server's own settings.
	Server = "server"

	kept = "settings"
)

// Type is the kind of value a setting takes, which also says how a client
// shows it.
type Type string

const (
	// TypeSwitch takes a boolean.
	TypeSwitch Type = "switch"
	// TypeText takes a string.
	TypeText Type = "text"
	// TypeNumber takes a number.
	TypeNumber Type = "number"
	// TypeInteger takes a whole number.
	TypeInteger Type = "integer"
	// TypeChoice takes one of the setting's choices.
	TypeChoice Type = "choice"
	// TypeMultiple takes any of the setting's choices: a list of their
	// values, each once, in the order of the choices.
	TypeMultiple Type = "multiple"
	// TypeSecret takes a string that only the extension that declared it is
	// given.
	TypeSecret Type = "secret"
)

// JSONSchema returns the JSON Schema the API checks a Type against.
func (Type) JSONSchema() *jsonschema.Schema {
	return &jsonschema.Schema{Type: "string", Enum: []any{TypeSwitch, TypeText, TypeNumber, TypeInteger, TypeChoice, TypeMultiple, TypeSecret}}
}

// Page is the page of a client's settings a setting goes on.
type Page string

// The pages of a client's settings. PageServer holds the settings of the
// server the client is connected to.
const (
	PageGeneral       Page = "general"
	PageAppearance    Page = "appearance"
	PageModels        Page = "models"
	PageNotifications Page = "notifications"
	PageServer        Page = "server"
)

// JSONSchema returns the JSON Schema the API checks a Page against.
func (Page) JSONSchema() *jsonschema.Schema {
	return &jsonschema.Schema{Type: "string", Enum: []any{PageGeneral, PageAppearance, PageModels, PageNotifications, PageServer}}
}

// Choice is a value a choice or multiple setting can take, with the title a
// client shows.
type Choice struct {
	Value string `json:"value" jsonschema:"what the setting holds when this choice is picked"`
	Title string `json:"title" jsonschema:"what a client shows for this choice"`
}

// Declaration describes a setting: its ID, how a client shows it, its type
// and its default. Min and Max bound a number or an integer.
type Declaration struct {
	ID          string   `json:"id" jsonschema:"lowercase words joined by dots. An extension's start with its name and a dot"`
	Title       string   `json:"title" jsonschema:"the setting's name, as a client shows it"`
	Description string   `json:"description,omitzero" jsonschema:"what the setting does, shown with its title"`
	Page        Page     `json:"page,omitzero" jsonschema:"the page of the settings it goes on. Without one, as an extension's may be, it goes on the page for extensions, under its section"`
	Section     string   `json:"section,omitzero" jsonschema:"the heading a client groups it under on its page"`
	Type        Type     `json:"type"`
	Default     api.JSON `json:"default,omitzero" jsonschema:"the value until the owner sets one: a boolean for switch, a string for text and choice, a number for number and integer, and a list of choice values for multiple. A secret has none"`
	Choices     []Choice `json:"choices,omitzero" jsonschema:"the values a choice or multiple can take. Without a default, a choice defaults to the first and a multiple to none"`
	Min         *float64 `json:"min,omitzero" jsonschema:"the least value a number or integer takes"`
	Max         *float64 `json:"max,omitzero" jsonschema:"the greatest value a number or integer takes"`
}

// Section is how clients show the settings that name Title as their
// section: the icon beside the page or heading.
type Section struct {
	Title string `json:"title" jsonschema:"the section its settings name"`
	Icon  Icon   `json:"icon"`
}

// Icon names an icon every Nyte client draws.
type Icon string

var icons = []any{
	"agent", "apps", "archive", "at", "atom", "bell", "bolt", "book", "box-3d", "brackets",
	"browser", "bubble", "bug", "camera", "canvas-grid", "chart", "circles", "clock", "cloud",
	"code-brackets", "command", "computer", "console", "cube", "cursor-click", "devices", "diff",
	"eye", "file", "filters", "folder", "git", "git-branch", "globe", "hourglass", "imac", "key",
	"keyboard", "laptop", "layers", "lightbulb", "list", "lock", "mcp", "moon", "paperclip",
	"pencil", "phone", "plan", "ruler", "script", "search", "server", "settings", "shield",
	"skills", "sparkle", "square-checklist", "star", "test-tube", "trending", "user", "user-key",
	"website", "window-app", "writing",
}

// JSONSchema returns the JSON Schema the API checks an Icon against: one of
// the icons clients draw.
func (Icon) JSONSchema() *jsonschema.Schema {
	return &jsonschema.Schema{Type: "string", Enum: icons}
}

// Setting is a declared setting with its value, as settings.watch sends it.
type Setting struct {
	Declaration

	Source string   `json:"source" jsonschema:"server, or the name of the extension that declared it"`
	Value  api.JSON `json:"value,omitzero" jsonschema:"the value now. It is absent for a secret, whose value only its extension is given"`
	Set    bool     `json:"set,omitzero" jsonschema:"the owner chose the value. Without it, the value is the default"`
}

// declared is what one source declares. generation tells one call to
// Declare from the next, so a withdraw from an earlier call takes nothing.
type declared struct {
	generation uint64
	items      []Declaration
	sections   []Section
}

// Settings is the service that keeps the settings. It is safe for
// concurrent use.
type Settings struct {
	store *store.Store

	mu       sync.Mutex
	nextGen  uint64
	declared map[string]declared
	sources  map[string]string // setting ID to the source declaring it
	values   map[string]jsontext.Value
	loaded   bool
	changed  chan struct{}
}

// New returns the service. It keeps the values in s, and declares builtIn and
// sections as the server's.
func New(s *store.Store, builtIn []Declaration, sections []Section) *Settings {
	sources := map[string]string{}
	for _, d := range builtIn {
		sources[d.ID] = Server
	}
	return &Settings{
		store:    s,
		declared: map[string]declared{Server: {items: withDefaults(builtIn), sections: sections}},
		sources:  sources,
		changed:  make(chan struct{}),
	}
}

type listResult struct {
	api.Object

	Settings []Setting `json:"settings"`
	Sections []Section `json:"sections" jsonschema:"the icons the server and the extensions connected gave sections, one per title. The server's come first, then each extension's by name"`
}

type setParams struct {
	api.Object

	ID    string   `json:"id"`
	Value api.JSON `json:"value"`
}

// Methods returns the API methods the service serves.
func (s *Settings) Methods() []api.Method {
	return []api.Method{
		api.Stream("settings.watch", "Follow the settings declared now, the server's and those of the extensions connected, each with its type, its default, the value it has and its source. A secret setting's value is never sent, only whether it is set. The first event carries every setting, and the call sends them all again whenever a value changes or an extension that declares some connects or goes: replace what you hold. Cancel the request to stop.", s.watch, api.Repeatable),
		api.Define("settings.set", "Set a setting declared now to a value of its type: a boolean for switch, a string for text, choice and secret, a number for number, a whole number for integer, within its min and max, and a list of strings for multiple. A choice must be one of its choices, and each value of a multiple one of its choices. A multiple keeps each once, in the order of its choices, and an empty list is a value too. Setting one to its default, or to null, puts it back: a secret set to null has no value again. The value is kept until it is set again, also while its extension is away, and an extension is sent its new values as they change.", s.set),
	}
}

// Declare replaces the settings and sections source declares, which [Check]
// has passed. It fails, and changes nothing, when another source declares one
// of the settings. A section another source declares keeps the icon the
// first gave it. withdraw takes these away again, unless source has declared
// others since. Values the owner set are kept either way.
func (s *Settings) Declare(source string, given []Declaration, sections []Section) (withdraw func(), err error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	for _, d := range given {
		if owner, ok := s.sources[d.ID]; ok && owner != source {
			return nil, fmt.Errorf("the setting %q is already declared by %s", d.ID, owner)
		}
	}
	for _, old := range s.declared[source].items {
		delete(s.sources, old.ID)
	}
	for _, d := range given {
		s.sources[d.ID] = source
	}

	s.nextGen++
	gen := s.nextGen
	s.declared[source] = declared{generation: gen, items: withDefaults(given), sections: sections}
	s.wake()

	return func() {
		s.mu.Lock()
		defer s.mu.Unlock()

		if current, ok := s.declared[source]; ok && current.generation == gen {
			for _, d := range current.items {
				delete(s.sources, d.ID)
			}
			delete(s.declared, source)
			s.wake()
		}
	}, nil
}

// Values returns the values of the settings source declares, defaults
// included, by setting ID. A secret the owner hasn't set is left out. The
// channel closes when any value or any source's declarations change: call
// Values again then.
func (s *Settings) Values(ctx context.Context, source string) (map[string]api.JSON, <-chan struct{}, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	if err := s.load(ctx); err != nil {
		return nil, nil, err
	}

	values := map[string]api.JSON{}
	for _, d := range s.declared[source].items {
		if value, set := s.values[d.ID]; set {
			values[d.ID] = api.JSON(value)
		} else if len(d.Default) > 0 {
			values[d.ID] = d.Default
		}
	}
	return values, s.changed, nil
}

// load reads the values from the store the first time it is called. The
// caller holds s.mu.
func (s *Settings) load(ctx context.Context) error {
	if s.loaded {
		return nil
	}
	err := s.store.Read(ctx, func(from *store.Snapshot) error {
		var err error
		s.values, err = store.Setting[map[string]jsontext.Value](ctx, from, kept)
		return err
	})
	if err != nil {
		return err
	}
	if s.values == nil {
		s.values = map[string]jsontext.Value{}
	}
	s.loaded = true
	return nil
}

// wake tells everyone waiting on s.changed that something changed. The
// caller holds s.mu.
func (s *Settings) wake() {
	close(s.changed)
	s.changed = make(chan struct{})
}

func (s *Settings) watch(ctx context.Context, _ api.Owner, _ api.None, emit func(listResult) error) (api.None, error) {
	for {
		s.mu.Lock()
		err := s.load(ctx)
		// The server's settings come first, then each extension's by name.
		extensions := slices.DeleteFunc(slices.Sorted(maps.Keys(s.declared)), func(source string) bool { return source == Server })
		var listed []Setting
		sections := []Section{}
		for _, source := range append([]string{Server}, extensions...) {
			for _, section := range s.declared[source].sections {
				if !slices.ContainsFunc(sections, func(given Section) bool { return given.Title == section.Title }) {
					sections = append(sections, section)
				}
			}
			for _, d := range s.declared[source].items {
				setting := Setting{Declaration: d, Source: source, Value: d.Default}
				if value, set := s.values[d.ID]; set {
					setting.Set = true
					setting.Value = api.JSON(value)
					if d.Type == TypeSecret {
						setting.Value = nil
					}
				}
				listed = append(listed, setting)
			}
		}
		changed := s.changed
		s.mu.Unlock()
		if err != nil {
			return api.None{}, err
		}

		if err := emit(listResult{Settings: listed, Sections: sections}); err != nil {
			return api.None{}, err
		}
		select {
		case <-ctx.Done():
			return api.None{}, ctx.Err()
		case <-changed:
		}
	}
}

func (s *Settings) set(ctx context.Context, _ api.Owner, p setParams) (api.None, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	source, ok := s.sources[p.ID]
	if !ok {
		return api.None{}, &api.Error{Code: api.CodeNotFound, Message: fmt.Sprintf("settings.set: no setting %q is declared now; those declared are %s", p.ID, strings.Join(slices.Sorted(maps.Keys(s.sources)), ", "))}
	}
	items := s.declared[source].items
	d := items[slices.IndexFunc(items, func(d Declaration) bool { return d.ID == p.ID })]

	value := jsontext.Value(p.Value)
	_ = value.Compact() // The API took p.Value only as JSON, which compacts.
	unset := value.Kind() == 'n'
	if !unset {
		var err error
		if value, err = fit(d, value); err != nil {
			return api.None{}, &api.Error{Code: api.CodeBadRequest, Message: fmt.Sprintf("settings.set: %s %v", p.ID, err)}
		}
	}

	if err := s.load(ctx); err != nil {
		return api.None{}, err
	}
	existing, had := s.values[p.ID]
	reset := unset || bytes.Equal(value, d.Default)
	if (reset && !had) || (had && bytes.Equal(existing, value)) {
		return api.None{}, nil
	}
	values := maps.Clone(s.values)
	if reset {
		delete(values, p.ID)
	} else {
		values[p.ID] = value
	}
	if err := s.store.Write(ctx, func(tx *store.Tx) error { return store.PutSetting(ctx, tx, kept, values) }); err != nil {
		return api.None{}, err
	}
	s.values = values
	s.wake()
	return api.None{}, nil
}

// Check returns why source may not declare settings, or nil when it may. An
// extension's settings must start with its name and a dot, a choice needs a
// choice to default to, and a multiple needs choices to pick from.
func Check(source string, settings []Declaration) error {
	for _, d := range settings {
		switch {
		case source != Server && !strings.HasPrefix(d.ID, source+"."):
			return fmt.Errorf("the setting %q doesn't start with %s., the name of the extension declaring it", d.ID, source)
		case d.Type == TypeChoice && len(d.Choices) == 0:
			return fmt.Errorf("the setting %q is a choice with no choices", d.ID)
		case d.Type == TypeMultiple && len(d.Choices) == 0:
			return fmt.Errorf("the setting %q is a multiple with no choices", d.ID)
		}
	}
	return nil
}

// withDefaults gives each setting declared without a default the zero of
// its type, and puts a multiple's default in the form settings.set keeps.
func withDefaults(given []Declaration) []Declaration {
	filled := slices.Clone(given)
	for i, d := range filled {
		if len(d.Default) > 0 {
			if d.Type == TypeMultiple {
				if kept, err := fit(d, jsontext.Value(d.Default)); err == nil {
					filled[i].Default = api.JSON(kept)
				}
			}
			continue
		}
		switch d.Type {
		case TypeSwitch:
			filled[i].Default = api.JSON("false")
		case TypeNumber, TypeInteger:
			filled[i].Default = api.JSON("0")
		case TypeText:
			filled[i].Default = api.JSON(`""`)
		case TypeChoice:
			filled[i].Default, _ = json.Marshal(d.Choices[0].Value)
		case TypeMultiple:
			filled[i].Default = api.JSON("[]")
		}
	}
	return filled
}

// fit checks that value fits d and returns the value to keep: a multiple's
// values once each, in the order of its choices, and any other value as it
// is. The error says why value doesn't fit, after the setting's ID.
func fit(d Declaration, value jsontext.Value) (jsontext.Value, error) {
	switch d.Type {
	case TypeSwitch:
		if kind := value.Kind(); kind != 't' && kind != 'f' {
			return nil, fmt.Errorf("takes true or false, not %s", value)
		}
	case TypeNumber, TypeInteger:
		number, err := strconv.ParseFloat(string(value), 64)
		switch {
		case value.Kind() != '0' || err != nil:
			return nil, fmt.Errorf("takes a number, not %s", value)
		case d.Type == TypeInteger && number != math.Trunc(number):
			return nil, fmt.Errorf("takes a whole number, not %s", value)
		case d.Min != nil && number < *d.Min:
			return nil, fmt.Errorf("must be at least %g", *d.Min)
		case d.Max != nil && number > *d.Max:
			return nil, fmt.Errorf("must be at most %g", *d.Max)
		}
	case TypeChoice, TypeText, TypeSecret:
		var text string
		if value.Kind() != '"' || json.Unmarshal(value, &text) != nil {
			return nil, fmt.Errorf("takes a string, not %s", value)
		}
		if d.Type == TypeChoice && !slices.ContainsFunc(d.Choices, func(c Choice) bool { return c.Value == text }) {
			return nil, fmt.Errorf("takes one of its choices, not %q", text)
		}
	case TypeMultiple:
		var picked []string
		if value.Kind() != '[' || json.Unmarshal(value, &picked) != nil {
			return nil, fmt.Errorf("takes a list of its choices, not %s", value)
		}
		for _, text := range picked {
			if !slices.ContainsFunc(d.Choices, func(c Choice) bool { return c.Value == text }) {
				return nil, fmt.Errorf("takes only its choices, not %q", text)
			}
		}
		kept := []string{}
		for _, c := range d.Choices {
			if slices.Contains(picked, c.Value) {
				kept = append(kept, c.Value)
			}
		}
		return json.Marshal(kept)
	default:
		return nil, errors.New("has a type the server doesn't know")
	}
	return value, nil
}
