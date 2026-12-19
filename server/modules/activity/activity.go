// Package activity keeps the records the owner sees of work in progress and
// of what waits on them, such as an agent's question, a background job or an
// MCP server that needs a sign-in. Whoever holds a record, an engine through
// activity.notify or the server through Hold, receives the owner's acts on
// it. An agent that stops waiting on a question leaves it to the server,
// which sends the owner's answer to its chat.
package activity

import (
	"context"
	"errors"
	"fmt"
	"regexp"
	"slices"
	"strings"
	"sync"

	"github.com/google/jsonschema-go/jsonschema"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/internal/id"
)

// State says how the work a record reports is doing.
type State string

const (
	// StateIdle is work with nothing to do.
	StateIdle State = "idle"
	// StateWorking is work in progress.
	StateWorking State = "working"
	// StateDone is work that finished. Its record stays after its holder lets
	// go.
	StateDone State = "done"
	// StateBlocked is work that waits on the owner, for what the record's
	// Kind says.
	StateBlocked State = "blocked"
	// StateError is work that failed. Its record stays after its holder lets
	// go.
	StateError State = "error"
)

// JSONSchema returns the JSON Schema the API checks a State against.
func (State) JSONSchema() *jsonschema.Schema {
	return &jsonschema.Schema{Type: "string", Enum: []any{StateIdle, StateWorking, StateDone, StateBlocked, StateError}}
}

// Kind says what a blocked record waits for.
type Kind string

const (
	// KindPermission waits for the owner to allow something.
	KindPermission Kind = "permission"
	// KindQuestion waits for the owner's answers to the record's questions.
	KindQuestion Kind = "question"
	// KindAuth waits for the owner to sign in.
	KindAuth Kind = "auth"
	// KindSecret waits for a value the owner types, which a client hides as
	// it is typed.
	KindSecret Kind = "secret"
)

// JSONSchema returns the JSON Schema the API checks a Kind against.
func (Kind) JSONSchema() *jsonschema.Schema {
	return &jsonschema.Schema{Type: "string", Enum: []any{KindPermission, KindQuestion, KindAuth, KindSecret}}
}

// Action is something the owner can do about a record, shown as its label.
type Action struct {
	ID    string `json:"id"`
	Label string `json:"label"`
}

// Question is one question a record asks, with the options the owner picks
// from. Multiple lets the owner pick more than one.
type Question struct {
	Header   string   `json:"header,omitzero"`
	Question string   `json:"question"`
	Options  []Option `json:"options,omitzero"`
	Multiple bool     `json:"multiple,omitzero"`
}

// Option is an answer a question offers.
type Option struct {
	Label       string `json:"label"`
	Description string `json:"description,omitzero"`
}

// Record is what its holder reports, as activity.watch shows it.
type Record struct {
	api.Object

	ID        string     `json:"id"`
	App       string     `json:"app"`
	State     State      `json:"state"`
	Kind      Kind       `json:"kind,omitzero"`
	Title     string     `json:"title,omitzero"`
	Msg       string     `json:"msg,omitzero"`
	Progress  *int       `json:"progress,omitzero" jsonschema:"how far along, from 0 to 100; absent when there is no telling"`
	Chat      *id.Chat   `json:"chat,omitzero"`
	Run       *id.Run    `json:"run,omitzero"`
	Actions   []Action   `json:"actions,omitzero"`
	Questions []Question `json:"questions,omitzero"`
	Late      bool       `json:"late,omitzero" jsonschema:"the agent stopped waiting and went on; the answer reaches the chat as a message"`
	URL       string     `json:"url,omitzero" jsonschema:"where the owner can get the requested secret"`
}

// Act is the owner's act on a record: one of its actions, answers to its
// questions, text, or dismissing it.
type Act struct {
	api.Object

	Action  string     `json:"action,omitzero"`
	Answers [][]string `json:"answers,omitzero" jsonschema:"one list of selected labels or written answers per question, in order"`
	Dismiss bool       `json:"dismiss,omitzero"`
	Text    string     `json:"text,omitzero"`
	Days    int        `json:"days,omitzero" jsonschema:"days to keep a secret, omitted for no expiry"`
}

type actParams struct {
	ID string `json:"id"`
	Act
}

type leaveParams struct {
	api.Object

	ID string `json:"id"`
}

// Listed is every record, oldest first, as activity.watch sends them.
type Listed struct {
	api.Object

	Records []Record `json:"records"`
}

const (
	idLimit     = 256
	titleLimit  = 1 << 10
	msgLimit    = 16 << 10
	actionLimit = 200
	actionCount = 32
)

var appName = regexp.MustCompile(`^[A-Za-z0-9_.+-]{1,32}$`)

// Steer sends text to a chat as the owner's answer to question: it joins the
// chat's live run at its next step, or starts a run. It answers a not_found
// *api.Error when the chat doesn't exist.
type Steer func(ctx context.Context, chat id.Chat, question, text string) error

// Activity is the service that keeps the records.
type Activity struct {
	// Wake, when set, is told the chat of every record that comes, changes
	// or goes, so its watchers see what its runs are waiting on.
	Wake func(chat id.Chat)

	steer Steer

	mu      sync.Mutex
	held    map[string]*Holder
	order   []string
	changed chan struct{}
}

// Holder holds a record the server reports, and receives the owner's acts on
// it.
type Holder struct {
	activity *Activity
	key      string
	record   Record

	pending []delivery
	wake    chan struct{}
	ended   chan struct{}
	gone    bool

	// left is a question its agent left to the server with activity.leave:
	// an answer to it is steered into its chat.
	left bool
	// answering is a left question whose answer is on its way to its chat.
	answering bool
}

type delivery struct {
	act   Act
	taken chan error
}

// New makes an Activity that steers the answer to a late question into its
// chat with steer.
func New(steer Steer) *Activity {
	return &Activity{steer: steer, held: map[string]*Holder{}, changed: make(chan struct{})}
}

// Methods returns the API methods the service serves.
func (a *Activity) Methods() []api.Method {
	return []api.Method{
		api.Stream("activity.notify", "Report what you are doing, as a record the owner sees in activity.watch: state is idle, working, done, blocked or error; kind says what a blocked record waits for: permission, question, auth, or secret, a value the owner types that a client hides as it is typed and the act carries as text. app says what the record belongs to, such as agent, subagent, job, terminal or mcp, in 1 to 32 of A-Z, a-z, 0-9 and _.+-. title is a short label and msg one line on what it is doing, waiting for or finished; progress is from 0 to 100. chat and run tie it to a chat and a run. actions are what the owner can do about it now, each with an id and a label; a record without actions takes text, and a secret record takes text beside its actions. The call stays open and holds the record: each act on it comes as an event, in order. To change the record, call again with the same id from the same connection: the new record replaces the old one whole, and the earlier call answers. An id another connection holds is a conflict. When the call ends, a working, idle or blocked record goes away, and a done or error record stays until something replaces it.", a.notify),
		api.Stream("activity.watch", "Follow every record that holders report with activity.notify, and those the server reports for its own work, such as the agent's questions. The first event is the list as it is, oldest first, and each later one replaces it whole, sent when it changes. Cancel the request to stop.", a.watch, api.Repeatable),
		api.Define("activity.act", "Act on a record: with action, one of its actions, or with text when it has none or its kind is secret. The act goes only to whoever holds the record, and the call answers once they have taken it. A blocked record takes one act: it is gone from activity.watch once the call answers, and acting on it again is not found. A record nothing holds any longer is a conflict. A late question, one its agent left with activity.leave, is answered in its chat instead: the answers, one line per question, are sent to the chat as the owner's message, which says in answers what was asked: the question when the record asked one, the record's title otherwise. It joins a run that is going at its next step or starts one, and the call answers once the message is in the chat. Dismissing a late question sends nothing. While the message is on its way, another act on the question is a conflict. When the message can't be put in the chat, the call fails and the question stays, late, for another answer, unless the chat is gone: then the question is withdrawn and the call is not found.", a.act),
		api.Define("activity.leave", "Stop waiting on a blocked question record tied to a chat and leave it to the server, as an agent does when it goes on without the answer. The record stays in activity.watch, marked late, and the activity.notify call that held it answers; the owner's answer then reaches the chat as activity.act says, though the connection that asked has gone. Only the connection holding the record may leave it. A record that has already taken an act is not found, and the act still reaches the call that holds it. Deleting the chat withdraws its late questions; archiving it keeps them.", a.leave),
	}
}

// Hold reports record as the server's and holds it. It replaces a record of
// the same ID the server held before, and is a conflict for one an engine
// holds.
func (a *Activity) Hold(record Record) (*Holder, error) {
	return a.hold("server", record)
}

func (a *Activity) hold(key string, record Record) (*Holder, error) {
	a.mu.Lock()
	defer a.mu.Unlock()

	before := a.held[record.ID]

	if before != nil && before.key != key && !before.gone {
		return nil, &api.Error{Code: api.CodeConflict, Message: fmt.Sprintf("record %q is held by another caller", record.ID)}
	}

	holder := &Holder{activity: a, key: key, record: record, wake: make(chan struct{}, 1), ended: make(chan struct{})}

	switch {
	case before == nil:
		a.order = append(a.order, record.ID)
	case !before.gone:
		before.end(fmt.Sprintf("record %q was replaced", record.ID))
	}

	a.held[record.ID] = holder
	a.change(record)
	if before != nil {
		a.wake(before.record)
	}

	return holder, nil
}

// Update replaces the record h holds, while h still holds it.
func (h *Holder) Update(record Record) {
	a := h.activity

	a.mu.Lock()
	defer a.mu.Unlock()

	if !h.gone && a.held[record.ID] == h {
		a.wake(h.record)
		h.record = record
		a.change(record)
	}
}

// Next waits for the owner's next act on the record. Call the function it
// returns once the act is handled: with nil to take it, or with an error the
// owner's call fails with. Next fails when ctx ends or the record is
// replaced.
func (h *Holder) Next(ctx context.Context) (Act, func(error), error) {
	for {
		h.activity.mu.Lock()

		if len(h.pending) > 0 {
			next := h.pending[0]
			h.pending = h.pending[1:]
			h.activity.mu.Unlock()

			return next.act, func(err error) { next.taken <- err }, nil
		}

		h.activity.mu.Unlock()

		select {
		case <-h.wake:
		case <-h.ended:
			return Act{}, nil, fmt.Errorf("record %q was replaced", h.record.ID)
		case <-ctx.Done():
			return Act{}, nil, ctx.Err()
		}
	}
}

// Release lets go of the record. A done or error record stays until something
// replaces it, and any other record goes away.
func (h *Holder) Release() {
	a := h.activity

	a.mu.Lock()
	defer a.mu.Unlock()

	if h.gone {
		return
	}

	h.end(fmt.Sprintf("record %q is no longer held", h.record.ID))

	if a.held[h.record.ID] != h {
		return
	}

	if h.record.State == StateDone || h.record.State == StateError {
		a.change(h.record)

		return
	}

	a.drop(h.record.ID)
}

func (h *Holder) end(why string) {
	h.gone = true

	for _, waiting := range h.pending {
		waiting.taken <- &api.Error{Code: api.CodeConflict, Message: why}
	}

	h.pending = nil
	close(h.ended)
}

func (a *Activity) drop(record string) {
	dropped := a.held[record].record
	delete(a.held, record)
	a.order = slices.DeleteFunc(a.order, func(held string) bool { return held == record })
	a.change(dropped)
}

// change tells watchers the list changed, and the chat of record that
// something of it did. The caller holds a.mu.
func (a *Activity) change(record Record) {
	close(a.changed)
	a.changed = make(chan struct{})
	a.wake(record)
}

func (a *Activity) wake(record Record) {
	if a.Wake != nil && record.Chat != nil {
		a.Wake(*record.Chat)
	}
}

// Asking says whether run is waiting on the owner's answer: a blocked record
// of run's is held by the one that asked, not left to the server.
func (a *Activity) Asking(run id.Run) bool {
	a.mu.Lock()
	defer a.mu.Unlock()

	for _, holder := range a.held {
		if !holder.gone && !holder.left && holder.record.State == StateBlocked && holder.record.Run != nil && *holder.record.Run == run {
			return true
		}
	}

	return false
}

func (a *Activity) notify(ctx context.Context, engine api.Engine, record Record, emit func(Act) error) (api.None, error) {
	if problem := recordProblem(record); problem != "" {
		return api.None{}, &api.Error{Code: api.CodeBadRequest, Message: "activity.notify: " + problem}
	}
	holder, err := a.hold(fmt.Sprint("engine:", engine.Connection), record)
	if err != nil {
		return api.None{}, err
	}

	defer holder.Release()

	for {
		act, taken, err := holder.Next(ctx)
		if err != nil {
			select {
			case <-holder.ended:
				return api.None{}, nil
			default:
				return api.None{}, err
			}
		}

		emitErr := emit(act)
		taken(emitErr)

		if emitErr != nil {
			return api.None{}, emitErr
		}
	}
}

func (a *Activity) leave(_ context.Context, engine api.Engine, p leaveParams) (api.None, error) {
	a.mu.Lock()
	defer a.mu.Unlock()

	holder := a.held[p.ID]

	switch {
	case holder == nil:
		return api.None{}, &api.Error{Code: api.CodeNotFound, Message: fmt.Sprintf("there is no record %q", p.ID)}
	case holder.key != fmt.Sprint("engine:", engine.Connection) || holder.gone:
		return api.None{}, &api.Error{Code: api.CodeConflict, Message: fmt.Sprintf("record %q isn't held by this connection", p.ID)}
	case holder.record.State != StateBlocked || holder.record.Kind != KindQuestion || holder.record.Chat == nil:
		return api.None{}, &api.Error{Code: api.CodeBadRequest, Message: fmt.Sprintf("activity.leave: record %q isn't a blocked question tied to a chat", p.ID)}
	}

	holder.end(fmt.Sprintf("record %q was left to the server", p.ID))

	late := holder.record
	late.Late = true
	a.held[p.ID] = &Holder{activity: a, key: "server", record: late, wake: make(chan struct{}, 1), ended: make(chan struct{}), left: true}
	a.change(late)

	return api.None{}, nil
}

func (a *Activity) watch(ctx context.Context, _ api.Owner, _ api.None, emit func(Listed) error) (api.None, error) {
	for {
		a.mu.Lock()
		listed := Listed{Records: make([]Record, len(a.order))}
		for i, held := range a.order {
			listed.Records[i] = a.held[held].record
		}
		changed := a.changed
		a.mu.Unlock()

		if err := emit(listed); err != nil {
			return api.None{}, err
		}

		select {
		case <-changed:
		case <-ctx.Done():
			return api.None{}, ctx.Err()
		}
	}
}

func (a *Activity) act(ctx context.Context, _ api.Owner, p actParams) (api.None, error) {
	a.mu.Lock()

	holder := a.held[p.ID]

	var refused error
	switch {
	case holder == nil:
		refused = &api.Error{Code: api.CodeNotFound, Message: fmt.Sprintf("there is no record %q", p.ID)}
	case holder.gone:
		refused = &api.Error{Code: api.CodeConflict, Message: fmt.Sprintf("nothing holds record %q any longer", p.ID)}
	case holder.answering:
		refused = &api.Error{Code: api.CodeConflict, Message: fmt.Sprintf("record %q is already being answered", p.ID)}
	case p.Days != 0 && (holder.record.Kind != KindSecret || p.Text == "" || p.Days < 1 || p.Days > 30):
		refused = &api.Error{Code: api.CodeBadRequest, Message: "activity.act: days must be 1 to 30 and only applies to a secret value"}
	case p.Dismiss:
		if (holder.record.Kind != KindQuestion && holder.record.Kind != KindSecret) || len(holder.record.Actions) > 0 || p.Action != "" || p.Text != "" || len(p.Answers) > 0 {
			refused = &api.Error{Code: api.CodeBadRequest, Message: "activity.act: dismiss only a question or secret without actions, and give no answer"}
		}
	case len(p.Answers) > 0:
		if p.Action != "" || p.Text != "" || len(p.Answers) != len(holder.record.Questions) {
			refused = &api.Error{Code: api.CodeBadRequest, Message: "activity.act: give one answer per question"}
			break
		}
		for i, answer := range p.Answers {
			if len(answer) == 0 || (len(answer) > 1 && !holder.record.Questions[i].Multiple) {
				refused = &api.Error{Code: api.CodeBadRequest, Message: fmt.Sprintf("activity.act: invalid number of answers to question %d", i+1)}
				break
			}
		}
	case (p.Action == "") == (p.Text == ""):
		refused = &api.Error{Code: api.CodeBadRequest, Message: fmt.Sprintf("activity.act: give either action or text for record %q", p.ID)}
	case p.Text != "" && len(holder.record.Actions) > 0 && holder.record.Kind != KindSecret:
		refused = &api.Error{Code: api.CodeBadRequest, Message: fmt.Sprintf("activity.act: record %q takes one of its actions, not text", p.ID)}
	case p.Action != "" && !slices.ContainsFunc(holder.record.Actions, func(offered Action) bool { return offered.ID == p.Action }):
		refused = &api.Error{Code: api.CodeBadRequest, Message: fmt.Sprintf("activity.act: action %q isn't one of record %q's actions", p.Action, p.ID)}
	}

	if refused != nil {
		a.mu.Unlock()

		return api.None{}, refused
	}

	given := delivery{act: p.Act, taken: make(chan error, 1)}

	if holder.left && p.Dismiss {
		a.drop(p.ID)
		a.mu.Unlock()

		return api.None{}, nil
	}

	if holder.left {
		holder.answering = true
		a.mu.Unlock()

		question := holder.record.Title
		if len(holder.record.Questions) == 1 {
			question = holder.record.Questions[0].Question
		}

		err := a.steer(context.WithoutCancel(ctx), *holder.record.Chat, question, answered(holder.record.Questions, given.act))

		a.mu.Lock()
		defer a.mu.Unlock()

		holder.answering = false

		// The answer is in the chat, or the chat is gone; any other failure
		// leaves the question for another answer.
		gone, _ := errors.AsType[*api.Error](err)
		if a.held[p.ID] == holder && (err == nil || gone != nil && gone.Code == api.CodeNotFound) {
			a.drop(p.ID)
		}

		return api.None{}, err
	}

	holder.pending = append(holder.pending, given)

	if holder.record.State == StateBlocked {
		a.drop(p.ID)
	}

	select {
	case holder.wake <- struct{}{}:
	default:
	}

	a.mu.Unlock()

	select {
	case err := <-given.taken:
		return api.None{}, err
	case <-ctx.Done():
		return api.None{}, ctx.Err()
	}
}

// Withdraw drops the late questions tied to chats, as when they are deleted.
func (a *Activity) Withdraw(chats []id.Chat) {
	a.mu.Lock()
	defer a.mu.Unlock()

	var withdrawn []string
	for _, record := range a.order {
		if holder := a.held[record]; holder.left && slices.Contains(chats, *holder.record.Chat) {
			withdrawn = append(withdrawn, record)
		}
	}

	for _, record := range withdrawn {
		a.drop(record)
	}
}

// answered says what the owner answered to questions, for the agent that
// asked them and went on: one line per question, as the question tool gives
// an answer that comes in time.
func answered(questions []Question, act Act) string {
	var lines strings.Builder

	lines.WriteString("The user answered your earlier question:")

	if len(act.Answers) == 0 && len(questions) != 1 {
		lines.WriteString("\n" + strings.TrimSpace(act.Text))

		return lines.String()
	}

	for i, q := range questions {
		given := []string{act.Text}
		if len(act.Answers) > 0 {
			given = act.Answers[i]
		}

		var picked []string
		for _, answer := range given {
			if answer = strings.TrimSpace(answer); answer != "" && !slices.Contains(picked, answer) {
				picked = append(picked, answer)
			}
		}

		if q.Multiple {
			slices.Sort(picked)
		}

		line := strings.Join(picked, ", ")
		if line == "" {
			line = "Unanswered"
		}

		fmt.Fprintf(&lines, "\n%s: %s", q.Question, line)
	}

	return lines.String()
}

func recordProblem(record Record) string {
	switch {
	case record.ID == "":
		return "id is empty"
	case len(record.ID) > idLimit:
		return fmt.Sprintf("id takes %d bytes; it holds at most %d", len(record.ID), idLimit)
	case !appName.MatchString(record.App):
		return fmt.Sprintf("app is %q; give 1 to 32 of A-Z, a-z, 0-9 and _.+-", record.App)
	case len(record.Title) > titleLimit:
		return fmt.Sprintf("title takes %d bytes; it holds at most %d", len(record.Title), titleLimit)
	case len(record.Questions) > 0 && (record.Kind != KindQuestion || len(record.Actions) > 0 || len(record.Questions) > actionCount):
		return "give at most 32 questions on a question record without actions"
	case record.URL != "" && (record.Kind != KindSecret || len(record.URL) > msgLimit):
		return "url belongs to a secret request and must fit in 16 KiB"
	case len(record.Msg) > msgLimit:
		return fmt.Sprintf("msg takes %d bytes; it holds at most %d", len(record.Msg), msgLimit)
	case record.Progress != nil && (*record.Progress < 0 || *record.Progress > 100):
		return fmt.Sprintf("progress is %d; give 0 to 100", *record.Progress)
	case len(record.Actions) > actionCount:
		return fmt.Sprintf("there are %d actions; a record offers at most %d", len(record.Actions), actionCount)
	}

	size := len(record.Msg)
	for _, q := range record.Questions {
		if q.Question == "" || len(q.Options) > actionCount {
			return "each question needs text and at most 32 options"
		}
		size += len(q.Header) + len(q.Question)
		for _, o := range q.Options {
			if o.Label == "" {
				return "every question option needs a label"
			}
			size += len(o.Label) + len(o.Description)
		}
	}
	if size > msgLimit {
		return "questions and message together must fit in 16 KiB"
	}
	for _, action := range record.Actions {
		if len(action.ID)+len(action.Label) > actionLimit {
			return fmt.Sprintf("action %q takes %d bytes; an action holds at most %d", action.ID, len(action.ID)+len(action.Label), actionLimit)
		}
	}

	return ""
}
