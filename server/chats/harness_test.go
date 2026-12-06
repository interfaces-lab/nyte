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
	"github.com/interfaces-lab/nyte/server/id"
	"github.com/interfaces-lab/nyte/server/store"
)

var (
	owner   = api.Owner{}
	engine  = api.Engine{}
	another = api.Engine{Connection: 7}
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
	From    string `json:"from"`
}

type entry struct {
	ID       string  `json:"id"`
	Number   int     `json:"number"`
	Parent   string  `json:"parent"`
	Run      string  `json:"run"`
	Message  message `json:"message"`
	Snapshot string  `json:"after"`
}

type run struct {
	ID      string `json:"id"`
	Chat    string `json:"chat"`
	Input   string `json:"input"`
	Status  string `json:"status"`
	Error   string `json:"error"`
	EndedAt string `json:"ended_at"`
	Before  string `json:"before"`
	After   string `json:"after"`
	Partial bool   `json:"partial"`
}

type chat struct {
	ID     string `json:"id"`
	Title  string `json:"title"`
	Folder string `json:"folder"`
	Head   string `json:"head"`
	Held   bool   `json:"held"`
	Parent *link  `json:"parent"`
}

// link is where a delegated chat came from.
type link struct {
	Chat       string `json:"chat"`
	Run        string `json:"run"`
	Call       string `json:"call"`
	Background bool   `json:"background"`
}

type item struct {
	ID       string `json:"id"`
	Delivery string `json:"delivery"`
	Text     string `json:"text"`
	From     string `json:"from"`
}

type question struct {
	ID      string   `json:"id"`
	Run     string   `json:"run"`
	Call    string   `json:"call"`
	Text    string   `json:"text"`
	Options []option `json:"options"`
}

type option struct {
	ID    string `json:"id"`
	Label string `json:"label"`
}

type answer struct {
	Option string `json:"option"`
	Text   string `json:"text"`
}

// change is an event of chats.watch, and what chats.read answers. Entries
// are only in a chat's whole tree, which read holds.
type change struct {
	Cursor    string     `json:"cursor"`
	Snapshot  bool       `json:"snapshot"`
	Chat      chat       `json:"chat"`
	Head      string     `json:"head"`
	Turns     []turn     `json:"turns"`
	Earlier   string     `json:"earlier"`
	Waiting   int        `json:"waiting"`
	Asking    int        `json:"asking"`
	Entries   []entry    `json:"entries"`
	Runs      []run      `json:"runs"`
	Inbox     []item     `json:"inbox"`
	Questions []question `json:"questions"`
	Live      *live      `json:"live"`
}

// workChange is an event of chats.watch_work, and what chats.work answers.
type workChange struct {
	Cursor   string `json:"cursor"`
	Snapshot bool   `json:"snapshot"`
	Head     string `json:"head"`
	Steps    []step `json:"steps"`
	Earlier  string `json:"earlier"`
	Live     *live  `json:"live"`
}

// step is a step of a turn's work.
type step struct {
	Key     string `json:"key"`
	Entry   string `json:"entry"`
	Kind    string `json:"kind"`
	Text    string `json:"text"`
	Clipped int    `json:"clipped"`
	Name    string `json:"name"`
	Label   string `json:"label"`
	Result  string `json:"result"`
	Outcome string `json:"outcome"`
}

// turn is a turn as chats.watch sends it.
type turn struct {
	ID      string `json:"id"`
	Run     string `json:"run"`
	From    string `json:"from"`
	Text    string `json:"text"`
	Clipped int    `json:"clipped"`
	Branch  *struct {
		Index int `json:"index"`
		Count int `json:"count"`
	} `json:"branch"`
	Work struct {
		Steps     int    `json:"steps"`
		Calls     int    `json:"calls"`
		Failed    int    `json:"failed"`
		Last      string `json:"last"`
		Compacted bool   `json:"compacted"`
	} `json:"work"`
	Answer *struct {
		ID      string `json:"id"`
		Text    string `json:"text"`
		Clipped int    `json:"clipped"`
	} `json:"answer"`
}

type live struct {
	Run   string     `json:"run"`
	Whole bool       `json:"whole"`
	Items []liveItem `json:"items"`
}

type liveItem struct {
	ID     string `json:"id"`
	Kind   string `json:"kind"`
	Offset int    `json:"offset"`
	Text   string `json:"text"`
	Fresh  bool   `json:"fresh"`
}

// listChange is an event of chats.watch_list, and what chats.list answers.
type listChange struct {
	Cursor   string `json:"cursor"`
	Snapshot bool   `json:"snapshot"`
	Chats    []row  `json:"chats"`
	More     bool   `json:"more"`
}

// row is a chat as a list shows it.
type row struct {
	ID       string `json:"id"`
	Title    string `json:"title"`
	Folder   string `json:"folder"`
	Parent   string `json:"parent"`
	Sequence string `json:"sequence"`
	Status   string `json:"status"`
	Waiting  int    `json:"waiting"`
	Asking   int    `json:"asking"`
}

type claimed struct {
	Run     run     `json:"run"`
	Chat    chat    `json:"chat"`
	History []entry `json:"history"`
}

type ended struct {
	Run *run `json:"run"`
}

type written struct {
	Cursor string `json:"cursor"`
}

type server struct {
	t     *testing.T
	api   *api.Registry
	chats *chats.Chats
	close func()
}

type outcome[R any] struct {
	result  R
	refused *api.Error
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

func serve(t *testing.T, database string, folders chats.Folders) *server {
	t.Helper()

	records, err := store.Open(t.Context(), database)
	if err != nil {
		t.Fatal(err)
	}

	conversations := chats.New(records, folders, "test", nil, nil)

	if err = conversations.Recover(t.Context()); err != nil {
		t.Fatal(err)
	}

	s := &server{t: t, api: api.NewRegistry(conversations.Methods()...), chats: conversations, close: func() { _ = records.Close() }}

	t.Cleanup(func() { s.close() })

	return s
}

func start(t *testing.T) *server {
	t.Helper()

	return serve(t, filepath.Join(t.TempDir(), "nyte.db"), nil)
}

func raw(s *server, caller api.Caller, method string, input params) (jsontext.Value, *api.Error) {
	s.t.Helper()

	encoded, err := json.Marshal(input)
	if err != nil {
		s.t.Fatal(err)
	}

	return s.api.Call(context.Background(), caller, method, encoded, func(jsontext.Value) error { return nil })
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

		result, refused := s.api.Call(ctx, caller, method, encoded, func(event jsontext.Value) error {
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
		if refused == nil {
			if err := json.Unmarshal(result, &answer.result); err != nil {
				s.t.Errorf("%s answered %s: %v", method, result, err)
			}
		}

		answer.refused = refused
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
		t.Fatalf("the call ended before its next event: %+v, %v", answer.result, answer.refused)

		var none E

		return none
	}
}

// until skips events until one satisfies want, and returns it.
func (o *stream[E, R]) until(t *testing.T, want func(E) bool) E {
	t.Helper()

	for {
		if event := o.next(t); want(event) {
			return event
		}
	}
}

func (o *stream[E, R]) end(t *testing.T) (R, *api.Error) {
	t.Helper()

	answer := <-o.done
	o.done <- answer

	return answer.result, answer.refused
}

func newID(kind string) string {
	return kind + "_" + uuid.NewV7().String()
}

func (s *server) create() string {
	s.t.Helper()

	made := newID("chat")
	ask[written](s, owner, "chats.create", params{"id": made})

	return made
}

// sent is a message chats.send took: its ID and the cursor after it.
type sent struct {
	ID     string
	Cursor string
}

func (s *server) send(chat, text, delivery string) sent {
	s.t.Helper()

	message := newID("entry")
	answer := ask[written](s, owner, "chats.send", params{"chat": chat, "id": message, "text": text, "delivery": delivery})

	return sent{ID: message, Cursor: answer.Cursor}
}

// read is the chat's whole tree, to check what it holds. What a client is
// sent is what chats.read answers.
func (s *server) read(chat string) change {
	s.t.Helper()

	var named id.Chat

	if err := named.UnmarshalText([]byte(chat)); err != nil {
		s.t.Fatal(err)
	}

	whole, err := s.chats.History(context.Background(), named)
	if err != nil {
		s.t.Fatalf("chat %s: %v", chat, err)
	}

	var read change

	if err := json.Unmarshal(whole, &read); err != nil {
		s.t.Fatal(err)
	}

	return read
}

func (s *server) watch(chat string) *stream[change, struct{}] {
	s.t.Helper()

	return open[change, struct{}](s, owner, "chats.watch", params{"chat": chat})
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
	}](s, engine, "runs.append", params{"run": held.Run.ID, "id": newID("entry"), "parts": said(text)}).Entry
}

func (s *server) progress(held *claim, item, kind, text string) {
	s.t.Helper()

	ask[struct{}](s, engine, "runs.progress", params{"run": held.Run.ID, "item": item, "kind": kind, "text": text})
}

// finish ends the run with runs.finish and checks that the claim answered
// with it.
func (s *server) finish(held *claim, failure string) run {
	s.t.Helper()

	input := params{"run": held.Run.ID}

	if failure != "" {
		input["error"] = failure
	}

	finished := ask[struct {
		Run run `json:"run"`
	}](s, engine, "runs.finish", input).Run

	answer, refused := held.end(s.t)
	if refused != nil || answer.Run == nil || answer.Run.ID != held.Run.ID {
		s.t.Fatalf("the claim didn't answer with its run: %+v, %v", answer, refused)
	}

	return finished
}

// starts begins one of the run's tool calls as the broker does.
func (s *server) starts(held *claim, call string) (*chats.ToolCall, *api.Error) {
	s.t.Helper()

	var running id.Run

	if err := running.UnmarshalText([]byte(held.Run.ID)); err != nil {
		s.t.Fatal(err)
	}

	started, err := s.chats.StartCall(context.Background(), engine, running, call)
	if err == nil {
		return started, nil
	}

	refused, ok := errors.AsType[*api.Error](err)
	if !ok {
		s.t.Fatalf("StartCall failed: %v", err)
	}

	return nil, refused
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

// line describes an entry as a test expects to read it.
func (e entry) line() string {
	if e.Message.Role == "tool" {
		return "tool " + e.Message.Call + " " + e.Message.Name + " " + e.Message.Outcome + ": " + e.Message.text()
	}

	return e.Message.Role + ": " + e.Message.text()
}

func find(t *testing.T, entries []entry, text string) entry {
	t.Helper()

	at := slices.IndexFunc(entries, func(e entry) bool { return e.Message.text() == text })
	if at < 0 {
		t.Fatalf("no entry says %q", text)
	}

	return entries[at]
}

// transcript is the path from a root to the chat's head, one line per entry.
func transcript(t *testing.T, seen change) []string {
	t.Helper()

	byID := map[string]entry{}

	for _, e := range seen.Entries {
		byID[e.ID] = e
	}

	var lines []string

	for at := seen.Chat.Head; at != ""; at = byID[at].Parent {
		if _, ok := byID[at]; !ok {
			t.Fatalf("entry %s is on the transcript but wasn't sent", at)
		}

		lines = append(lines, byID[at].line())
	}

	slices.Reverse(lines)

	return lines
}

// turns describes each run as its status and the user messages it was given.
func turns(seen change) []string {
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

func texts(items []item) []string {
	said := make([]string, len(items))

	for i, waiting := range items {
		said[i] = waiting.Text
	}

	return said
}
