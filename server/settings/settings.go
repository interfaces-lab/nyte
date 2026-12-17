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
	// TypeSecret takes a string that only the extension that declared it is
	// given.
	TypeSecret Type = "secret"
)

// JSONSchema returns the JSON Schema the API checks a Type against.
func (Type) JSONSchema() *jsonschema.Schema {
	return &jsonschema.Schema{Type: "string", Enum: []any{TypeSwitch, TypeText, TypeNumber, TypeInteger, TypeChoice, TypeSecret}}
}

// Choice is a value a choice setting can take, with the title a client shows.
type Choice struct {
	Value string `json:"value"`
	Title string `json:"title"`
}

// Declaration describes a setting: its ID, how a client shows it, its type
// and its default. Min and Max bound a number or an integer.
type Declaration struct {
	ID          string   `json:"id" jsonschema:"lowercase words joined by dots; an extension's start with its name and a dot"`
	Title       string   `json:"title"`
	Description string   `json:"description,omitzero"`
	Section     string   `json:"section,omitzero" jsonschema:"the heading a client groups it under"`
	Type        Type     `json:"type"`
	Default     api.JSON `json:"default,omitzero" jsonschema:"the value until the owner sets one: a boolean for switch, a string for text and choice, a number for number and integer; secret has none"`
	Choices     []Choice `json:"choices,omitzero" jsonschema:"the values a choice can take, the first being the default when none is given"`
	Min         *float64 `json:"min,omitzero"`
	Max         *float64 `json:"max,omitzero"`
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
	Value  api.JSON `json:"value,omitzero" jsonschema:"the value now; absent for a secret, whose value only its extension is given"`
	Set    bool     `json:"set,omitzero" jsonschema:"the owner chose the value; without it the value is the default"`
}

type declared struct {
	generation uint64
	items      []Declaration
	sections   []Section
}

// Settings is the service that keeps the settings.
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
	Sections []Section `json:"sections" jsonschema:"the icons the server and the extensions connected gave sections, one per title: the server's first, then each extension's by name"`
}

type setParams struct {
	api.Object

	ID    string   `json:"id"`
	Value api.JSON `json:"value"`
}

// Methods returns the API methods the service serves.
func (s *Settings) Methods() []api.Method {
	return []api.Method{
		api.Stream("settings.watch", "Follow the settings declared now, the server's and those of the extensions connected, each with its type, its default, the value it has and its source. A secret setting's value is never sent, only whether it is set. The first event carries every setting, and the call sends them all again whenever a value changes or an extension that declares some connects or goes; replace what you hold. Cancel the request to stop.", s.watch, api.Repeatable),
		api.Define("settings.set", "Set a setting declared now to a value of its type: a boolean for switch, a string for text, choice and secret, a number for number, a whole number for integer, within its min and max. A choice must be one of its choices. Setting one to its default, or to null, puts it back: a secret set to null has no value again. The value is kept until it is set again, also while its extension is away, and an extension is sent its new values as they change.", s.set),
	}
}

// Declare replaces the settings and sections source declares, which Check has
// passed. A setting another source declares is refused, and a section another
// source declares keeps the icon the first gave it. withdraw takes these away
// again, unless source has declared others since.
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
// included, and a channel that is closed when any setting changes.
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
	if err := fits(d, value); !unset && err != nil {
		return api.None{}, &api.Error{Code: api.CodeBadRequest, Message: fmt.Sprintf("settings.set: %s %v", p.ID, err)}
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

// Check says why source may not declare settings: an extension's must start
// with its name and a dot, and a choice needs a choice to default to.
func Check(source string, settings []Declaration) error {
	for _, d := range settings {
		switch {
		case source != Server && !strings.HasPrefix(d.ID, source+"."):
			return fmt.Errorf("the setting %q doesn't start with %s., the name of the extension declaring it", d.ID, source)
		case d.Type == TypeChoice && len(d.Choices) == 0:
			return fmt.Errorf("the setting %q is a choice with no choices", d.ID)
		}
	}
	return nil
}

func withDefaults(given []Declaration) []Declaration {
	filled := slices.Clone(given)
	for i, d := range filled {
		if len(d.Default) > 0 {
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
		}
	}
	return filled
}

func fits(d Declaration, value jsontext.Value) error {
	switch d.Type {
	case TypeSwitch:
		if kind := value.Kind(); kind != 't' && kind != 'f' {
			return fmt.Errorf("takes true or false, not %s", value)
		}
	case TypeNumber, TypeInteger:
		number, err := strconv.ParseFloat(string(value), 64)
		switch {
		case value.Kind() != '0' || err != nil:
			return fmt.Errorf("takes a number, not %s", value)
		case d.Type == TypeInteger && number != math.Trunc(number):
			return fmt.Errorf("takes a whole number, not %s", value)
		case d.Min != nil && number < *d.Min:
			return fmt.Errorf("must be at least %g", *d.Min)
		case d.Max != nil && number > *d.Max:
			return fmt.Errorf("must be at most %g", *d.Max)
		}
	case TypeChoice, TypeText, TypeSecret:
		var text string
		if value.Kind() != '"' || json.Unmarshal(value, &text) != nil {
			return fmt.Errorf("takes a string, not %s", value)
		}
		if d.Type == TypeChoice && !slices.ContainsFunc(d.Choices, func(c Choice) bool { return c.Value == text }) {
			return fmt.Errorf("takes one of its choices, not %q", text)
		}
	default:
		return errors.New("has a type the server doesn't know")
	}
	return nil
}
