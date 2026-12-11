package chats_test

import (
	"slices"
	"strings"
	"testing"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/nytetest"
	"github.com/interfaces-lab/nyte/server/nytetest/enginetest"
	"github.com/interfaces-lab/nyte/server/nytetest/extensiontest"
)

// The benchmarks call the registry in-process as these callers.
var (
	owner  = api.Owner{}
	engine = api.Engine{}
)

type params = nytetest.Params

type claimed struct {
	Run struct {
		ID string `json:"id"`
	} `json:"run"`
}

func newID(kind string) string { return nytetest.NewID(kind) }

func said(text string) []params { return []params{enginetest.Text(text)} }

func called(id, name string) params {
	return enginetest.ToolCall(id, name, params{"path": "a.txt"})
}

const unknown = "No result was saved for this call before its run ended. The tool may or may not have run."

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
	ID      string `json:"id"`
	Status  string `json:"status"`
	Error   string `json:"error"`
	EndedAt string `json:"ended_at"`
	Before  string `json:"before"`
	After   string `json:"after"`
	Partial bool   `json:"partial"`
}

type item struct {
	ID       string `json:"id"`
	Delivery string `json:"delivery"`
	Text     string `json:"text"`
	From     string `json:"from"`
	Held     bool   `json:"held"`
}

type change struct {
	Chat struct {
		ID       string `json:"id"`
		Title    string `json:"title"`
		Folder   string `json:"folder"`
		Held     bool   `json:"held"`
		Archived bool   `json:"archived"`
	} `json:"chat"`
	Head       string   `json:"head"`
	Turns      []turn   `json:"turns"`
	Earlier    string   `json:"earlier"`
	Waiting    int      `json:"waiting"`
	WaitingIDs []string `json:"waiting_ids"`
	Runs       []run    `json:"runs"`
	Inbox      []item   `json:"inbox"`
	Live       *live    `json:"live"`
}

type turn struct {
	ID   string `json:"id"`
	Run  string `json:"run"`
	Text string `json:"text"`
	Work struct {
		Steps  int    `json:"steps"`
		Calls  int    `json:"calls"`
		Failed int    `json:"failed"`
		Last   string `json:"last"`
	} `json:"work"`
	Answer *struct {
		ID   string `json:"id"`
		Text string `json:"text"`
	} `json:"answer"`
}

type workChange struct {
	Steps []step `json:"steps"`
	Live  *live  `json:"live"`
}

type step struct {
	Key     string `json:"key"`
	Entry   string `json:"entry"`
	Kind    string `json:"kind"`
	Text    string `json:"text"`
	Clipped int    `json:"clipped"`
	Result  string `json:"result"`
	Outcome string `json:"outcome"`
}

type live struct {
	Run   string     `json:"run"`
	Items []liveItem `json:"items"`
}

type liveItem struct {
	ID     string `json:"id"`
	Kind   string `json:"kind"`
	Offset int    `json:"offset"`
	Text   string `json:"text"`
}

type row struct {
	ID       string `json:"id"`
	Title    string `json:"title"`
	Sequence string `json:"sequence"`
	Status   string `json:"status"`
	Waiting  int    `json:"waiting"`
	Unread   bool   `json:"unread"`
}

// A scene is a server, an engine to claim its runs and, for most tests, a chat
// to play them in.
type scene struct {
	*nytetest.App

	t      *testing.T
	engine *enginetest.Engine
	chat   string
	held   *enginetest.Run
	slow   *extensiontest.Extension
}

func start(t *testing.T) *scene {
	t.Helper()

	app := nytetest.New(t)

	return &scene{App: app, t: t, engine: enginetest.New(app)}
}

func play(t *testing.T) *scene {
	t.Helper()

	s := start(t)
	s.chat = s.create()

	return s
}

func (s *scene) create() string {
	s.t.Helper()

	made := newID("chat")
	s.Owner().Call("chats.create", params{"id": made}).AssertOK()

	return made
}

func (s *scene) send(chat, text, delivery string) string {
	s.t.Helper()

	message := newID("entry")
	input := params{"chat": chat, "id": message, "text": text}

	if delivery != "" {
		input["delivery"] = delivery
	}

	s.Owner().Call("chats.send", input).AssertOK()

	return message
}

func (s *scene) say(text, delivery string) string {
	s.t.Helper()

	return s.send(s.chat, text, delivery)
}

func (s *scene) claims() {
	s.t.Helper()

	s.held = s.engine.Claim()
}

func (s *scene) read(chat string) change {
	s.t.Helper()

	return s.Owner().Call("chats.read", params{"chat": chat}).Decode[change]("")
}

func (s *scene) live() string {
	s.t.Helper()

	runs := s.read(s.chat).Runs
	for _, r := range runs {
		if r.EndedAt == "" && !r.Partial {
			return r.ID
		}
	}

	return runs[len(runs)-1].ID
}

func (s *scene) stop() {
	s.t.Helper()

	s.Owner().Call("runs.stop", params{"chat": s.chat, "run": s.live()}).AssertOK()
}

func (s *scene) deliver() {
	s.t.Helper()

	s.Owner().Call("inbox.deliver", params{"chat": s.chat}).AssertOK()
}

func (s *scene) remove(text string) {
	s.t.Helper()

	inbox := s.read(s.chat).Inbox
	at := slices.IndexFunc(inbox, func(waiting item) bool { return waiting.Text == text })

	s.Owner().Call("inbox.remove", params{"chat": s.chat, "item": inbox[at].ID}).AssertOK()
}

func (s *scene) takes() []string {
	s.t.Helper()

	var steered []string

	for _, e := range s.held.Call("runs.take", params{"after": s.held.String("run.input")}).Decode[[]entry]("entries") {
		if e.Message.Role == "user" {
			steered = append(steered, e.Message.text())
		}
	}

	return steered
}

// path reads the chat's path whole, from its first entry to its head.
func (s *scene) path(chat string) []entry {
	s.t.Helper()

	var path []entry

	for at := s.read(chat).Head; at != ""; {
		e := s.Owner().Call("entries.read", params{"chat": chat, "entry": at}).Decode[entry]("entry")
		path = append(path, e)
		at = e.Parent
	}

	slices.Reverse(path)

	return path
}

func (s *scene) transcript(chat string) []string {
	s.t.Helper()

	path := s.path(chat)
	lines := make([]string, len(path))

	for i, e := range path {
		lines[i] = e.line()
	}

	return lines
}

// entries reads every entry a client can reach: the path, and the branches
// the tree offers beside it.
func (s *scene) entries(chat string) []entry {
	s.t.Helper()

	reached := s.path(chat)

	for _, node := range s.Owner().Call("entries.list", params{"chat": chat}).Decode[[]struct {
		ID string `json:"id"`
	}]("nodes") {
		if !slices.ContainsFunc(reached, func(e entry) bool { return e.ID == node.ID }) {
			reached = append(reached, s.Owner().Call("entries.read", params{"chat": chat, "entry": node.ID}).Decode[entry]("entry"))
		}
	}

	return reached
}

func (s *scene) entry(text string) entry {
	s.t.Helper()

	return find(s.t, s.entries(s.chat), text)
}

func (s *scene) edit(old, text string) string {
	s.t.Helper()

	edited := newID("entry")
	s.Owner().Call("chats.edit", params{"chat": s.chat, "id": edited, "entry": s.entry(old).ID, "text": text}).AssertOK()

	return edited
}

func (s *scene) move(to string) *nytetest.Result {
	s.t.Helper()

	return s.Owner().Call("chats.move", params{"chat": s.chat, "entry": s.entry(to).ID})
}

func (s *scene) call(ids ...string) {
	s.t.Helper()

	parts := make([]params, len(ids))

	for i, id := range ids {
		parts[i] = called(id, "read")
	}

	s.held.Append(parts...).AssertOK()
}

// runs has the server run call, which the run made as a call of wait, a tool
// of an extension that runs until the test answers it.
func (s *scene) runs(call string) (*extensiontest.Call, *nytetest.Stream) {
	s.t.Helper()

	if s.slow == nil {
		s.slow = extensiontest.Register(s.App, params{"name": "slow", "tools": []params{{"name": "wait", "description": "Wait until told.", "input": params{"type": "object"}}}})
	}

	running := s.held.Watch("tools.call", params{"call": call})

	return s.slow.Await("wait"), running
}

func (s *scene) stopsWhileRunning(call string) (*extensiontest.Call, *nytetest.Stream) {
	s.t.Helper()

	s.held.Append(called(call, "wait")).AssertOK()

	tool, _ := s.runs(call)
	watching := s.Owner().Watch("turns.watch", params{"chat": s.chat})
	stopped := s.Owner().Watch("runs.stop", params{"chat": s.chat, "run": s.live()})

	watching.Until(func(j *nytetest.JSON) bool {
		runs := j.Decode[[]run]("runs")

		return len(runs) > 0 && runs[len(runs)-1].Status == "stopping"
	})
	watching.Cancel()

	return tool, stopped
}

func (s *scene) ends(tool *extensiontest.Call, stopped *nytetest.Stream) {
	s.t.Helper()

	tool.AwaitCancel()
	tool.Answer(params{"output": "partial", "outcome": "stopped"})
	stopped.End().AssertOK()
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

// delegated reads the subagent's chat from what the delegate tool answered.
func delegated(t *testing.T, answered *nytetest.Result) string {
	t.Helper()

	text := answered.String("entry.message.parts.0.text")
	child, _, _ := strings.Cut(strings.TrimPrefix(text, "Started in "), ". ")

	if !strings.HasPrefix(child, "chat_") {
		t.Fatalf("delegate answered %q, want the subagent's chat", text)
	}

	return child
}

func history(held *enginetest.Run) []string {
	var lines []string

	for _, e := range held.Decode[[]entry]("history") {
		lines = append(lines, e.line())
	}

	return lines
}

// turns describes each run on the chat's path by its status, or partial when
// the path was moved back into it, and the messages it answered.
func turns(seen change) []string {
	described := make([]string, len(seen.Runs))

	for i, r := range seen.Runs {
		var said []string

		for _, t := range seen.Turns {
			if t.Run == r.ID {
				said = append(said, t.Text)
			}
		}

		status := r.Status
		if r.Partial {
			status = "partial"
		}

		described[i] = status + ": " + strings.Join(said, ", ")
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
