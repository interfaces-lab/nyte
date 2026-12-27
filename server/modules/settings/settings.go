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
	Server = "server"

	kept = "settings"
)

type Type string

const (
	TypeSwitch   Type = "switch"
	TypeText     Type = "text"
	TypeNumber   Type = "number"
	TypeInteger  Type = "integer"
	TypeChoice   Type = "choice"
	TypeMultiple Type = "multiple"
	TypeSecret   Type = "secret"
)

func (Type) JSONSchema() *jsonschema.Schema {
	return &jsonschema.Schema{Type: "string", Enum: []any{TypeSwitch, TypeText, TypeNumber, TypeInteger, TypeChoice, TypeMultiple, TypeSecret}}
}

type Page string

const (
	PageGeneral       Page = "general"
	PageAppearance    Page = "appearance"
	PageChats         Page = "chats"
	PageModels        Page = "models"
	PageNotifications Page = "notifications"
	PageServer        Page = "server"
)

func (Page) JSONSchema() *jsonschema.Schema {
	return &jsonschema.Schema{Type: "string", Enum: []any{PageGeneral, PageAppearance, PageChats, PageModels, PageNotifications, PageServer}}
}

type Choice struct {
	Value string `json:"value" jsonschema:"what the setting holds when this choice is picked"`
	Title string `json:"title" jsonschema:"what a client shows for this choice"`
}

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

type Section struct {
	Title string `json:"title" jsonschema:"the section its settings name"`
	Icon  Icon   `json:"icon"`
}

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

func (Icon) JSONSchema() *jsonschema.Schema {
	return &jsonschema.Schema{Type: "string", Enum: icons}
}

type Setting struct {
	Declaration

	Source string   `json:"source" jsonschema:"server, or the name of the extension that declared it"`
	Value  api.JSON `json:"value,omitzero" jsonschema:"the value now. It is absent for a secret, whose value only its extension is given"`
	Set    bool     `json:"set,omitzero" jsonschema:"the owner chose the value. Without it, the value is the default"`
}

type declared struct {
	generation uint64
	items      []Declaration
	sections   []Section
}

type Settings struct {
	store *store.Store

	mu       sync.Mutex
	nextGen  uint64
	declared map[string]declared
	sources  map[string]string
	values   map[string]jsontext.Value
	loaded   bool
	changed  chan struct{}
}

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

func (s *Settings) Methods() []api.Method {
	return []api.Method{
		api.Stream("settings.watch", "Follow the settings declared now, the server's and those of the extensions connected, each with its type, its default, the value it has and its source. A secret setting's value is never sent, only whether it is set. The first event carries every setting, and the call sends them all again whenever a value changes or an extension that declares some connects or goes: replace what you hold. Cancel the request to stop.", s.watch, api.Repeatable),
		api.Define("settings.set", "Set a setting declared now to a value of its type: a boolean for switch, a string for text, choice and secret, a number for number, a whole number for integer, within its min and max, and a list of strings for multiple. A choice must be one of its choices, and each value of a multiple one of its choices. A multiple keeps each once, in the order of its choices, and an empty list is a value too. Setting one to its default, or to null, puts it back: a secret set to null has no value again. The value is kept until it is set again, also while its extension is away, and an extension is sent its new values as they change.", s.set),
	}
}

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
	_ = value.Compact()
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
