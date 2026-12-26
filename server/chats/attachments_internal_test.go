package chats

import (
	"cmp"
	"context"
	"encoding/json/v2"
	"errors"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
	"time"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/internal/id"
	"github.com/interfaces-lab/nyte/server/internal/storetest"
	"github.com/interfaces-lab/nyte/server/store"
)

// The functions named Held are send, edit and editWaiting as they were when
// they described the files while they held the writer.
func (c *Chats) sendHeld(ctx context.Context, _ api.Owner, p sendParams) (api.None, error) {
	if p.Text == "" && len(p.Files) == 0 {
		return api.None{}, apiErr(api.CodeBadRequest, "chats.send: the message is empty; give text, files or both")
	}
	return c.write(ctx, func(tx *store.Tx) error {
		chat, err := requireChat(ctx, tx, p.Chat)
		if err != nil {
			return err
		}
		paths, err := resolvePaths(chat.Folder, p.Files)
		if err != nil {
			return err
		}
		if dup, err := resent(ctx, tx, p.Chat, p.ID, p.Text, paths); err != nil || dup {
			return err
		}
		files, err := describeFiles(paths)
		if err != nil {
			return err
		}
		if chat.Title == "" {
			title := p.Text
			if title == "" {
				title = files[0].Name
			}
			if err := store.RenameChat(ctx, tx, p.Chat, titleFrom(title)); err != nil {
				return err
			}
		}
		return enqueue(ctx, tx, chat, store.Item{ID: p.ID, Delivery: cmp.Or(p.Delivery, store.DeliverySteer), Text: p.Text, Files: files})
	})
}

func (c *Chats) editHeld(ctx context.Context, _ api.Owner, p editParams) (api.None, error) {
	if p.Text == "" && len(p.Files) == 0 {
		return api.None{}, apiErr(api.CodeBadRequest, "chats.edit: the message is empty; give text, files or both")
	}
	var paths []string
	var again, running bool
	var live store.Run
	if err := c.store.Read(ctx, func(from *store.Snapshot) error {
		chat, err := requireChat(ctx, from, p.Chat)
		if err != nil {
			return err
		}
		if paths, err = resolvePaths(chat.Folder, p.Files); err != nil {
			return err
		}
		if again, err = resent(ctx, from, p.Chat, p.ID, p.Text, paths); err != nil || again {
			return err
		}
		if _, err = editable(ctx, from, p); err != nil {
			return err
		}
		live, running, err = store.LiveRun(ctx, from, p.Chat)
		return err
	}); err != nil || again {
		return api.None{}, err
	}
	if _, err := describeFiles(paths); err != nil {
		return api.None{}, err
	}
	if running {
		if _, err := c.stop(ctx, live, stopOnTheWay); err != nil {
			return api.None{}, err
		}
	}
	return c.write(ctx, func(tx *store.Tx) error {
		if dup, err := resent(ctx, tx, p.Chat, p.ID, p.Text, paths); err != nil || dup {
			return err
		}
		target, err := editable(ctx, tx, p)
		if err != nil {
			return err
		}
		if err := requireIdle(ctx, tx, p.Chat, "edit a message"); err != nil {
			return err
		}
		files, err := describeFiles(paths)
		if err != nil {
			return err
		}
		return startRun(ctx, tx, p.Chat, target.Parent, []store.Item{{ID: p.ID, Text: p.Text, Files: files}})
	})
}

func (c *Chats) editWaitingHeld(ctx context.Context, _ api.Owner, p editWaitingParams) (api.None, error) {
	if p.Text == "" && len(p.Files) == 0 {
		return api.None{}, apiErr(api.CodeBadRequest, "inbox.edit: the message would be empty; give text, files or both")
	}
	return c.write(ctx, func(tx *store.Tx) error {
		chat, err := requireChat(ctx, tx, p.Chat)
		if err != nil {
			return err
		}
		paths, err := resolvePaths(chat.Folder, p.Files)
		if err != nil {
			return err
		}
		waiting, err := requireWaiting(ctx, tx, p.Chat, p.Item)
		if err != nil {
			return err
		}
		files, err := describeFiles(paths)
		if err != nil {
			return err
		}
		return store.EditWaiting(ctx, tx, p.Chat, store.Item{ID: p.Item, Delivery: cmp.Or(p.Delivery, waiting.Delivery), Text: p.Text, Files: files})
	})
}

func attach(paths ...string) []Attachment {
	files := make([]Attachment, len(paths))
	for i, path := range paths {
		files[i].Path = path
	}
	return files
}

func writeFile(tb testing.TB, path, content string) {
	tb.Helper()

	if err := os.WriteFile(path, []byte(content), 0o600); err != nil {
		tb.Fatal(err)
	}
}

func removeFile(tb testing.TB, path string) {
	tb.Helper()

	if err := os.Remove(path); err != nil {
		tb.Fatal(err)
	}
}

func openChats(tb testing.TB, made ...store.Chat) *Chats {
	tb.Helper()

	c := &Chats{store: storetest.Open(tb), working: map[id.Run]*working{}, workingChanged: make(chan struct{}), after: time.After}
	if err := c.store.Write(tb.Context(), func(tx *store.Tx) error {
		for _, chat := range made {
			if err := store.InsertChat(tb.Context(), tx, chat); err != nil {
				return err
			}
		}
		return nil
	}); err != nil {
		tb.Fatal(err)
	}
	return c
}

// kept is what a chat holds, without the run IDs and times each server makes.
func (c *Chats) kept(tb testing.TB, chat id.Chat) string {
	tb.Helper()

	var kept struct {
		Title   string
		Held    bool
		Head    *id.Entry
		Inbox   []store.Item
		Status  store.RunStatus
		Entries []Message
		Parents []*id.Entry
	}
	ctx := tb.Context()
	if err := c.store.Read(ctx, func(from *store.Snapshot) error {
		saved, err := requireChat(ctx, from, chat)
		if err != nil {
			return err
		}
		kept.Title, kept.Held, kept.Head = saved.Title, saved.Held, saved.Head
		if kept.Inbox, err = store.Inbox(ctx, from, chat); err != nil {
			return err
		}
		run, _, err := store.LatestRun(ctx, from, chat)
		if err != nil || saved.Head == nil {
			return err
		}
		kept.Status = run.Status
		path, err := store.Path[Message](ctx, from, chat, *saved.Head)
		for _, node := range path {
			kept.Entries, kept.Parents = append(kept.Entries, node.Body), append(kept.Parents, node.Parent)
		}
		return err
	}); err != nil {
		tb.Fatal(err)
	}
	text, err := json.Marshal(kept)
	if err != nil {
		tb.Fatal(err)
	}
	return string(text)
}

func TestFilesDescribedBeforeTheWriteAnswerAsThoseDescribedInIt(t *testing.T) {
	t.Parallel()

	folder, elsewhere := t.TempDir(), t.TempDir()
	note, page, empty, locked := filepath.Join(folder, "note.txt"), filepath.Join(elsewhere, "page.html"), filepath.Join(folder, "empty"), filepath.Join(folder, "locked.txt")
	writeFile(t, note, "look at this")
	writeFile(t, page, "<html><body>a page</body></html>")
	writeFile(t, empty, "")
	writeFile(t, locked, "secret")
	if err := os.Chmod(locked, 0); err != nil {
		t.Fatal(err)
	}

	chat, bare, unknown := id.NewChat(), id.NewChat(), id.NewChat()
	made := []store.Chat{{ID: chat, Folder: folder, CreatedAt: time.Now()}, {ID: bare, CreatedAt: time.Now()}}
	now, was := openChats(t, made...), openChats(t, made...)
	ctx, owner := t.Context(), api.Owner{}

	same := func(name string, want api.Code, got, before error) {
		t.Helper()

		if !reflect.DeepEqual(got, before) {
			t.Errorf("%s answers %v, and answered %v", name, got, before)
		}
		refused, _ := errors.AsType[*api.Error](got)
		if got != nil && refused == nil || refused != nil && refused.Code != want || got == nil && want != "" {
			t.Errorf("%s answers %v, want the code %q", name, got, want)
		}
		for _, of := range []id.Chat{chat, bare} {
			if got, before := now.kept(t, of), was.kept(t, of); got != before {
				t.Errorf("after %s the chat holds\n%s\nand held\n%s", name, got, before)
			}
		}
	}
	send := func(name string, want api.Code, p sendParams) id.Entry {
		t.Helper()

		p.ID = cmp.Or(p.ID, id.NewEntry())
		_, got := now.send(ctx, owner, p)
		_, before := was.sendHeld(ctx, owner, p)
		same(name, want, got, before)
		return p.ID
	}
	edit := func(name string, want api.Code, p editParams) id.Entry {
		t.Helper()

		p.ID = cmp.Or(p.ID, id.NewEntry())
		_, got := now.edit(ctx, owner, p)
		_, before := was.editHeld(ctx, owner, p)
		same(name, want, got, before)
		return p.ID
	}
	rewrite := func(name string, want api.Code, p editWaitingParams) {
		t.Helper()

		_, got := now.editWaiting(ctx, owner, p)
		_, before := was.editWaitingHeld(ctx, owner, p)
		same(name, want, got, before)
	}

	refusals := []struct {
		name  string
		code  api.Code
		files []Attachment
	}{
		{"a missing file", api.CodeNotFound, attach("gone.txt")},
		{"a file under a file", api.CodeBadRequest, attach("note.txt/inside")},
		{"a folder", api.CodeBadRequest, attach(folder)},
		{"a readable file, then a missing one", api.CodeNotFound, attach("note.txt", "gone.txt")},
		{"a missing file, then a folder", api.CodeNotFound, attach("gone.txt", folder)},
		{"no path", api.CodeBadRequest, attach("note.txt", "")},
	}
	if os.Geteuid() != 0 {
		refusals = append(refusals, struct {
			name  string
			code  api.Code
			files []Attachment
		}{"a file the server may not read", api.CodeBadRequest, attach("locked.txt")})
	}

	for _, r := range refusals {
		send("sending "+r.name, r.code, sendParams{Chat: chat, Text: "hello", Files: r.files})
		send("sending to no chat "+r.name, api.CodeNotFound, sendParams{Chat: unknown, Text: "hello", Files: r.files})
	}
	send("sending nothing", api.CodeBadRequest, sendParams{Chat: chat})
	send("a relative path in a chat with no folder", api.CodeBadRequest, sendParams{Chat: bare, Files: attach("note.txt")})
	send("a file alone, which names the chat", "", sendParams{Chat: bare, Files: attach(page)})

	first := send("relative, absolute, empty and repeated files", "", sendParams{Chat: chat, Text: "first", Files: attach("note.txt", page, "./empty", note)})
	waits := send("a file while a run is live", "", sendParams{Chat: chat, Text: "waits", Files: attach("note.txt"), Delivery: store.DeliveryQueue})
	withdrawn := send("a file to take back", "", sendParams{Chat: chat, Text: "never mind", Files: attach("note.txt")})
	for _, c := range []*Chats{now, was} {
		if _, err := c.removeFromInbox(ctx, owner, removeParams{Chat: chat, Item: withdrawn}); err != nil {
			t.Fatal(err)
		}
	}

	for _, r := range refusals {
		rewrite("rewriting with "+r.name, r.code, editWaitingParams{Chat: chat, Item: waits, Files: r.files})
		edit("editing with "+r.name, r.code, editParams{Chat: chat, Entry: first, Files: r.files})
	}
	missing := attach("gone.txt")
	rewrite("rewriting in no chat", api.CodeNotFound, editWaitingParams{Chat: unknown, Item: waits, Files: missing})
	rewrite("rewriting no message", api.CodeNotFound, editWaitingParams{Chat: chat, Item: id.NewEntry(), Files: missing})
	rewrite("rewriting a message in another chat", api.CodeNotFound, editWaitingParams{Chat: bare, Item: waits, Files: attach(page)})
	rewrite("rewriting a message that landed", api.CodeConflict, editWaitingParams{Chat: chat, Item: first, Files: missing})
	rewrite("rewriting to nothing", api.CodeBadRequest, editWaitingParams{Chat: chat, Item: waits})
	rewrite("rewriting without files", "", editWaitingParams{Chat: chat, Item: waits, Text: "text only", Delivery: store.DeliverySteer})
	rewrite("rewriting with a file", "", editWaitingParams{Chat: chat, Item: waits, Text: "waits", Files: attach("note.txt")})
	edit("editing no message", api.CodeNotFound, editParams{Chat: chat, Entry: waits, Files: missing})
	edit("editing in no chat", api.CodeNotFound, editParams{Chat: unknown, Entry: first, Files: missing})

	edited := edit("editing while a run is live", "", editParams{Chat: chat, Entry: first, Text: "changed", Files: attach("note.txt", page)})

	removeFile(t, note)
	removeFile(t, page)
	again := attach("note.txt", page, "./empty", note)
	send("resending a message that landed, its files gone", "", sendParams{Chat: chat, ID: first, Text: "first", Files: again})
	send("resending a message that waited, its file gone", "", sendParams{Chat: chat, ID: waits, Text: "waits", Files: attach("note.txt")})
	send("resending a message taken back, its file gone", "", sendParams{Chat: chat, ID: withdrawn, Text: "never mind", Files: attach("note.txt")})
	send("reusing an ID for other files, all gone", api.CodeConflict, sendParams{Chat: chat, ID: first, Text: "first", Files: attach("note.txt")})
	send("reusing an ID in another chat, its files gone", api.CodeConflict, sendParams{Chat: bare, ID: first, Text: "first", Files: attach(page)})
	edit("resending an edit, its files gone", "", editParams{Chat: chat, ID: edited, Entry: first, Text: "changed", Files: attach("note.txt", page)})
	edit("reusing an edit's ID, its files gone", api.CodeConflict, editParams{Chat: chat, ID: edited, Entry: first, Text: "other", Files: attach("note.txt", page)})
}

func TestNoFileIsTouchedWhileTheWriterIsHeld(t *testing.T) {
	t.Parallel()

	ctx, owner := t.Context(), api.Owner{}
	for _, asks := range []struct {
		name string
		ask  func(c *Chats, chat id.Chat, landed, waiting id.Entry, files []Attachment) error
	}{
		{"chats.send", func(c *Chats, chat id.Chat, _, _ id.Entry, files []Attachment) error {
			_, err := c.send(ctx, owner, sendParams{Chat: chat, ID: id.NewEntry(), Files: files})
			return err
		}},
		{"chats.edit", func(c *Chats, chat id.Chat, landed, _ id.Entry, files []Attachment) error {
			_, err := c.edit(ctx, owner, editParams{Chat: chat, ID: id.NewEntry(), Entry: landed, Files: files})
			return err
		}},
		{"inbox.edit", func(c *Chats, chat id.Chat, _, waiting id.Entry, files []Attachment) error {
			_, err := c.editWaiting(ctx, owner, editWaitingParams{Chat: chat, Item: waiting, Files: files})
			return err
		}},
	} {
		t.Run(asks.name, func(t *testing.T) {
			t.Parallel()

			chat, landed, waiting := id.NewChat(), id.NewEntry(), id.NewEntry()
			made := store.Chat{ID: chat, CreatedAt: time.Now()}
			c := openChats(t, made)
			if err := c.store.Write(ctx, func(tx *store.Tx) error {
				if err := enqueue(ctx, tx, made, store.Item{ID: landed, Text: "first"}); err != nil {
					return err
				}
				run, _, err := store.LiveRun(ctx, tx, chat)
				if err != nil {
					return err
				}
				if err := store.SetRunStatus(ctx, tx, run, store.RunCompleted, "", ""); err != nil {
					return err
				}
				return store.Enqueue(ctx, tx, chat, store.Item{ID: waiting, Delivery: store.DeliveryQueue, Text: "waits"})
			}); err != nil {
				t.Fatal(err)
			}

			path := filepath.Join(t.TempDir(), "note.txt")
			writeFile(t, path, "look at this")
			if err := storetest.Overtake(t, c.store, func() error { return asks.ask(c, chat, landed, waiting, attach(path)) }, func(*store.Tx) error {
				return os.Remove(path)
			}); err != nil {
				t.Errorf("%s with a file removed once its write was in line answered %v; it looked at the file while it held the writer", asks.name, err)
			}
		})
	}
}

func TestAWriteAheadDecidesOverWhatWasReadOfTheFiles(t *testing.T) {
	t.Parallel()

	ctx, owner := t.Context(), api.Owner{}
	path := filepath.Join(t.TempDir(), "note.txt")
	writeFile(t, path, "look at this")
	gone := filepath.Join(t.TempDir(), "gone.txt")

	message := id.NewEntry()
	sending := func(c *Chats, chat id.Chat, path string) error {
		_, err := c.send(ctx, owner, sendParams{Chat: chat, ID: message, Text: "look", Files: attach(path)})
		return err
	}
	rewriting := func(c *Chats, chat id.Chat, path string) error {
		_, err := c.editWaiting(ctx, owner, editWaitingParams{Chat: chat, Item: message, Files: attach(path)})
		return err
	}
	landing := func(text string) func(*store.Tx, store.Chat) error {
		return func(tx *store.Tx, chat store.Chat) error {
			return enqueue(ctx, tx, chat, store.Item{ID: message, Delivery: store.DeliverySteer, Text: text, Files: []store.File{{Path: gone, Name: "gone.txt"}}})
		}
	}
	deleting := func(tx *store.Tx, chat store.Chat) error { return store.DeleteChats(ctx, tx, []id.Chat{chat.ID}) }

	for _, race := range []struct {
		name    string
		waiting bool
		path    string
		ask     func(*Chats, id.Chat, string) error
		first   func(*store.Tx, store.Chat) error
		want    string
	}{
		{"a resend whose file has gone, once the message lands", false, gone, sending, landing("look"), ""},
		{"a send whose file has gone, once another message takes its ID", false, gone, sending, landing("other"), "is already used for something else"},
		{"a send, once the chat is deleted", false, path, sending, deleting, "doesn't exist"},
		{"a send whose file has gone, once nothing changes", false, gone, sending, func(*store.Tx, store.Chat) error { return nil }, "can't be read"},
		{"a rewrite whose file has gone, once the message lands", true, gone, rewriting, func(tx *store.Tx, chat store.Chat) error { return dispatch(ctx, tx, chat.ID) }, "has left the inbox"},
		{"a rewrite, once the message lands", true, path, rewriting, func(tx *store.Tx, chat store.Chat) error { return dispatch(ctx, tx, chat.ID) }, "has left the inbox"},
		{"a rewrite, once the chat is deleted", true, path, rewriting, deleting, "doesn't exist"},
	} {
		t.Run(race.name, func(t *testing.T) {
			t.Parallel()

			chat := store.Chat{ID: id.NewChat(), CreatedAt: time.Now()}
			c := openChats(t, chat)
			if race.waiting {
				if err := c.store.Write(ctx, func(tx *store.Tx) error {
					return store.Enqueue(ctx, tx, chat.ID, store.Item{ID: message, Delivery: store.DeliverySteer, Text: "waits"})
				}); err != nil {
					t.Fatal(err)
				}
			}

			err := storetest.Overtake(t, c.store, func() error { return race.ask(c, chat.ID, race.path) }, func(tx *store.Tx) error { return race.first(tx, chat) })
			if err != nil && (race.want == "" || !strings.Contains(err.Error(), race.want)) || err == nil && race.want != "" {
				t.Errorf("answered %v, want %q", err, race.want)
			}
		})
	}
}

func TestAResentMessageWaitsForNeitherItsFilesNorTheWriter(t *testing.T) {
	t.Parallel()

	chat := store.Chat{ID: id.NewChat(), CreatedAt: time.Now()}
	c := openChats(t, chat)
	path := filepath.Join(t.TempDir(), "note.txt")
	writeFile(t, path, "look at this")
	message := sendParams{Chat: chat.ID, ID: id.NewEntry(), Files: attach(path)}
	send := func() error {
		_, err := c.send(t.Context(), api.Owner{}, message)
		return err
	}
	if err := send(); err != nil {
		t.Fatal(err)
	}
	if err := storetest.Overtake(t, c.store, send, func(*store.Tx) error {
		t.Error("a resend went on to describe its files and wait for the writer")
		return nil
	}); err != nil {
		t.Errorf("a resend answered %v", err)
	}
}
