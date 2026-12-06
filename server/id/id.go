// Package id has the server's typed IDs. Each kind has its own type and
// prefix, as in chat_… and run_…, so one can't be passed where another is
// expected.
package id

import (
	"database/sql/driver"
	"fmt"
	"strings"
	"uuid"

	"github.com/google/jsonschema-go/jsonschema"
)

type Kind interface {
	prefix() string
	schemaName() string
}

type ID[K Kind] struct {
	value uuid.UUID
}

type chat struct{}

func (chat) prefix() string     { return "chat" }
func (chat) schemaName() string { return "id.Chat" }

type Chat = ID[chat]

func NewChat() Chat { return Chat{value: uuid.NewV7()} }

type run struct{}

func (run) prefix() string     { return "run" }
func (run) schemaName() string { return "id.Run" }

type Run = ID[run]

func NewRun() Run { return Run{value: uuid.NewV7()} }

type entry struct{}

func (entry) prefix() string     { return "entry" }
func (entry) schemaName() string { return "id.Entry" }

type Entry = ID[entry]

func NewEntry() Entry { return Entry{value: uuid.NewV7()} }

type question struct{}

func (question) prefix() string     { return "question" }
func (question) schemaName() string { return "id.Question" }

type Question = ID[question]

type push struct{}

func (push) prefix() string     { return "push" }
func (push) schemaName() string { return "id.Push" }

type Push = ID[push]

type terminal struct{}

func (terminal) prefix() string     { return "term" }
func (terminal) schemaName() string { return "id.Terminal" }

type Terminal = ID[terminal]

func (i ID[K]) String() string {
	var kind K

	return kind.prefix() + "_" + i.value.String()
}

func (i ID[K]) Compare(other ID[K]) int {
	return i.value.Compare(other.value)
}

func (i ID[K]) MarshalText() ([]byte, error) {
	if i.value == uuid.Nil() {
		var kind K

		return nil, fmt.Errorf("%s ID is unset", kind.prefix())
	}

	return []byte(i.String()), nil
}

func (i *ID[K]) UnmarshalText(text []byte) error {
	var kind K

	body, ok := strings.CutPrefix(string(text), kind.prefix()+"_")
	value, err := uuid.Parse(body)

	if !ok || err != nil || value.String() != body || value == uuid.Nil() {
		return fmt.Errorf("%q isn't a %s ID; it should be %s_ and a lowercase UUID", text, kind.prefix(), kind.prefix())
	}

	i.value = value

	return nil
}

func (i ID[K]) Value() (driver.Value, error) {
	text, err := i.MarshalText()

	return string(text), err
}

func (i *ID[K]) Scan(src any) error {
	text, ok := src.(string)
	if !ok {
		return fmt.Errorf("an ID is stored as text, not %T", src)
	}

	return i.UnmarshalText([]byte(text))
}

// SchemaName names an ID's type in the API's manifest as Go code names it,
// like id.Chat. Reflection can't: Chat is an alias, and all it sees is ID[chat].
func (ID[K]) SchemaName() string {
	var kind K

	return kind.schemaName()
}

func (ID[K]) JSONSchema() *jsonschema.Schema {
	var kind K

	return &jsonschema.Schema{
		Type:        "string",
		Format:      kind.prefix() + "-id",
		Description: kind.prefix() + "_ followed by a lowercase UUID, as in " + kind.prefix() + "_01890a5d-ac96-774b-bcce-b302099a8057",
	}
}
