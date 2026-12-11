package settings

import (
	"cmp"
	"slices"
	"strconv"
	"strings"

	"github.com/google/jsonschema-go/jsonschema"

	"github.com/interfaces-lab/nyte/server/api"
)

type FieldKind string

const (
	KindToggle  FieldKind = "toggle"
	KindText    FieldKind = "text"
	KindNumber  FieldKind = "number"
	KindInteger FieldKind = "integer"
	KindSelect  FieldKind = "select"
	KindSecret  FieldKind = "secret"
)

func (FieldKind) JSONSchema() *jsonschema.Schema {
	return &jsonschema.Schema{
		Type: "string",
		Enum: []any{KindToggle, KindText, KindNumber, KindInteger, KindSelect, KindSecret},
	}
}

type Form struct {
	Sections []FormSection `json:"sections"`
}

type FormSection struct {
	ID     string      `json:"id"`
	Title  string      `json:"title"`
	Source string      `json:"source"`
	Fields []FormField `json:"fields"`
}

type FieldValidation struct {
	Required  bool     `json:"required,omitzero"`
	Integer   bool     `json:"integer,omitzero"`
	Min       *float64 `json:"min,omitzero"`
	Max       *float64 `json:"max,omitzero"`
	Step      *float64 `json:"step,omitzero"`
	MinLength int      `json:"min_length,omitzero"`
	MaxLength int      `json:"max_length,omitzero"`
	Pattern   string   `json:"pattern,omitzero"`
}

type FormField struct {
	ID          string          `json:"id"`
	Title       string          `json:"title"`
	Description string          `json:"description,omitzero"`
	Kind        FieldKind       `json:"kind"`
	Options     []Choice        `json:"options,omitzero"`
	Value       api.JSON        `json:"value,omitzero"`
	Default     api.JSON        `json:"default,omitzero"`
	Set         bool            `json:"set,omitzero"`
	Resettable  bool            `json:"resettable,omitzero"`
	Placeholder string          `json:"placeholder,omitzero"`
	Validation  FieldValidation `json:"validation"`
}

type sectionKey struct {
	source string
	title  string
}

func buildForm(listed []Setting) Form {
	if len(listed) == 0 {
		return Form{Sections: []FormSection{}}
	}

	hint := min(len(listed), 8)
	sections := make([]FormSection, 0, hint)
	index := make(map[sectionKey]int, hint)
	usedIDs := make(map[string]struct{}, hint)

	for _, s := range listed {
		rawTitle := strings.TrimSpace(s.Section)
		key := sectionKey{source: s.Source, title: rawTitle}

		if s.Source == Server && rawTitle == "" {
			key.title = "General"
		}

		field := FormField{
			ID:          s.ID,
			Title:       s.Title,
			Description: s.Description,
			Set:         s.Set,
			Resettable:  s.Set,
			Placeholder: s.Placeholder,
		}

		if s.Type != TypeSecret {
			field.Value = s.Value
			field.Default = s.Default
		}

		switch s.Type {
		case TypeSwitch:
			field.Kind = KindToggle
		case TypeText, TypeSecret:
			if s.Type == TypeText {
				field.Kind = KindText
			} else {
				field.Kind = KindSecret
			}

			field.Validation = FieldValidation{
				Required:  s.MinLength > 0,
				MinLength: s.MinLength,
				MaxLength: cmp.Or(s.MaxLength, textLimit),
				Pattern:   s.Pattern,
			}
		case TypeNumber, TypeInteger:
			if s.Type == TypeInteger {
				field.Kind = KindInteger
			} else {
				field.Kind = KindNumber
			}

			field.Validation = FieldValidation{
				Integer: s.Type == TypeInteger,
				Min:     s.Min,
				Max:     s.Max,
				Step:    s.Step,
			}
		case TypeChoice:
			field.Kind = KindSelect
			field.Validation = FieldValidation{Required: true}

			if slices.ContainsFunc(s.Choices, func(c Choice) bool { return c.Title == "" }) {
				field.Options = make([]Choice, len(s.Choices))
				for i, c := range s.Choices {
					field.Options[i] = Choice{Value: c.Value, Title: cmp.Or(c.Title, c.Value)}
				}
			} else {
				field.Options = s.Choices
			}
		}

		if at, ok := index[key]; ok {
			sections[at].Fields = append(sections[at].Fields, field)

			continue
		}

		var title, baseID string

		switch {
		case rawTitle == "" && s.Source == Server:
			title = "General"
			baseID = Server + ".general"
		case rawTitle == "":
			title = s.Source
			baseID = s.Source
		default:
			title = rawTitle
			baseID = s.Source + "." + cmp.Or(sectionSlug(rawTitle), "section")
		}

		sectionID := baseID
		if _, taken := usedIDs[sectionID]; taken {
			for n := 2; ; n++ {
				candidate := baseID + "-" + strconv.Itoa(n)
				if _, taken := usedIDs[candidate]; !taken {
					sectionID = candidate

					break
				}
			}
		}

		usedIDs[sectionID] = struct{}{}
		index[key] = len(sections)
		sections = append(sections, FormSection{
			ID:     sectionID,
			Title:  title,
			Source: s.Source,
			Fields: []FormField{field},
		})
	}

	return Form{Sections: sections}
}

func sectionSlug(s string) string {
	var b strings.Builder

	sep := false

	for i := range len(s) {
		c := s[i]
		if c >= 'A' && c <= 'Z' {
			c += 'a' - 'A'
		}

		if c >= 'a' && c <= 'z' || c >= '0' && c <= '9' {
			if b.Len() == 0 {
				b.Grow(len(s))
			} else if sep {
				b.WriteByte('-')
			}

			b.WriteByte(c)

			sep = false
		} else {
			sep = true
		}
	}

	return b.String()
}
