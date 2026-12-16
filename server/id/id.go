// Package id defines the server's typed IDs: a prefix naming the kind, an
// underscore and a lowercase UUIDv7, as in chat_01890a5d-ac96-774b-bcce-b302099a8057.
package id

import (
	"database/sql/driver"
	"fmt"
	"strings"
	"uuid"

	"github.com/google/jsonschema-go/jsonschema"
)

// Kind tags an ID with its wire prefix and JSON schema name.
type Kind interface {
	spec() (prefix, schema string)
}

// ID is a typed UUIDv7 identifier serialized as "<prefix>_<uuid>".
type ID[K Kind] struct {
	value uuid.UUID
}

type (
	Chat      = ID[chat]
	Run       = ID[run]
	Entry     = ID[entry]
	Push      = ID[push]
	Terminal  = ID[terminal]
	Workspace = ID[workspace]

	chat      struct{}
	run       struct{}
	entry     struct{}
	push      struct{}
	terminal  struct{}
	workspace struct{}
)

func (chat) spec() (string, string)      { return "chat", "id.Chat" }
func (run) spec() (string, string)       { return "run", "id.Run" }
func (entry) spec() (string, string)     { return "entry", "id.Entry" }
func (push) spec() (string, string)      { return "push", "id.Push" }
func (terminal) spec() (string, string)  { return "term", "id.Terminal" }
func (workspace) spec() (string, string) { return "workspace", "id.Workspace" }

// NewChat, NewRun, NewEntry and NewTerminal make a new ID of their kind.
func NewChat() Chat         { return Chat{value: uuid.NewV7()} }
func NewRun() Run           { return Run{value: uuid.NewV7()} }
func NewEntry() Entry       { return Entry{value: uuid.NewV7()} }
func NewTerminal() Terminal { return Terminal{value: uuid.NewV7()} }

func specOf[K Kind]() (prefix, schema string) {
	var kind K
	return kind.spec()
}

func (i ID[K]) String() string {
	prefix, _ := specOf[K]()
	return prefix + "_" + i.value.String()
}

func (i ID[K]) Compare(other ID[K]) int { return i.value.Compare(other.value) }

func (i ID[K]) MarshalText() ([]byte, error) {
	if i.value == uuid.Nil() {
		prefix, _ := specOf[K]()
		return nil, fmt.Errorf("%s ID is unset", prefix)
	}
	return []byte(i.String()), nil
}

func (i *ID[K]) UnmarshalText(text []byte) error {
	prefix, _ := specOf[K]()
	body, ok := strings.CutPrefix(string(text), prefix+"_")
	value, err := uuid.Parse(body)
	if !ok || err != nil || value.String() != body || value == uuid.Nil() {
		return fmt.Errorf("%q isn't a %s ID; it should be %s_ and a lowercase UUID", text, prefix, prefix)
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

func (ID[K]) SchemaName() string {
	_, name := specOf[K]()
	return name
}

func (ID[K]) JSONSchema() *jsonschema.Schema {
	prefix, _ := specOf[K]()
	return &jsonschema.Schema{
		Type:        "string",
		Format:      prefix + "-id",
		Description: prefix + "_ followed by a lowercase UUID, as in " + prefix + "_01890a5d-ac96-774b-bcce-b302099a8057",
	}
}
