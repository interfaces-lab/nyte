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

// Model is a model by its provider and its ID there.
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

// Chat is a chat as the store keeps it.
type Chat struct {
	ID        id.Chat   `json:"id"`
	Title     string    `json:"title"`
	Folder    string    `json:"folder,omitzero"`
	Model     *Model    `json:"model,omitzero"`
	Thinking  Thinking  `json:"thinking,omitzero"`
	Head      *id.Entry `json:"head,omitzero"`
	Held      bool      `json:"held"`
	Archived  bool      `json:"archived,omitzero"`
	Parent    *Parent   `json:"parent,omitzero"`
	CreatedAt time.Time `json:"created_at"`
	UpdatedAt time.Time `json:"updated_at"`

	Fork        *Fork    `json:"-"`
	ReadThrough Sequence `json:"-"`
	Sequence    Sequence `json:"-"`
	MarkedAt    Sequence `json:"-"`
	Side        *Side    `json:"side,omitzero"`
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

// Parent names the chat, run and call that started a subagent, and how it
// reports back: in the background, and whether it has.
type Parent struct {
	Chat       id.Chat `json:"chat"`
	Run        id.Run  `json:"run"`
	Call       string  `json:"call"`
	Background bool    `json:"background,omitzero"`
	Reported   bool    `json:"-"`
}

// InsertChat adds chat.
func InsertChat(ctx context.Context, tx *Tx, chat Chat) error {
	insert := db.InsertChatParams{ID: chat.ID, Title: chat.Title, Folder: chat.Folder, Thinking: string(chat.Thinking), CreatedAt: timestamp(chat.CreatedAt)}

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

// SetParent sets how chat, a subagent, reports to its parent.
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

// ChatsByFolder counts the chats the owner started in each folder.
func ChatsByFolder(ctx context.Context, from Reader) (map[string]int, error) {
	rows, err := from.queries().ChatsByFolder(ctx)
	if err != nil {
		return nil, err
	}

	counts := make(map[string]int, len(rows))
	for _, row := range rows {
		counts[row.Folder] = int(row.Chats)
	}

	return counts, nil
}

// Default is the model and thinking level a chat that names none answers
// with.
type Default struct {
	Model    *Model   `json:"model,omitzero"`
	Thinking Thinking `json:"thinking,omitzero"`
}

// Listing is how the owner lists a model among those offered: hidden or
// starred.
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

// GetListings reads how the owner lists each model.
func GetListings(ctx context.Context, from Reader) ([]Listing, error) {
	return Setting[[]Listing](ctx, from, listingsSetting)
}

// PutListings sets how the owner lists each model.
func PutListings(ctx context.Context, tx *Tx, listings []Listing) error {
	return PutSetting(ctx, tx, listingsSetting, listings)
}

// GetDisabled is the IDs of the harnesses and ACP agents the owner switched off.
func GetDisabled(ctx context.Context, from Reader) ([]string, error) {
	return Setting[[]string](ctx, from, disabledSetting)
}

// PutDisabled sets the IDs of the harnesses and ACP agents the owner switched
// off.
func PutDisabled(ctx context.Context, tx *Tx, disabled []string) error {
	return PutSetting(ctx, tx, disabledSetting, disabled)
}

// Setting reads the setting name, or the zero T when it was never set.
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

// PutSetting sets the setting name to value.
func PutSetting(ctx context.Context, tx *Tx, name string, value any) error {
	encoded, err := json.Marshal(value)
	if err != nil {
		return err
	}

	return tx.write.PutSetting(ctx, db.PutSettingParams{Name: name, Value: string(encoded)})
}

// PinChat pins chat or unpins it.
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

// MoveHead moves chat's path to end at head.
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
		ID: row.ID, Title: row.Title, Folder: row.Folder,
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

// BusyFolders lists the folders of the chats with a run queued or going.
func BusyFolders(ctx context.Context, from Reader) ([]string, error) {
	return from.queries().BusyFolders(ctx)
}
