package chats_test

import (
	"context"
	"encoding/json/jsontext"
	"encoding/json/v2"
	"errors"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"uuid"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/chats"
	"github.com/interfaces-lab/nyte/server/store"
)

var (
	owner  = api.Owner{Transport: api.TransportUnix}
	engine = api.Engine{}
)

type params = map[string]any

type part struct {
	Type string `json:"type"`
	Text string `json:"text"`
	ID   string `json:"id"`
	Name string `json:"name"`
}

type message struct {
	Role    string `json:"role"`
	Parts   []part `json:"parts"`
	Call    string `json:"call"`
	Name    string `json:"name"`
	Outcome string `json:"outcome"`
}

type entry struct {
	ID      string  `json:"id"`
	Number  int     `json:"number"`
	Parent  string  `json:"parent"`
	Run     string  `json:"run"`
	Message message `json:"message"`
}

type run struct {
	ID     string `json:"id"`
	Input  string `json:"input"`
	Tip    string `json:"tip"`
	Status string `json:"status"`
	Error  string `json:"error"`
}

type waiting struct {
	ID       string `json:"id"`
	Kind     string `json:"kind"`
	Delivery string `json:"delivery"`
	Text     string `json:"text"`
	Target   string `json:"target"`
}

type summary struct {
	Run     *run `json:"run"`
	Waiting int  `json:"waiting"`
	Held    bool `json:"held"`
}

type delivered struct {
	Item   string `json:"item"`
	Entry  *entry `json:"entry"`
	Run    *run   `json:"run"`
	Cursor string `json:"cursor"`
}

type frame struct {
	Cursor   string     `json:"cursor"`
	Snapshot bool       `json:"snapshot"`
	Entries  []entry    `json:"entries"`
	Runs     []run      `json:"runs"`
	Head     string     `json:"head"`
	Inbox    *[]waiting `json:"inbox"`
	Held     bool       `json:"held"`
}

type claimed struct {
	Run     run     `json:"run"`
	History []entry `json:"history"`
}

type ended struct {
	Run *run `json:"run"`
}

type server struct {
	t     *testing.T
	api   *api.Registry
	close func()
}

type outcome[R any] struct {
	result R
	err    error
}

type stream[E, R any] struct {
	events chan E
	done   chan outcome[R]
	cancel context.CancelFunc
	abort  context.CancelCauseFunc
}

type claim struct {
	*stream[claimed, ended]
	claimed
}

func serve(t *testing.T, database string) *server {
	t.Helper()

	records, err := store.Open(t.Context(), database)
	if err != nil {
		t.Fatal(err)
	}

	conversations := chats.New(records)

	if err = conversations.Recover(t.Context()); err != nil {
		t.Fatal(err)
	}

	registry, err := api.NewRegistry(conversations.Methods()...)
	if err != nil {
		t.Fatal(err)
	}

	s := &server{t: t, api: registry, close: func() { _ = records.Close() }}

	t.Cleanup(func() { s.close() })

	return s
}

func start(t *testing.T) *server {
	t.Helper()

	return serve(t, filepath.Join(t.TempDir(), "nyte.db"))
}

func raw(s *server, caller api.Caller, method string, input params) (jsontext.Value, *api.Error) {
	s.t.Helper()

	encoded, err := json.Marshal(input)
	if err != nil {
		s.t.Fatal(err)
	}

	result, err := s.api.Call(context.Background(), caller, method, encoded, func(jsontext.Value) error { return nil })
	if err == nil {
		return result, nil
	}

	refused, ok := errors.AsType[*api.Error](err)
	if !ok {
		s.t.Fatalf("%s failed outside the API's errors: %v", method, err)
	}

	return nil, refused
}

func ask[R any](s *server, caller api.Caller, method string, input params) R {
	s.t.Helper()

	result, refused := raw(s, caller, method, input)
	if refused != nil {
		s.t.Fatalf("%s was refused: %s: %s", method, refused.Code, refused.Message)
	}

	var decoded R

	if err := json.Unmarshal(result, &decoded); err != nil {
		s.t.Fatalf("%s answered %s: %v", method, result, err)
	}

	return decoded
}

func refusal(s *server, caller api.Caller, method string, input params) *api.Error {
	s.t.Helper()

	result, refused := raw(s, caller, method, input)
	if refused == nil {
		s.t.Fatalf("%s wasn't refused; it answered %s", method, result)
	}

	return refused
}

func open[E, R any](s *server, caller api.Caller, method string, input params) *stream[E, R] {
	s.t.Helper()

	encoded, err := json.Marshal(input)
	if err != nil {
		s.t.Fatal(err)
	}

	ctx, abort := context.WithCancelCause(context.Background())
	cancel := func() { abort(nil) }
	opened := &stream[E, R]{events: make(chan E), done: make(chan outcome[R], 1), cancel: cancel, abort: abort}

	go func() {
		var answer outcome[R]

		result, err := s.api.Call(ctx, caller, method, encoded, func(event jsontext.Value) error {
			var decoded E

			if err := json.Unmarshal(event, &decoded); err != nil {
				return err
			}

			select {
			case opened.events <- decoded:
				return nil
			case <-ctx.Done():
				return ctx.Err()
			}
		})
		if err == nil {
			err = json.Unmarshal(result, &answer.result)
		}

		answer.err = err
		opened.done <- answer
	}()

	s.t.Cleanup(func() {
		cancel()
		<-opened.done
	})

	return opened
}

func (o *stream[E, R]) next(t *testing.T) E {
	t.Helper()

	select {
	case event := <-o.events:
		return event
	case answer := <-o.done:
		o.done <- answer
		t.Fatalf("the call ended before its next event: %+v, %v", answer.result, answer.err)

		var none E

		return none
	}
}

func (o *stream[E, R]) end(t *testing.T) (R, *api.Error) {
	t.Helper()

	answer := <-o.done
	o.done <- answer

	if answer.err == nil {
		return answer.result, nil
	}

	refused, ok := errors.AsType[*api.Error](answer.err)
	if !ok {
		t.Fatalf("the call failed outside the API's errors: %v", answer.err)
	}

	return answer.result, refused
}

func request() string {
	return "request_" + uuid.NewV7().String()
}

func (s *server) create() string {
	s.t.Helper()

	return ask[struct {
		Chat struct {
			ID string `json:"id"`
		} `json:"chat"`
	}](s, owner, "chats.create", params{"request": request()}).Chat.ID
}

func (s *server) send(chat, text, delivery string) delivered {
	s.t.Helper()

	return ask[delivered](s, owner, "chats.send", params{"chat": chat, "request": request(), "text": text, "delivery": delivery})
}

func (s *server) snapshot(chat string) frame {
	s.t.Helper()

	watching := open[frame, struct{}](s, owner, "chats.watch", params{"chat": chat})
	defer watching.cancel()

	return watching.next(s.t)
}

func (s *server) claim() *claim {
	s.t.Helper()

	// Without wait, a test whose run never got queued fails here with a
	// message, where a waiting claim would hang until the test timed out.
	holding := open[claimed, ended](s, engine, "runs.claim", params{})

	return &claim{stream: holding, claimed: holding.next(s.t)}
}

func (s *server) reply(held *claim, text string) entry {
	s.t.Helper()

	return ask[struct {
		Entry entry `json:"entry"`
	}](s, engine, "runs.append", params{"run": held.Run.ID, "request": request(), "parts": said(text)}).Entry
}

func (s *server) finish(held *claim, failure string) run {
	s.t.Helper()

	input := params{"run": held.Run.ID}

	if failure != "" {
		input["error"] = failure
	}

	finished := ask[struct {
		Run run `json:"run"`
	}](s, engine, "runs.finish", input).Run

	ended, refused := held.end(s.t)
	if refused != nil || ended.Run == nil {
		s.t.Fatalf("the claim didn't answer with the ended run: %+v, %v", ended, refused)
	}

	if finished != *ended.Run || finished.ID != held.Run.ID {
		s.t.Fatalf("runs.finish answered %+v and the claim %+v; want the same ended run", finished, *ended.Run)
	}

	return finished
}

func said(text string) []params {
	return []params{{"type": "text", "text": text}}
}

func called(id, name string) params {
	return params{"type": "tool_call", "id": id, "name": name, "input": params{"path": "a.txt"}}
}

func (m message) text() string {
	var said []string

	for _, p := range m.Parts {
		if p.Type == "tool_call" {
			said = append(said, "call "+p.ID+" "+p.Name)

			continue
		}

		said = append(said, p.Text)
	}

	return strings.Join(said, " + ")
}

func find(t *testing.T, entries []entry, text string) entry {
	t.Helper()

	at := slices.IndexFunc(entries, func(e entry) bool { return e.Message.text() == text })
	if at < 0 {
		t.Fatalf("no entry says %q", text)
	}

	return entries[at]
}

func turns(seen frame) []string {
	described := make([]string, len(seen.Runs))

	for i, r := range seen.Runs {
		var said []string

		for _, e := range seen.Entries {
			if e.Run == r.ID && e.Message.Role == "user" {
				said = append(said, e.Message.text())
			}
		}

		described[i] = r.Status + ": " + strings.Join(said, ", ")
	}

	return described
}

func texts(items []waiting) []string {
	said := make([]string, len(items))

	for i, item := range items {
		said[i] = item.Text
	}

	return said
}
