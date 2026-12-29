package store

import (
	"context"
	"database/sql"
	"encoding/json/v2"
	"errors"
	"fmt"
	"maps"
	"sync"
	"time"

	"github.com/google/jsonschema-go/jsonschema"

	"github.com/interfaces-lab/nyte/server/internal/id"
	"github.com/interfaces-lab/nyte/server/store/internal/db"
)

type Model struct {
	Provider string `json:"provider"`
	ID       string `json:"id"`
}

type Thinking string

const (
	ThinkingOff     Thinking = "off"
	ThinkingMinimal Thinking = "minimal"
	ThinkingLow     Thinking = "low"
	ThinkingMedium  Thinking = "medium"
	ThinkingHigh    Thinking = "high"
	ThinkingXHigh   Thinking = "xhigh"
	ThinkingMax     Thinking = "max"

	// Levels only an agent such as Codex offers.
	ThinkingUltra      Thinking = "ultra"
	ThinkingPersistent Thinking = "persistent"
)

func (Thinking) JSONSchema() *jsonschema.Schema {
	return &jsonschema.Schema{Type: "string", Enum: []any{ThinkingOff, ThinkingMinimal, ThinkingLow, ThinkingMedium, ThinkingHigh, ThinkingXHigh, ThinkingMax, ThinkingUltra, ThinkingPersistent}}
}

type Chat struct {
	ID        id.Chat   `json:"id"`
	Title     string    `json:"title"`
	Folder    string    `json:"folder,omitzero"`
	Project   string    `json:"-"`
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
	Tools       []string `json:"-"`
}

func (c Chat) Version() Sequence { return max(c.Sequence, c.MarkedAt) }

type Fork struct {
	Chat  id.Chat   `json:"chat"`
	Entry *id.Entry `json:"entry,omitzero"`
}

type Side struct {
	Chat  id.Chat   `json:"chat"`
	Entry *id.Entry `json:"entry,omitzero"`
}

type Parent struct {
	Chat       id.Chat `json:"chat"`
	Run        id.Run  `json:"run"`
	Call       string  `json:"call"`
	Background bool    `json:"background,omitzero"`
	Reported   bool    `json:"-"`
}

// RestartChat gives a chat that never had a message what it is started with now.
func RestartChat(ctx context.Context, tx *Tx, chat Chat) error {
	update := db.RestartChatParams{ID: chat.ID, Title: chat.Title, Folder: chat.Folder, ProjectFolder: chat.Project, Thinking: string(chat.Thinking)}
	if chat.Model != nil {
		update.Provider, update.Model = chat.Model.Provider, chat.Model.ID
	}
	if chat.Tools != nil {
		encoded, _ := json.Marshal(chat.Tools)
		update.Tools = string(encoded)
	}
	tx.recount = true
	tx.touch(chat.ID)
	return tx.write.RestartChat(ctx, update)
}

// HoldsMore says a chat has a message it gave back, or a child.
func HoldsMore(ctx context.Context, from Reader, chat id.Chat) (bool, error) {
	return from.queries().HoldsMore(ctx, chat)
}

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

	if insert.Parent == nil {
		tx.recount = true
	}

	tx.touch(chat.ID)
	return nil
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

func SetReported(ctx context.Context, tx *Tx, chat id.Chat) error {
	return tx.write.SetReported(ctx, chat)
}

func SetParent(ctx context.Context, tx *Tx, chat id.Chat, parent Parent) error {
	tx.touch(chat)
	return tx.write.SetParent(ctx, db.SetParentParams{ID: chat, ParentRun: &parent.Run, ParentCall: parent.Call, Background: parent.Background, Reported: parent.Reported})
}

func SetChatModel(ctx context.Context, tx *Tx, chat id.Chat, model Model) error {
	tx.touch(chat)
	return tx.write.SetChatModel(ctx, db.SetChatModelParams{ID: chat, Provider: model.Provider, Model: model.ID})
}

func SetChatThinking(ctx context.Context, tx *Tx, chat id.Chat, thinking Thinking) error {
	tx.touch(chat)
	return tx.write.SetChatThinking(ctx, db.SetChatThinkingParams{ID: chat, Thinking: string(thinking)})
}

// folderCounts holds what ChatsByFolder last counted, until a write with
// recount set, which adds, removes, archives, restores or restarts a chat,
// commits. No other write changes a chat's folder, project or parent.
type folderCounts struct {
	mu     sync.Mutex
	counts map[string]int
	// epoch counts those commits. Counts read while it moved may be from before
	// the commit, so they aren't held.
	epoch uint64
}

func (f *folderCounts) forget() {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.counts = nil
	f.epoch++
}

// ChatsByFolder counts the chats of each folder that aren't archived.
func (s *Store) ChatsByFolder(ctx context.Context) (map[string]int, error) {
	s.folders.mu.Lock()
	held, epoch := maps.Clone(s.folders.counts), s.folders.epoch
	s.folders.mu.Unlock()
	if held != nil {
		return held, nil
	}

	rows, err := s.read.ChatsByFolder(ctx)
	if err != nil {
		return nil, err
	}

	counts := make(map[string]int, len(rows))
	for _, row := range rows {
		counts[row.Project] = int(row.Chats)
	}

	s.folders.mu.Lock()
	defer s.folders.mu.Unlock()
	if s.folders.epoch == epoch {
		s.folders.counts = maps.Clone(counts)
	}

	return counts, nil
}

type Default struct {
	Model    *Model   `json:"model,omitzero"`
	Thinking Thinking `json:"thinking,omitzero"`
}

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

func GetDefault(ctx context.Context, from Reader) (Default, error) {
	return Setting[Default](ctx, from, defaultSetting)
}

func PutDefault(ctx context.Context, tx *Tx, chosen Default) error {
	return PutSetting(ctx, tx, defaultSetting, chosen)
}

func GetListings(ctx context.Context, from Reader) ([]Listing, error) {
	return Setting[[]Listing](ctx, from, listingsSetting)
}

func PutListings(ctx context.Context, tx *Tx, listings []Listing) error {
	return PutSetting(ctx, tx, listingsSetting, listings)
}

func GetDisabled(ctx context.Context, from Reader) ([]string, error) {
	return Setting[[]string](ctx, from, disabledSetting)
}

func PutDisabled(ctx context.Context, tx *Tx, disabled []string) error {
	return PutSetting(ctx, tx, disabledSetting, disabled)
}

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

func PutSetting(ctx context.Context, tx *Tx, name string, value any) error {
	encoded, err := json.Marshal(value)
	if err != nil {
		return err
	}

	return tx.write.PutSetting(ctx, db.PutSettingParams{Name: name, Value: string(encoded)})
}

func PinChat(ctx context.Context, tx *Tx, chat id.Chat, pinned *bool) error {
	tx.touch(chat)
	return tx.write.PinChat(ctx, db.PinChatParams{ID: chat, Pinned: *pinned})
}

func RenameChat(ctx context.Context, tx *Tx, chat id.Chat, title string) error {
	tx.touch(chat)
	return tx.write.RenameChat(ctx, db.RenameChatParams{ID: chat, Title: title})
}

func MoveHead(ctx context.Context, tx *Tx, chat id.Chat, head id.Entry) error {
	sequence := tx.grow(chat)
	tx.touching(chat).stamped = true

	return tx.write.MoveHead(ctx, db.MoveHeadParams{ID: chat, Head: &head, Sequence: sequence, UpdatedAt: tx.now})
}

// DropLast takes the entry at a chat's head, which holds nothing after it, out
// of the chat, whose head is then the entry's parent.
func DropLast(ctx context.Context, tx *Tx, chat id.Chat, entry, parent id.Entry) error {
	sequence := tx.touch(chat)
	tx.touching(chat).stamped = true
	if err := tx.write.MoveHead(ctx, db.MoveHeadParams{ID: chat, Head: &parent, Sequence: sequence, UpdatedAt: tx.now}); err != nil {
		return err
	}
	tx.outlines.from.cutting(chat)
	return tx.write.DeleteEntry(ctx, entry)
}

func SetHeld(ctx context.Context, tx *Tx, chat id.Chat, held bool) error {
	tx.touch(chat)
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

func toolsFrom(raw string) ([]string, error) {
	if raw == "" {
		return nil, nil
	}
	tools := []string{}
	err := json.Unmarshal([]byte(raw), &tools)
	return tools, err
}

// Origin is where a chat came from: the chat it was started from, unless the
// owner started it, and what names it.
type Origin struct {
	ID      id.Chat
	Parent  *id.Chat
	Title   string
	Folder  string
	Project string
}

// Origins reads where each of the chats came from, leaving out deleted ones.
func Origins(ctx context.Context, from Reader, chats []id.Chat) ([]Origin, error) {
	origins := make([]Origin, 0, len(chats))
	err := inBatches(chats, func(batch []id.Chat) error {
		rows, err := from.queries().Origins(ctx, batch)
		for _, row := range rows {
			origins = append(origins, Origin{ID: row.ID, Parent: row.Parent, Title: row.Title, Folder: row.Folder, Project: row.ProjectFolder})
		}
		return err
	})
	return origins, err
}

func timestamp(at time.Time) string {
	return at.UTC().Format(time.RFC3339Nano)
}

func BusyFolders(ctx context.Context, from Reader) ([]string, error) {
	return from.queries().BusyFolders(ctx)
}
