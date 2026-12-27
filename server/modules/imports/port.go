package imports

import (
	"cmp"
	"context"
	"database/sql"
	"encoding/json/jsontext"
	"encoding/json/v2"
	"errors"
	"fmt"
	"io/fs"
	"log/slog"
	"net/url"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"
	"unicode/utf8"
	"uuid"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/chats"
	"github.com/interfaces-lab/nyte/server/internal/id"
	"github.com/interfaces-lab/nyte/server/store"
)

const (
	// oldNyte names the chats of Nyte 0.3 and before to ChatOf.
	oldNyte = "nyte"

	ported = "imports/nyte-0.3"

	porting = 4
)

// The old store keeps each record as a JSON object under the hash of its
// content, and names the current ones with refs. A chat's messages are commits,
// each naming the one before it, and what an agent said or called is a part a
// commit names.
const (
	oldChats = `SELECT session_index.session, chat.body, workspace.body
FROM session_index
JOIN refs ON refs.name = 'sessions/' || session_index.session
JOIN objects AS chat ON chat.id = refs.target
JOIN refs AS place ON place.name = 'workspaces/' || (chat.body ->> '$.body.workspace')
JOIN objects AS workspace ON workspace.id = place.target
WHERE session_index.parent IS NULL
ORDER BY session_index.sort_at DESC`

	oldCommits = `WITH RECURSIVE path(body, depth) AS (
	SELECT objects.body, 0 FROM refs JOIN objects ON objects.id = refs.target WHERE refs.name = 'sessions/' || ?1 || '/heads/main'
	UNION ALL
	SELECT objects.body, path.depth + 1 FROM path JOIN objects ON objects.id = path.body ->> '$.body.parent'
)
SELECT path.body, coalesce(part.body, '{}')
FROM path
LEFT JOIN refs ON refs.name = 'sessions/' || ?1 || '/parts/' || (path.body ->> '$.body.body.part')
LEFT JOIN objects AS part ON part.id = refs.target
ORDER BY path.depth DESC`
)

type (
	// record is how the old store wraps what it keeps.
	record[T any] struct {
		Body T `json:"body"`
	}
	oldChat struct {
		id       string
		folder   string
		Name     string `json:"name"`
		Pinned   bool   `json:"pinned"`
		Archived bool   `json:"archived"`
		Heads    []struct {
			Name     string `json:"name"`
			Selected struct {
				Model    store.Model    `json:"model"`
				Thinking store.Thinking `json:"thinking"`
			} `json:"selected"`
		} `json:"heads"`
	}
	oldCommit struct {
		At   int64  `json:"at"`
		Run  string `json:"run"`
		Body struct {
			Kind    string         `json:"kind"`
			Content jsontext.Value `json:"content"`
			Source  struct {
				Kind string `json:"kind"`
			} `json:"source"`
		} `json:"body"`
	}
	oldPart struct {
		ID    string `json:"id"`
		Kind  string `json:"partKind"`
		State struct {
			Markdown string         `json:"markdown"`
			Summary  string         `json:"summary"`
			Call     string         `json:"call"`
			Name     string         `json:"name"`
			Args     jsontext.Value `json:"args"`
			Outcome  struct {
				Kind    string         `json:"kind"`
				Content []oldContent   `json:"content"`
				Output  jsontext.Value `json:"output"`
				Message string         `json:"message"`
				Reason  string         `json:"reason"`
			} `json:"outcome"`
		} `json:"state"`
	}
	// oldContent is a part of an owner's message or of a tool's result.
	oldContent struct {
		Kind string `json:"kind"`
		Text string `json:"text"`
		Blob string `json:"blob"`
		Mime string `json:"mime"`
		Name string `json:"name"`
		Path string `json:"path"`
	}
	step struct {
		commit oldCommit
		part   oldPart
	}
)

// JavaScript writes half a surrogate pair where a text was cut inside one.
var lenient = jsontext.AllowInvalidUTF8(true)

// Port brings the chats of Nyte 0.3 and before into this server from path, the
// database that Nyte kept, which stays as it is. The chats last used come
// first. One that is here already or was deleted since is left alone, so a port
// that was cut off goes on where it was. Once every chat came over, Port does
// nothing.
func (i *Imports) Port(ctx context.Context, path string, log *slog.Logger) error {
	if _, err := os.Stat(path); errors.Is(err, fs.ErrNotExist) {
		return nil
	}
	if _, done, err := store.GetBlob(ctx, i.opts.Store, ported); err != nil || done {
		return err
	}
	began := time.Now()
	old, err := sql.Open("sqlite", "file:"+(&url.URL{Path: path}).EscapedPath()+"?mode=ro&_pragma=query_only(1)&_pragma=busy_timeout(5000)")
	if err != nil {
		return err
	}
	defer old.Close()
	found, err := listOld(ctx, old)
	if err != nil {
		return err
	}

	var mu sync.Mutex
	var folders []string
	brought, failed := 0, 0
	next := make(chan oldChat)
	var wg sync.WaitGroup
	for range porting {
		wg.Go(func() {
			for chat := range next {
				err := i.port(ctx, old, chat)
				mu.Lock()
				if err != nil {
					failed++
					log.Warn("couldn't bring a chat over from the old Nyte", "chat", chat.id, "error", err)
				} else {
					brought++
					if info, err := os.Stat(chat.folder); err == nil && info.IsDir() && !chat.Archived && !slices.Contains(folders, chat.folder) {
						folders = append(folders, chat.folder)
					}
				}
				mu.Unlock()
			}
		})
	}
	for _, chat := range found {
		if ctx.Err() != nil {
			break
		}
		next <- chat
	}
	close(next)
	wg.Wait()
	if err := ctx.Err(); err != nil {
		return err
	}

	if err := i.opts.Workspaces.Include(ctx, folders); err != nil {
		return err
	}
	log.Info("brought over the chats of the old Nyte", "chats", brought, "failed", failed, "took", time.Since(began))
	if failed > 0 {
		return nil
	}
	return i.opts.Store.Write(ctx, func(tx *store.Tx) error {
		_, err := store.PutBlob(ctx, tx, ported, "{}")
		return err
	})
}

func listOld(ctx context.Context, old *sql.DB) ([]oldChat, error) {
	rows, err := old.QueryContext(ctx, oldChats)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var found []oldChat
	for rows.Next() {
		var session, body, place string
		if err := rows.Scan(&session, &body, &place); err != nil {
			return nil, err
		}
		var chat record[oldChat]
		var workspace record[struct {
			Target struct {
				Path string `json:"path"`
			} `json:"target"`
		}]
		if err := errors.Join(json.Unmarshal([]byte(body), &chat, lenient), json.Unmarshal([]byte(place), &workspace, lenient)); err != nil {
			return nil, fmt.Errorf("chat %s: %w", session, err)
		}
		chat.Body.id, chat.Body.folder = session, workspace.Body.Target.Path
		found = append(found, chat.Body)
	}
	return found, rows.Err()
}

func (i *Imports) port(ctx context.Context, old *sql.DB, from oldChat) (err error) {
	chat := ChatOf(oldNyte, from.id)
	if _, there, err := store.GetChat(ctx, i.opts.Store, chat); err != nil || there {
		return err
	}
	if deleted, err := store.Deleted(ctx, i.opts.Store, chat); err != nil || deleted {
		return err
	}
	steps, err := readOld(ctx, old, from.id)
	if err != nil {
		return err
	}
	kept := filepath.Join(i.opts.Attachments, chat.String())
	defer func() {
		if err != nil {
			_ = os.RemoveAll(kept)
		}
	}()
	said, err := transcribe(steps, func(file oldContent) (chats.Part, error) { return keep(ctx, old, kept, file) })
	if err != nil || len(said) == 0 {
		return err
	}

	made := chats.Imported{ID: chat, Title: from.Name, Folder: from.folder, Said: said}
	for _, head := range from.Heads {
		if head.Name == "main" && i.opts.Models.Check(head.Selected.Model) == nil {
			made.Model, made.Thinking = head.Selected.Model, head.Selected.Thinking
		}
	}
	if made.Title == "" {
		first := slices.IndexFunc(said, func(s chats.Said) bool { return s.Message.Role == chats.RoleUser })
		made.Title = shortTitle(said[max(first, 0)].Message.Parts[0].Text)
	}
	return i.opts.Chats.Import(ctx, made, func(tx *store.Tx, _ id.Entry) error {
		if from.Archived {
			return store.SetArchived(ctx, tx, chat, true)
		}
		return store.PinChat(ctx, tx, chat, &from.Pinned)
	})
}

func readOld(ctx context.Context, old *sql.DB, session string) ([]step, error) {
	rows, err := old.QueryContext(ctx, oldCommits, session)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var steps []step
	for rows.Next() {
		var commit, part sql.RawBytes
		if err := rows.Scan(&commit, &part); err != nil {
			return nil, err
		}
		var read record[oldCommit]
		var named record[oldPart]
		if err := json.Unmarshal(commit, &read, lenient); err != nil {
			return nil, err
		}
		// A plugin's part has a state of its own shape, and isn't brought over.
		if err := json.Unmarshal(part, &named, lenient); err != nil && slices.Contains([]string{"text", "thinking", "tool", "compaction", "branchSummary"}, named.Body.Kind) {
			return nil, err
		}
		steps = append(steps, step{read.Body, named.Body})
	}
	return steps, rows.Err()
}

// transcribe turns the commits of an old chat into messages. The old store has
// each text, thought and call of a response in a commit of its own, the call
// with its result, where a message here has the whole response and each result
// follows it.
func transcribe(steps []step, keep func(oldContent) (chats.Part, error)) ([]chats.Said, error) {
	calls := map[string]bool{}
	for _, s := range steps {
		if s.part.Kind == "tool" {
			calls[s.part.ID] = true
		}
	}

	var said, results []chats.Said
	var response chats.Said
	var run, turn string
	used := map[string]bool{}
	flush := func() {
		if len(response.Message.Parts) > 0 {
			said = append(append(said, response), results...)
		}
		response, results, turn = chats.Said{}, nil, ""
	}
	for _, s := range steps {
		at, state := time.UnixMilli(s.commit.At), s.part.State
		if s.commit.Run != run {
			flush()
			run = s.commit.Run
		}
		answer := func(part chats.Part) {
			response.At, response.Message.Role = at, chats.RoleAssistant
			response.Message.Parts = append(response.Message.Parts, part)
		}
		switch cmp.Or(s.part.Kind, s.commit.Body.Kind) {
		case "user":
			flush()
			parts, err := sent(s.commit.Body.Content, keep)
			if err != nil {
				return nil, err
			}
			if s.commit.Body.Source.Kind == "child" {
				parts = append([]chats.Part{{Type: chats.PartText, Text: "[Report from a subagent]"}}, parts...)
			}
			if len(parts) > 0 {
				said = append(said, chats.Said{At: at, Message: chats.Message{Role: chats.RoleUser, Parts: parts}})
			}
		case "compaction":
			flush()
			if state.Summary != "" {
				said = append(said, chats.Said{At: at, Message: chats.Message{Role: chats.RoleCompaction, Parts: []chats.Part{{Type: chats.PartText, Text: state.Summary}}}})
			}
		case "text", "thinking", "branchSummary":
			if len(results) > 0 {
				flush()
			}
			if state.Markdown == "" {
				continue
			}
			part := chats.Part{Type: chats.PartText, Text: state.Markdown}
			if s.part.Kind == "thinking" {
				part.Type = chats.PartThinking
			}
			answer(part)
		case "tool":
			if inside(s.part.ID, calls) {
				continue
			}
			// The call's ID is the run, which response of it made the call, and
			// the provider's own ID, which another response may use again.
			call, of := strings.TrimPrefix(state.Call, run+":"), ""
			if count, rest, counted := strings.Cut(call, ":"); counted {
				if _, err := strconv.Atoi(count); err == nil {
					call, of = rest, count
				}
			}
			if len(results) > 0 && of != turn {
				flush()
			}
			turn = of
			for n, own := 2, call; used[call]; n++ {
				call = fmt.Sprintf("%s_%d", own, n)
			}
			used[call] = true
			if state.Args.Kind() != '{' {
				state.Args = jsontext.Value("{}")
			}
			answer(chats.Part{Type: chats.PartToolCall, ID: call, Name: state.Name, Input: api.JSONObject(state.Args)})
			result := chats.Message{Role: chats.RoleTool, Call: call, Outcome: chats.OutcomeError}
			text := cmp.Or(state.Outcome.Message, state.Outcome.Reason)
			var texts []string
			switch state.Outcome.Kind {
			case "ok":
				result.Outcome = chats.OutcomeOK
				for _, content := range state.Outcome.Content {
					if content.Kind == "text" {
						texts = append(texts, content.Text)
						continue
					}
					file, err := keep(content)
					if err != nil {
						return nil, err
					}
					result.Parts = append(result.Parts, file)
				}
				text = strings.Join(texts, "\n")
				if len(state.Outcome.Content) == 0 && state.Outcome.Output.Kind() != 'n' {
					text = string(state.Outcome.Output)
				}
			case "stopped":
				result.Outcome = chats.OutcomeStopped
			case "interrupted":
				result.Outcome = chats.OutcomeUnknown
			}
			if text != "" {
				result.Parts = append([]chats.Part{{Type: chats.PartText, Text: text}}, result.Parts...)
			}
			results = append(results, chats.Said{At: at, Message: result})
		}
	}
	flush()
	return said, nil
}

// inside says whether a call was made by another of the calls, such as a script's.
func inside(call string, calls map[string]bool) bool {
	for at, r := range call {
		if r == ':' && calls[call[:at]] {
			return true
		}
	}
	return false
}

// sent reads an owner's message, a text or parts. A file or skill it mentions
// reads as its name in the text, and what was quoted as a paragraph.
func sent(content jsontext.Value, keep func(oldContent) (chats.Part, error)) ([]chats.Part, error) {
	var text string
	var parts []oldContent
	var files []chats.Part
	if content.Kind() == '"' {
		if err := json.Unmarshal(content, &text, lenient); err != nil {
			return nil, err
		}
	} else if err := json.Unmarshal(content, &parts, lenient); err != nil {
		return nil, err
	}
	for _, part := range parts {
		switch part.Kind {
		case "text":
			text += part.Text
		case "reference":
			text += "@" + part.Path
		case "skill":
			text += "/" + part.Name
		case "excerpt":
			text = strings.TrimLeft(text+"\n\n"+part.Text+"\n\n", "\n")
		case "file":
			file, err := keep(part)
			if err != nil {
				return nil, err
			}
			files = append(files, file)
		}
	}
	if text = strings.TrimSpace(text); text != "" {
		files = append([]chats.Part{{Type: chats.PartText, Text: text}}, files...)
	}
	return files, nil
}

// keep writes a file of an old chat to the folder of the new one's attachments.
func keep(ctx context.Context, old *sql.DB, folder string, file oldContent) (chats.Part, error) {
	var bytes []byte
	err := old.QueryRowContext(ctx, "SELECT bytes FROM objects WHERE id = ? AND bytes IS NOT NULL", file.Blob).Scan(&bytes)
	if errors.Is(err, sql.ErrNoRows) {
		return chats.Part{Type: chats.PartText, Text: fmt.Sprintf("[The file %s is no longer there.]", file.Name)}, nil
	}
	if err != nil {
		return chats.Part{}, err
	}
	name := filepath.Base(filepath.Clean("/" + file.Name))
	if name == "/" || !utf8.ValidString(name) {
		name = "file"
	}
	path := filepath.Join(folder, uuid.NewV7().String(), name)
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		return chats.Part{}, err
	}
	return chats.Part{Type: chats.PartFile, Path: path, Name: name, Mime: file.Mime, Size: int64(len(bytes))}, os.WriteFile(path, bytes, 0o600)
}
