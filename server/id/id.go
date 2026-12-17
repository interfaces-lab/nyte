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
	// Chat identifies a chat, as chat_ and a UUID.
	Chat = ID[chat]
	// Run identifies a run, as run_ and a UUID.
	Run = ID[run]
	// Entry identifies an entry of a chat's history, as entry_ and a UUID.
	Entry = ID[entry]
	// Push identifies a git push, as push_ and a UUID.
	Push = ID[push]
	// Terminal identifies a terminal, as term_ and a UUID.
	Terminal = ID[terminal]
	// Workspace identifies a workspace, as workspace_ and a UUID.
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

// NewChat returns a new chat ID.
func NewChat() Chat { return Chat{value: uuid.NewV7()} }

// NewRun returns a new run ID.
func NewRun() Run { return Run{value: uuid.NewV7()} }

// NewEntry returns a new entry ID.
func NewEntry() Entry { return Entry{value: uuid.NewV7()} }

// NewTerminal returns a new terminal ID.
func NewTerminal() Terminal { return Terminal{value: uuid.NewV7()} }

func specOf[K Kind]() (prefix, schema string) {
	var kind K
	return kind.spec()
}

// String returns the ID as text, its prefix, an underscore and its UUID.
func (i ID[K]) String() string {
	prefix, _ := specOf[K]()
	return prefix + "_" + i.value.String()
}

// Compare compares the UUIDs of i and other, which orders version 7 IDs by
// the time they were made. It returns -1, 0 or +1.
func (i ID[K]) Compare(other ID[K]) int { return i.value.Compare(other.value) }

// MarshalText returns the ID's text form. It fails for the zero ID.
func (i ID[K]) MarshalText() ([]byte, error) {
	if i.value == uuid.Nil() {
		prefix, _ := specOf[K]()
		return nil, fmt.Errorf("%s ID is unset", prefix)
	}
	return []byte(i.String()), nil
}

// UnmarshalText sets i from its text form. It refuses text with another
// prefix, a UUID that isn't lowercase, and the nil UUID.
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

// Value stores the ID in a database as its text form.
func (i ID[K]) Value() (driver.Value, error) {
	text, err := i.MarshalText()
	return string(text), err
}

// Scan reads an ID stored by Value.
func (i *ID[K]) Scan(src any) error {
	text, ok := src.(string)
	if !ok {
		return fmt.Errorf("an ID is stored as text, not %T", src)
	}
	return i.UnmarshalText([]byte(text))
}

// SchemaName returns the name the API's schema gives the ID's type, such as
// id.Chat.
func (ID[K]) SchemaName() string {
	_, name := specOf[K]()
	return name
}

// JSONSchema returns the JSON Schema the API checks an ID against.
func (ID[K]) JSONSchema() *jsonschema.Schema {
	prefix, _ := specOf[K]()
	return &jsonschema.Schema{
		Type:        "string",
		Format:      prefix + "-id",
		Description: prefix + "_ followed by a lowercase UUID, as in " + prefix + "_01890a5d-ac96-774b-bcce-b302099a8057",
	}
}
