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
	"regexp"
	"slices"
	"strconv"
	"strings"
	"sync"
	"unicode/utf8"

	"github.com/google/jsonschema-go/jsonschema"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/store"
)

const (
	Server = "server"

	kept = "settings"

	idLimit   = 128
	textLimit = 64 << 10
)

type Type string

const (
	TypeSwitch  Type = "switch"
	TypeText    Type = "text"
	TypeNumber  Type = "number"
	TypeInteger Type = "integer"
	TypeChoice  Type = "choice"
	TypeSecret  Type = "secret"
)

func (Type) JSONSchema() *jsonschema.Schema {
	return &jsonschema.Schema{Type: "string", Enum: []any{TypeSwitch, TypeText, TypeNumber, TypeInteger, TypeChoice, TypeSecret}}
}

type Choice struct {
	Value string `json:"value"`
	Title string `json:"title"`
}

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
	Step        *float64 `json:"step,omitzero"`
	MinLength   int      `json:"min_length,omitzero"`
	MaxLength   int      `json:"max_length,omitzero"`
	Pattern     string   `json:"pattern,omitzero"`
	Placeholder string   `json:"placeholder,omitzero"`
}

type Setting struct {
	Declaration

	Source string   `json:"source" jsonschema:"server, or the name of the extension that declared it"`
	Value  api.JSON `json:"value,omitzero" jsonschema:"the value now; absent for a secret, whose value only its extension is given"`
	Set    bool     `json:"set,omitzero" jsonschema:"the owner chose the value; without it the value is the default"`
}

type compiledDeclaration struct {
	decl    Declaration
	pattern *regexp.Regexp
}

type declarationSet struct {
	generation uint64
	items      []compiledDeclaration
}

type activeDeclaration struct {
	source string
	item   compiledDeclaration
}

type Settings struct {
	store *store.Store

	mu       sync.Mutex
	nextGen  uint64
	declared map[string]declarationSet
	byID     map[string]activeDeclaration
	values   map[string]jsontext.Value
	loaded   bool
	changed  chan struct{}
}

func New(s *store.Store, builtIn []Declaration) *Settings {
	declared, err := declarations(Server, builtIn)
	if err != nil {
		panic(fmt.Sprintf("settings: %v", err))
	}

	byID := make(map[string]activeDeclaration, len(declared))
	for _, item := range declared {
		byID[item.decl.ID] = activeDeclaration{source: Server, item: item}
	}

	return &Settings{
		store:    s,
		declared: map[string]declarationSet{Server: {items: declared}},
		byID:     byID,
		changed:  make(chan struct{}),
	}
}

type listResult struct {
	api.Object

	Settings []Setting `json:"settings"`
	Form     Form      `json:"form"`
}

type setParams struct {
	api.Object

	ID    string   `json:"id"`
	Value api.JSON `json:"value"`
}

type idParams struct {
	api.Object

	ID string `json:"id"`
}

func (s *Settings) Methods() []api.Method {
	return []api.Method{
		api.Define("settings.list", "Read every setting declared now, the server's and those of the extensions connected, each with its type, its default, the value it has and its source, along with a form grouping them into sections with field kinds, options, current values and validation for generic rendering. A secret setting's value is never sent, only whether it is set. settings.watch follows them.", s.list, api.Repeatable),
		api.Stream("settings.watch", "Follow the settings and their generated form: the first event carries every setting and the form describing its sections, fields, kinds, options, values and validation, as settings.list reads them, and the call sends them all again whenever a value changes or an extension that declares some connects or goes; replace what you hold. Cancel the request to stop.", s.watch, api.Repeatable),
		api.Define("settings.set", "Set a setting declared now to a value of its type that fits its validation: a boolean for switch, a string for text, choice and secret, a number for number, a whole number for integer. A choice must be one of its choices. The value is kept until it is set again or reset, also while its extension is away, and an extension is sent its new values as they change. Setting it to the value it has changes nothing.", s.set),
		api.Define("settings.reset", "Put a setting back to its default, forgetting the value the owner set. Resetting one that has no value set changes nothing.", s.reset),
	}
}

func (s *Settings) Declare(source string, given []Declaration) (withdraw func(), err error) {
	items, err := declarations(source, given)
	if err != nil {
		return nil, err
	}

	s.mu.Lock()
	defer s.mu.Unlock()

	for _, item := range items {
		if existing, ok := s.byID[item.decl.ID]; ok && existing.source != source {
			return nil, fmt.Errorf("the setting %q is already declared by %s", item.decl.ID, existing.source)
		}
	}

	for _, old := range s.declared[source].items {
		delete(s.byID, old.decl.ID)
	}

	for _, item := range items {
		s.byID[item.decl.ID] = activeDeclaration{source: source, item: item}
	}

	s.nextGen++
	gen := s.nextGen
	s.declared[source] = declarationSet{generation: gen, items: items}
	s.wake()

	return func() {
		s.mu.Lock()
		defer s.mu.Unlock()

		if current, ok := s.declared[source]; ok && current.generation == gen {
			for _, item := range current.items {
				delete(s.byID, item.decl.ID)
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

	items := s.declared[source].items
	values := make(map[string]api.JSON, len(items))

	for _, item := range items {
		d := item.decl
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
		values, err := store.Setting[map[string]jsontext.Value](ctx, from, kept)
		s.values = values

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

func (s *Settings) snapshot(ctx context.Context) (listResult, <-chan struct{}, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	if err := s.load(ctx); err != nil {
		return listResult{}, nil, err
	}

	sources := make([]string, 1, len(s.declared))
	sources[0] = Server
	total := 0

	for source, set := range s.declared {
		total += len(set.items)
		if source != Server {
			sources = append(sources, source)
		}
	}

	slices.Sort(sources[1:])

	listed := make([]Setting, 0, total)

	for _, source := range sources {
		for _, item := range s.declared[source].items {
			d := item.decl
			shown := Setting{Declaration: d, Source: source, Value: d.Default}

			if value, set := s.values[d.ID]; set {
				shown.Set = true
				if d.Type != TypeSecret {
					shown.Value = api.JSON(value)
				}
			}

			listed = append(listed, shown)
		}
	}

	return listResult{Settings: listed, Form: buildForm(listed)}, s.changed, nil
}

func (s *Settings) list(ctx context.Context, _ api.Caller, _ api.None) (listResult, error) {
	result, _, err := s.snapshot(ctx)

	return result, err
}

func (s *Settings) watch(ctx context.Context, _ api.Owner, _ api.None, emit func(listResult) error) (api.None, error) {
	for {
		result, changed, err := s.snapshot(ctx)
		if err != nil {
			return api.None{}, err
		}

		if err := emit(result); err != nil {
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
	active, ok := s.byID[p.ID]
	s.mu.Unlock()

	if !ok {
		return api.None{}, &api.Error{Code: api.CodeNotFound, Message: fmt.Sprintf("settings.set: no setting %q is declared now; settings.list names them", p.ID)}
	}

	compact := jsontext.Value(p.Value)
	if err := compact.Compact(); err != nil {
		return api.None{}, &api.Error{Code: api.CodeBadRequest, Message: "settings.set: value isn't JSON"}
	}

	if err := fits(active.item, compact); err != nil {
		return api.None{}, &api.Error{Code: api.CodeBadRequest, Message: fmt.Sprintf("settings.set: %s %v", p.ID, err)}
	}

	return api.None{}, s.keep(ctx, p.ID, compact)
}

func (s *Settings) reset(ctx context.Context, _ api.Owner, p idParams) (api.None, error) {
	return api.None{}, s.keep(ctx, p.ID, nil)
}

func (s *Settings) keep(ctx context.Context, id string, value jsontext.Value) error {
	s.mu.Lock()
	defer s.mu.Unlock()

	if err := s.load(ctx); err != nil {
		return err
	}

	existing, had := s.values[id]
	if value == nil {
		if !had {
			return nil
		}
	} else if had && bytes.Equal(existing, value) {
		return nil
	}

	values := maps.Clone(s.values)
	if value == nil {
		delete(values, id)
	} else {
		values[id] = value
	}

	if err := s.store.Write(ctx, func(tx *store.Tx) error { return store.PutSetting(ctx, tx, kept, values) }); err != nil {
		return err
	}

	s.values = values
	s.wake()

	return nil
}

func Check(source string, settings []Declaration) error {
	_, err := declarations(source, settings)

	return err
}

func declarations(source string, settings []Declaration) ([]compiledDeclaration, error) {
	declared := make([]compiledDeclaration, len(settings))

	for i, d := range settings {
		pattern, err := check(source, d)
		if err != nil {
			return nil, fmt.Errorf("the setting %q %w", d.ID, err)
		}

		if slices.ContainsFunc(settings[:i], func(earlier Declaration) bool { return earlier.ID == d.ID }) {
			return nil, fmt.Errorf("the setting %q is declared twice", d.ID)
		}

		d.Choices = slices.Clone(d.Choices)
		d.Min = cloneFloat(d.Min)
		d.Max = cloneFloat(d.Max)
		d.Step = cloneFloat(d.Step)

		if len(d.Default) > 0 {
			d.Default = api.JSON(bytes.Clone(d.Default))
		} else {
			switch d.Type {
			case TypeSwitch:
				d.Default = api.JSON("false")
			case TypeNumber, TypeInteger:
				d.Default = api.JSON("0")
			case TypeText:
				d.Default = api.JSON(`""`)
			case TypeChoice:
				d.Default, _ = json.Marshal(d.Choices[0].Value)
			case TypeSecret:
			}
		}

		declared[i] = compiledDeclaration{decl: d, pattern: pattern}
	}

	return declared, nil
}

func check(source string, d Declaration) (*regexp.Regexp, error) {
	switch {
	case len(d.ID) > idLimit:
		return nil, fmt.Errorf("has an id over %d bytes", idLimit)
	case !validID(d.ID):
		return nil, errors.New("isn't lowercase letters, digits and underscores in words joined by dots")
	case source != Server && !strings.HasPrefix(d.ID, source+"."):
		return nil, fmt.Errorf("doesn't start with %s., the name of the extension declaring it", source)
	case d.Title == "":
		return nil, errors.New("has no title")
	}

	var pattern *regexp.Regexp

	switch d.Type {
	case TypeSwitch:
	case TypeChoice:
		if len(d.Choices) == 0 {
			return nil, errors.New("is a choice with no choices")
		}

		for i, c := range d.Choices {
			if c.Value == "" {
				return nil, errors.New("has a choice with an empty value")
			}

			if slices.ContainsFunc(d.Choices[:i], func(earlier Choice) bool { return earlier.Value == c.Value }) {
				return nil, fmt.Errorf("has duplicate choice %q", c.Value)
			}
		}
	case TypeNumber, TypeInteger:
		if d.Min != nil && !isFinite(*d.Min) {
			return nil, errors.New("has a non-finite min")
		}

		if d.Max != nil && !isFinite(*d.Max) {
			return nil, errors.New("has a non-finite max")
		}

		if d.Step != nil && (!isFinite(*d.Step) || *d.Step <= 0) {
			return nil, errors.New("has a step that isn't a positive finite number")
		}

		if d.Min != nil && d.Max != nil && *d.Min > *d.Max {
			return nil, errors.New("has min greater than max")
		}
	case TypeText, TypeSecret:
		if d.Type == TypeSecret && len(d.Default) > 0 {
			return nil, errors.New("is a secret with a default")
		}

		if d.MinLength < 0 || d.MaxLength < 0 {
			return nil, errors.New("has a negative length limit")
		}

		if d.MinLength > textLimit || d.MaxLength > textLimit {
			return nil, fmt.Errorf("has a length limit over %d", textLimit)
		}

		if d.MaxLength > 0 && d.MinLength > d.MaxLength {
			return nil, errors.New("has min_length greater than max_length")
		}

		if d.Pattern != "" {
			var err error

			pattern, err = regexp.Compile(d.Pattern)
			if err != nil {
				return nil, fmt.Errorf("has an invalid pattern: %w", err)
			}
		}
	default:
		return nil, fmt.Errorf("has unknown type %q", d.Type)
	}

	if len(d.Default) > 0 {
		compact := jsontext.Value(bytes.Clone(d.Default))
		if err := compact.Compact(); err != nil {
			return nil, fmt.Errorf("has a default that isn't JSON: %w", err)
		}

		if err := fits(compiledDeclaration{decl: d, pattern: pattern}, compact); err != nil {
			return nil, fmt.Errorf("has a default that %w", err)
		}
	}

	return pattern, nil
}

func validID(id string) bool {
	if !strings.Contains(id, ".") {
		return false
	}

	for part := range strings.SplitSeq(id, ".") {
		if part == "" || part[0] < 'a' || part[0] > 'z' || strings.Trim(part, "abcdefghijklmnopqrstuvwxyz0123456789_") != "" {
			return false
		}
	}

	return true
}

func fits(item compiledDeclaration, value jsontext.Value) error {
	d := item.decl

	switch d.Type {
	case TypeSwitch:
		if kind := value.Kind(); kind != 't' && kind != 'f' {
			return fmt.Errorf("takes true or false, not %s", value)
		}
	case TypeNumber, TypeInteger:
		if value.Kind() != '0' {
			return fmt.Errorf("takes a number, not %s", value)
		}

		number, err := strconv.ParseFloat(string(value), 64)
		if err != nil {
			return fmt.Errorf("takes a number, not %s", value)
		}

		if d.Type == TypeInteger && number != math.Trunc(number) {
			return fmt.Errorf("takes a whole number, not %s", value)
		}

		if d.Min != nil && number < *d.Min {
			return fmt.Errorf("must be at least %g", *d.Min)
		}

		if d.Max != nil && number > *d.Max {
			return fmt.Errorf("must be at most %g", *d.Max)
		}
	case TypeChoice:
		raw, err := decodeJSONString(value)
		if err != nil {
			return err
		}

		if !slices.ContainsFunc(d.Choices, func(c Choice) bool { return c.Value == string(raw) }) {
			return fmt.Errorf("takes one of its choices, not %q", raw)
		}
	case TypeText, TypeSecret:
		raw, err := decodeJSONString(value)
		if err != nil {
			return err
		}

		if len(raw) > textLimit {
			return fmt.Errorf("takes at most %d bytes", textLimit)
		}

		length := utf8.RuneCount(raw)
		if d.MinLength > 0 && length < d.MinLength {
			return fmt.Errorf("must be at least %d characters", d.MinLength)
		}

		if d.MaxLength > 0 && length > d.MaxLength {
			return fmt.Errorf("must be at most %d characters", d.MaxLength)
		}

		if item.pattern != nil && !item.pattern.Match(raw) {
			return fmt.Errorf("must match %q", d.Pattern)
		}
	}

	return nil
}

func decodeJSONString(value jsontext.Value) ([]byte, error) {
	if value.Kind() != '"' {
		return nil, fmt.Errorf("takes a string, not %s", value)
	}

	if bytes.IndexByte(value, '\\') < 0 {
		return value[1 : len(value)-1], nil
	}

	var text string
	if err := json.Unmarshal(value, &text); err != nil {
		return nil, fmt.Errorf("takes a string, not %s", value)
	}

	return []byte(text), nil
}

func isFinite(v float64) bool {
	return !math.IsNaN(v) && !math.IsInf(v, 0)
}

func cloneFloat(v *float64) *float64 {
	if v == nil {
		return nil
	}

	return new(*v)
}
