package store

import (
	"context"
	"database/sql"
	"encoding/json/v2"
	"errors"
	"fmt"
	"time"

	"github.com/google/jsonschema-go/jsonschema"

	"github.com/interfaces-lab/nyte/server/id"
	"github.com/interfaces-lab/nyte/server/store/internal/db"
)

// Model names a model by its provider and its ID there. The server keeps the
// name as it was given and never reads it: only the engine knows providers.
type Model struct {
	Provider string `json:"provider"`
	ID       string `json:"id"`
}

// Thinking is how hard a model thinks before it answers.
type Thinking string

const (
	ThinkingOff     Thinking = "off"
	ThinkingMinimal Thinking = "minimal"
	ThinkingLow     Thinking = "low"
	ThinkingMedium  Thinking = "medium"
	ThinkingHigh    Thinking = "high"
	ThinkingXHigh   Thinking = "xhigh"
	ThinkingMax     Thinking = "max"
)

func (Thinking) JSONSchema() *jsonschema.Schema {
	return &jsonschema.Schema{Type: "string", Enum: []any{ThinkingOff, ThinkingMinimal, ThinkingLow, ThinkingMedium, ThinkingHigh, ThinkingXHigh, ThinkingMax}}
}

// Chat is one conversation. Folder is where its tools run, and may be empty.
// Model and Thinking are the chat's own, and absent while it follows the
// server's default; the model's provider decides which engine answers. Head is the entry the chat continues from, absent
// until its first message lands. Held says the messages waiting in its inbox
// are kept back until the owner delivers them. Parent is there for a chat an
// agent started.
type Chat struct {
	ID        id.Chat   `json:"id"`
	Title     string    `json:"title"`
	Folder    string    `json:"folder,omitzero"`
	Model     *Model    `json:"model,omitzero"`
	Thinking  Thinking  `json:"thinking,omitzero"`
	Head      *id.Entry `json:"head,omitzero"`
	Held      bool      `json:"held"`
	Parent    *Parent   `json:"parent,omitzero"`
	CreatedAt time.Time `json:"created_at"`
	UpdatedAt time.Time `json:"updated_at"`
}

// Parent is where a chat that an agent started came from: the chat, the run
// and the tool call that delegated to it. A chat started in the Background
// owes its parent a report when its first run ends, and Reported says it has
// been given.
type Parent struct {
	Chat       id.Chat `json:"chat"`
	Run        id.Run  `json:"run"`
	Call       string  `json:"call"`
	Background bool    `json:"background,omitzero"`
	Reported   bool    `json:"-"`
}

func InsertChat(ctx context.Context, tx *Tx, chat Chat) error {
	insert := db.InsertChatParams{ID: chat.ID, Title: chat.Title, Folder: chat.Folder, Thinking: string(chat.Thinking), CreatedAt: timestamp(chat.CreatedAt)}

	if chat.Model != nil {
		insert.Provider, insert.Model = chat.Model.Provider, chat.Model.ID
	}

	if chat.Parent != nil {
		insert.Parent, insert.ParentRun, insert.ParentCall, insert.Background = &chat.Parent.Chat, &chat.Parent.Run, chat.Parent.Call, chat.Parent.Background
	}

	err := tx.write.InsertChat(ctx, insert)
	if err != nil {
		return err
	}

	return tx.touch(ctx, chat.ID)
}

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

// ChangedChats reads the chats changed after the given position, newest
// first. Position 0 is before every chat.
func ChangedChats(ctx context.Context, from Reader, after Sequence) ([]Chat, error) {
	return chatsFrom(from.queries().ChangedChats(ctx, int64(after)))
}

// ChildrenOfRun reads the chats a run delegated to.
func ChildrenOfRun(ctx context.Context, from Reader, run id.Run) ([]Chat, error) {
	return chatsFrom(from.queries().ChildrenOfRun(ctx, &run))
}

// SetReported notes that a chat started in the background has given its
// parent its report.
func SetReported(ctx context.Context, tx *Tx, chat id.Chat) error {
	return tx.write.SetReported(ctx, chat)
}

func SetChatModel(ctx context.Context, tx *Tx, chat id.Chat, model Model) error {
	if err := tx.touch(ctx, chat); err != nil {
		return err
	}

	return tx.write.SetChatModel(ctx, db.SetChatModelParams{ID: chat, Provider: model.Provider, Model: model.ID})
}

func SetChatThinking(ctx context.Context, tx *Tx, chat id.Chat, thinking Thinking) error {
	if err := tx.touch(ctx, chat); err != nil {
		return err
	}

	return tx.write.SetChatThinking(ctx, db.SetChatThinkingParams{ID: chat, Thinking: string(thinking)})
}

// Default is what a chat that names no model of its own is answered with.
// Model is absent until the owner has chosen one.
type Default struct {
	Model    *Model   `json:"model,omitzero"`
	Thinking Thinking `json:"thinking,omitzero"`
}

// Listing is how the owner lists one model: Hidden keeps it out of the
// picker, and Starred puts it first.
type Listing struct {
	Model   Model `json:"model"`
	Hidden  bool  `json:"hidden,omitzero"`
	Starred bool  `json:"starred,omitzero"`
}

const (
	defaultSetting  = "default"
	listingsSetting = "listings"
)

func GetDefault(ctx context.Context, from Reader) (Default, error) {
	return setting[Default](ctx, from, defaultSetting)
}

func PutDefault(ctx context.Context, tx *Tx, chosen Default) error {
	return putSetting(ctx, tx, defaultSetting, chosen)
}

// GetListings reads every model the owner has hidden or starred.
func GetListings(ctx context.Context, from Reader) ([]Listing, error) {
	return setting[[]Listing](ctx, from, listingsSetting)
}

func PutListings(ctx context.Context, tx *Tx, listings []Listing) error {
	return putSetting(ctx, tx, listingsSetting, listings)
}

// setting reads one of the owner's choices, or its zero value when the
// owner has made none.
func setting[T any](ctx context.Context, from Reader, name string) (T, error) {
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

func putSetting(ctx context.Context, tx *Tx, name string, chosen any) error {
	value, err := json.Marshal(chosen)
	if err != nil {
		return err
	}

	return tx.write.PutSetting(ctx, db.PutSettingParams{Name: name, Value: string(value)})
}

func RenameChat(ctx context.Context, tx *Tx, chat id.Chat, title string) error {
	if err := tx.touch(ctx, chat); err != nil {
		return err
	}

	return tx.write.RenameChat(ctx, db.RenameChatParams{ID: chat, Title: title})
}

func MoveHead(ctx context.Context, tx *Tx, chat id.Chat, head id.Entry) error {
	if err := tx.touch(ctx, chat); err != nil {
		return err
	}

	return tx.write.MoveHead(ctx, db.MoveHeadParams{ID: chat, Head: &head})
}

func SetHeld(ctx context.Context, tx *Tx, chat id.Chat, held bool) error {
	if err := tx.touch(ctx, chat); err != nil {
		return err
	}

	return tx.write.SetHeld(ctx, db.SetHeldParams{ID: chat, Held: held})
}

func chatsFrom(rows []db.Chat, err error) ([]Chat, error) {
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

func chatFrom(row db.Chat) (Chat, error) {
	created, err := time.Parse(time.RFC3339Nano, row.CreatedAt)
	if err != nil {
		return Chat{}, fmt.Errorf("chat %s: %w", row.ID, err)
	}

	updated, err := time.Parse(time.RFC3339Nano, row.UpdatedAt)
	if err != nil {
		return Chat{}, fmt.Errorf("chat %s: %w", row.ID, err)
	}

	chat := Chat{ID: row.ID, Title: row.Title, Folder: row.Folder, Thinking: Thinking(row.Thinking), Head: row.Head, Held: row.Held, CreatedAt: created, UpdatedAt: updated}

	if row.Model != "" {
		chat.Model = &Model{Provider: row.Provider, ID: row.Model}
	}

	if row.Parent != nil && row.ParentRun != nil {
		chat.Parent = &Parent{Chat: *row.Parent, Run: *row.ParentRun, Call: row.ParentCall, Background: row.Background, Reported: row.Reported}
	}

	return chat, nil
}

// timestamp writes a time the way every table keeps one.
func timestamp(at time.Time) string {
	return at.UTC().Format(time.RFC3339Nano)
}
