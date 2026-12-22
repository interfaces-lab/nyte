package store

import (
	"context"
	"database/sql"
	"encoding/json/v2"
	"errors"
	"fmt"
	"time"

	"github.com/google/jsonschema-go/jsonschema"

	"github.com/interfaces-lab/nyte/server/internal/id"
	"github.com/interfaces-lab/nyte/server/store/internal/db"
)

// Model names a model: the provider that serves it, and the model's ID at
// that provider.
type Model struct {
	Provider string `json:"provider"`
	ID       string `json:"id"`
}

// Thinking is how hard a model thinks before it answers.
type Thinking string

// The thinking levels, from none to the most a model offers.
const (
	ThinkingOff     Thinking = "off"
	ThinkingMinimal Thinking = "minimal"
	ThinkingLow     Thinking = "low"
	ThinkingMedium  Thinking = "medium"
	ThinkingHigh    Thinking = "high"
	ThinkingXHigh   Thinking = "xhigh"
	ThinkingMax     Thinking = "max"
)

// JSONSchema returns the schema of a Thinking.
func (Thinking) JSONSchema() *jsonschema.Schema {
	return &jsonschema.Schema{Type: "string", Enum: []any{ThinkingOff, ThinkingMinimal, ThinkingLow, ThinkingMedium, ThinkingHigh, ThinkingXHigh, ThinkingMax}}
}

// Chat is a chat as the store keeps it. Head is the last entry of the path
// the chat shows. Held says its waiting messages are held, so none starts a
// run until they are let go.
type Chat struct {
	ID     id.Chat `json:"id"`
	Title  string  `json:"title"`
	Folder string  `json:"folder,omitzero"`
	// Project is the folder the chat belongs to when that isn't Folder: for
	// a chat in a linked work tree, the matching folder in the repository's
	// main checkout. It is empty otherwise.
	Project   string    `json:"-"`
	Model     *Model    `json:"model,omitzero"`
	Thinking  Thinking  `json:"thinking,omitzero"`
	Head      *id.Entry `json:"head,omitzero"`
	Held      bool      `json:"held"`
	Archived  bool      `json:"archived,omitzero"`
	Parent    *Parent   `json:"parent,omitzero"`
	CreatedAt time.Time `json:"created_at"`
	UpdatedAt time.Time `json:"updated_at"`

	Fork *Fork `json:"-"`
	// ReadThrough is the sequence the owner has read the chat through.
	ReadThrough Sequence `json:"-"`
	// Sequence is the sequence of the chat's latest change, and MarkedAt
	// that of the latest write that marked it read. See [Chat.Version].
	Sequence Sequence `json:"-"`
	MarkedAt Sequence `json:"-"`
	Side     *Side    `json:"side,omitzero"`
	// Tools names the tool kinds the chat's runs may use, or is nil when they
	// may use every kind.
	Tools []string `json:"-"`
}

// Version is the sequence of c's latest change, its read mark included.
func (c Chat) Version() Sequence { return max(c.Sequence, c.MarkedAt) }

// Fork names the chat a fork was copied from, and the entry it was copied up
// to.
type Fork struct {
	Chat  id.Chat   `json:"chat"`
	Entry *id.Entry `json:"entry,omitzero"`
}

// Side names the chat a side chat sits beside, and the entry that chat's
// path ended at when the side chat opened: what the side chat reads of it.
type Side struct {
	Chat  id.Chat   `json:"chat"`
	Entry *id.Entry `json:"entry,omitzero"`
}

// Parent names the chat, run and tool call that started a subagent.
// Background says the subagent runs in the background and sends its report
// to the parent's inbox when it ends. Reported says it has sent it.
type Parent struct {
	Chat       id.Chat `json:"chat"`
	Run        id.Run  `json:"run"`
	Call       string  `json:"call"`
	Background bool    `json:"background,omitzero"`
	Reported   bool    `json:"-"`
}

// InsertChat adds chat, with its model, parent, fork, side and tools when it
// has them.
func InsertChat(ctx context.Context, tx *Tx, chat Chat) error {
	insert := db.InsertChatParams{ID: chat.ID, Title: chat.Title, Folder: chat.Folder, ProjectFolder: chat.Project, Thinking: string(chat.Thinking), CreatedAt: timestamp(chat.CreatedAt)}

	if chat.Model != nil {
		insert.Provider, insert.Model = chat.Model.Provider, chat.Model.ID
	}

	if chat.Parent != nil {
		insert.Parent, insert.ParentRun, insert.ParentCall, insert.Background = &chat.Parent.Chat, &chat.Parent.Run, chat.Parent.Call, chat.Parent.Background
	}

	if chat.Fork != nil {
		encoded, err := json.Marshal(chat.Fork)
		if err != nil {
			return err
		}

		insert.Fork = string(encoded)
	}

	if chat.Side != nil {
		encoded, err := json.Marshal(chat.Side)
		if err != nil {
			return err
		}

		insert.Parent, insert.Side = &chat.Side.Chat, string(encoded)
	}

	if chat.Tools != nil {
		encoded, _ := json.Marshal(chat.Tools)
		insert.Tools = string(encoded)
	}

	err := tx.write.InsertChat(ctx, insert)
	if err != nil {
		return err
	}

	return tx.touch(ctx, chat.ID)
}

// GetChat reads chat, or reports there is none.
func GetChat(ctx context.Context, from Reader, chat id.Chat) (Chat, bool, error) {
	row, err := from.queries().GetChat(ctx, chat)
	if errors.Is(err, sql.ErrNoRows) {
		return Chat{}, false, nil
	}

	if err != nil {
		return Chat{}, false, err
	}

	found, err := chatFrom(row)

	return found, err == nil, err
}

// ChildrenOfRun reads the chats run started.
func ChildrenOfRun(ctx context.Context, from Reader, run id.Run) ([]Chat, error) {
	rows, err := from.queries().ChildrenOfRun(ctx, &run)
	if err != nil {
		return nil, err
	}

	chats := make([]Chat, len(rows))
	for i, row := range rows {
		if chats[i], err = chatFrom(row); err != nil {
			return nil, err
		}
	}

	return chats, nil
}

// SetReported marks that chat, a subagent, has reported to its parent.
func SetReported(ctx context.Context, tx *Tx, chat id.Chat) error {
	return tx.write.SetReported(ctx, chat)
}

// SetParent sets the run and tool call that chat, a subagent, answers to, and
// how it reports back. It keeps the parent chat chat has, and doesn't read
// parent.Chat.
func SetParent(ctx context.Context, tx *Tx, chat id.Chat, parent Parent) error {
	if err := tx.touch(ctx, chat); err != nil {
		return err
	}
	return tx.write.SetParent(ctx, db.SetParentParams{ID: chat, ParentRun: &parent.Run, ParentCall: parent.Call, Background: parent.Background, Reported: parent.Reported})
}

// SetChatModel sets the model chat's next run answers with.
func SetChatModel(ctx context.Context, tx *Tx, chat id.Chat, model Model) error {
	if err := tx.touch(ctx, chat); err != nil {
		return err
	}

	return tx.write.SetChatModel(ctx, db.SetChatModelParams{ID: chat, Provider: model.Provider, Model: model.ID})
}

// SetChatThinking sets how hard chat's next run thinks.
func SetChatThinking(ctx context.Context, tx *Tx, chat id.Chat, thinking Thinking) error {
	if err := tx.touch(ctx, chat); err != nil {
		return err
	}

	return tx.write.SetChatThinking(ctx, db.SetChatThinkingParams{ID: chat, Thinking: string(thinking)})
}

// ChatsByFolder counts the chats the owner started in each folder, archived
// ones included. A chat with a project counts in the project's folder.
// Subagents and side chats don't count.
func ChatsByFolder(ctx context.Context, from Reader) (map[string]int, error) {
	rows, err := from.queries().ChatsByFolder(ctx)
	if err != nil {
		return nil, err
	}

	counts := make(map[string]int, len(rows))
	for _, row := range rows {
		counts[row.Project] = int(row.Chats)
	}

	return counts, nil
}

// Default is the model and thinking level a chat that names none answers
// with.
type Default struct {
	Model    *Model   `json:"model,omitzero"`
	Thinking Thinking `json:"thinking,omitzero"`
}

// Listing records whether the owner hid or starred a model among those
// offered.
type Listing struct {
	Model   Model `json:"model"`
	Hidden  bool  `json:"hidden,omitzero"`
	Starred bool  `json:"starred,omitzero"`
}

const (
	defaultSetting  = "default"
	listingsSetting = "listings"
	disabledSetting = "disabled"
)

// GetDefault reads the default model and thinking level.
func GetDefault(ctx context.Context, from Reader) (Default, error) {
	return Setting[Default](ctx, from, defaultSetting)
}

// PutDefault sets the default model and thinking level.
func PutDefault(ctx context.Context, tx *Tx, chosen Default) error {
	return PutSetting(ctx, tx, defaultSetting, chosen)
}

// GetListings reads the models the owner hid or starred.
func GetListings(ctx context.Context, from Reader) ([]Listing, error) {
	return Setting[[]Listing](ctx, from, listingsSetting)
}

// PutListings replaces the models the owner hid or starred with listings.
func PutListings(ctx context.Context, tx *Tx, listings []Listing) error {
	return PutSetting(ctx, tx, listingsSetting, listings)
}

// GetDisabled reads the IDs of the harnesses and ACP agents the owner
// switched off.
func GetDisabled(ctx context.Context, from Reader) ([]string, error) {
	return Setting[[]string](ctx, from, disabledSetting)
}

// PutDisabled sets the IDs of the harnesses and ACP agents the owner switched
// off.
func PutDisabled(ctx context.Context, tx *Tx, disabled []string) error {
	return PutSetting(ctx, tx, disabledSetting, disabled)
}

// Setting reads the setting name as JSON into a T, or returns the zero T
// when it was never set. It fails when the stored value doesn't decode as a
// T.
func Setting[T any](ctx context.Context, from Reader, name string) (T, error) {
	var chosen T

	value, err := from.queries().GetSetting(ctx, name)
	if errors.Is(err, sql.ErrNoRows) {
		return chosen, nil
	}

	if err != nil {
		return chosen, err
	}

	err = json.Unmarshal([]byte(value), &chosen)

	return chosen, err
}

// PutSetting sets the setting name to value, kept as JSON.
func PutSetting(ctx context.Context, tx *Tx, name string, value any) error {
	encoded, err := json.Marshal(value)
	if err != nil {
		return err
	}

	return tx.write.PutSetting(ctx, db.PutSettingParams{Name: name, Value: string(encoded)})
}

// PinChat pins chat when *pinned is true and unpins it when false. pinned
// must not be nil.
func PinChat(ctx context.Context, tx *Tx, chat id.Chat, pinned *bool) error {
	if err := tx.touch(ctx, chat); err != nil {
		return err
	}
	return tx.write.PinChat(ctx, db.PinChatParams{ID: chat, Pinned: *pinned})
}

// RenameChat gives chat title.
func RenameChat(ctx context.Context, tx *Tx, chat id.Chat, title string) error {
	if err := tx.touch(ctx, chat); err != nil {
		return err
	}

	return tx.write.RenameChat(ctx, db.RenameChatParams{ID: chat, Title: title})
}

// MoveHead moves chat's path to end at head, the entry the chat shows last.
func MoveHead(ctx context.Context, tx *Tx, chat id.Chat, head id.Entry) error {
	sequence, err := tx.stampUpdated(ctx, chat)
	if err != nil {
		return err
	}

	return tx.write.MoveHead(ctx, db.MoveHeadParams{ID: chat, Head: &head, Sequence: sequence, UpdatedAt: tx.now})
}

// SetHeld holds chat's waiting messages, or lets them go.
func SetHeld(ctx context.Context, tx *Tx, chat id.Chat, held bool) error {
	if err := tx.touch(ctx, chat); err != nil {
		return err
	}

	return tx.write.SetHeld(ctx, db.SetHeldParams{ID: chat, Held: held})
}

func chatFrom(row db.Chat) (Chat, error) {
	created, err := time.Parse(time.RFC3339Nano, row.CreatedAt)
	if err != nil {
		return Chat{}, fmt.Errorf("chat %s: %w", row.ID, err)
	}

	updated, err := time.Parse(time.RFC3339Nano, row.UpdatedAt)
	if err != nil {
		return Chat{}, fmt.Errorf("chat %s: %w", row.ID, err)
	}

	chat := Chat{
		ID: row.ID, Title: row.Title, Folder: row.Folder, Project: row.ProjectFolder,
		Thinking: Thinking(row.Thinking), Head: row.Head, Held: row.Held, Archived: row.Archived,
		CreatedAt: created, UpdatedAt: updated, ReadThrough: Sequence(row.ReadThrough), Sequence: Sequence(row.Sequence), MarkedAt: Sequence(row.MarkedAt),
	}

	if row.Model != "" {
		chat.Model = &Model{Provider: row.Provider, ID: row.Model}
	}

	if row.Parent != nil && row.ParentRun != nil {
		chat.Parent = &Parent{Chat: *row.Parent, Run: *row.ParentRun, Call: row.ParentCall, Background: row.Background, Reported: row.Reported}
	}

	if chat.Fork, err = decodeJSON[Fork](row.Fork); err != nil {
		return Chat{}, fmt.Errorf("chat %s: %w", row.ID, err)
	}

	if chat.Side, err = decodeJSON[Side](row.Side); err != nil {
		return Chat{}, fmt.Errorf("chat %s: %w", row.ID, err)
	}

	if chat.Tools, err = toolsFrom(row.Tools); err != nil {
		return Chat{}, fmt.Errorf("chat %s: %w", row.ID, err)
	}

	return chat, nil
}

// toolsFrom reads a chat's tools column: nil when it is empty, for a chat
// that may use every kind.
func toolsFrom(raw string) ([]string, error) {
	if raw == "" {
		return nil, nil
	}
	tools := []string{}
	err := json.Unmarshal([]byte(raw), &tools)
	return tools, err
}

func timestamp(at time.Time) string {
	return at.UTC().Format(time.RFC3339Nano)
}

// BusyFolders lists the folders of the chats with a run queued or going: a
// chat's project's when it has one.
func BusyFolders(ctx context.Context, from Reader) ([]string, error) {
	return from.queries().BusyFolders(ctx)
}
