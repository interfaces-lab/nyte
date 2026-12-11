package activity

import (
	"context"
	"fmt"
	"regexp"
	"slices"
	"sync"

	"github.com/google/jsonschema-go/jsonschema"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/id"
)

type State string

const (
	StateIdle    State = "idle"
	StateWorking State = "working"
	StateDone    State = "done"
	StateBlocked State = "blocked"
	StateError   State = "error"
)

func (State) JSONSchema() *jsonschema.Schema {
	return &jsonschema.Schema{Type: "string", Enum: []any{StateIdle, StateWorking, StateDone, StateBlocked, StateError}}
}

type Kind string

const (
	KindPermission Kind = "permission"
	KindQuestion   Kind = "question"
	KindAuth       Kind = "auth"
	KindSecret     Kind = "secret"
)

func (Kind) JSONSchema() *jsonschema.Schema {
	return &jsonschema.Schema{Type: "string", Enum: []any{KindPermission, KindQuestion, KindAuth, KindSecret}}
}

type Action struct {
	ID    string `json:"id"`
	Label string `json:"label"`
}

type Record struct {
	api.Object

	ID       string   `json:"id"`
	App      string   `json:"app"`
	State    State    `json:"state"`
	Kind     Kind     `json:"kind,omitzero"`
	Title    string   `json:"title,omitzero"`
	Msg      string   `json:"msg,omitzero"`
	Progress *int     `json:"progress,omitzero" jsonschema:"how far along, from 0 to 100; absent when there is no telling"`
	Chat     *id.Chat `json:"chat,omitzero"`
	Run      *id.Run  `json:"run,omitzero"`
	Actions  []Action `json:"actions,omitzero"`
}

type Act struct {
	api.Object

	Action string `json:"action,omitzero"`
	Text   string `json:"text,omitzero"`
}

type actParams struct {
	api.Object

	ID     string `json:"id"`
	Action string `json:"action,omitzero"`
	Text   string `json:"text,omitzero"`
}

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

type Activity struct {
	mu      sync.Mutex
	held    map[string]*Holder
	order   []string
	changed chan struct{}
}

type Holder struct {
	activity *Activity
	key      string
	record   Record

	pending []delivery
	wake    chan struct{}
	ended   chan struct{}
	gone    bool
}

type delivery struct {
	act   Act
	taken chan error
}

func New() *Activity {
	return &Activity{held: map[string]*Holder{}, changed: make(chan struct{})}
}

func (a *Activity) Methods() []api.Method {
	return []api.Method{
		api.Stream("activity.notify", "Report what you are doing, as a record the owner sees in activity.watch: state is idle, working, done, blocked or error; kind says what a blocked record waits for: permission, question, auth, or secret, a value the owner types that a client hides as it is typed and the act carries as text. app says what the record belongs to, such as agent, subagent, job, terminal or mcp, in 1 to 32 of A-Z, a-z, 0-9 and _.+-. title is a short label and msg one line on what it is doing, waiting for or finished; progress is from 0 to 100. chat and run tie it to a chat and a run. actions are what the owner can do about it now, each with an id and a label; a record without actions takes text, and a secret record takes text beside its actions. The call stays open and holds the record: each act on it comes as an event, in order. To change the record, call again with the same id from the same connection: the new record replaces the old one whole, and the earlier call answers. An id another connection holds is a conflict. When the call ends, a working, idle or blocked record goes away, and a done or error record stays until something replaces it.", a.notify),
		api.Stream("activity.watch", "Follow every record that holders report with activity.notify, and those the server reports for its own work, such as the agent's questions. The first event is the list as it is, oldest first, and each later one replaces it whole, sent when it changes. Cancel the request to stop.", a.watch, api.Repeatable),
		api.Define("activity.act", "Act on a record: with action, one of its actions, or with text when it has none or its kind is secret. The act goes only to whoever holds the record, and the call answers once they have taken it. A blocked record takes one act: it is gone from activity.watch once the call answers, and acting on it again is not found. A record nothing holds any longer is a conflict.", a.act),
	}
}

func (a *Activity) Hold(record Record) (*Holder, error) {
	return a.hold("server", record)
}

func (a *Activity) hold(key string, record Record) (*Holder, error) {
	if problem := recordProblem(record); problem != "" {
		return nil, &api.Error{Code: api.CodeBadRequest, Message: "activity.notify: " + problem}
	}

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
	a.change()

	return holder, nil
}

func (h *Holder) Update(record Record) {
	a := h.activity

	a.mu.Lock()
	defer a.mu.Unlock()

	if !h.gone && a.held[record.ID] == h {
		h.record = record
		a.change()
	}
}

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
		a.change()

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
	delete(a.held, record)
	a.order = slices.DeleteFunc(a.order, func(held string) bool { return held == record })
	a.change()
}

func (a *Activity) change() {
	close(a.changed)
	a.changed = make(chan struct{})
}

func (a *Activity) notify(ctx context.Context, engine api.Engine, record Record, emit func(Act) error) (api.None, error) {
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

func (a *Activity) watch(ctx context.Context, _ api.Owner, _ api.None, emit func(Listed) error) (api.None, error) {
	for {
		a.mu.Lock()

		listed := Listed{Records: make([]Record, 0, len(a.order))}
		for _, record := range a.order {
			listed.Records = append(listed.Records, a.held[record].record)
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

	given := delivery{act: Act{Action: p.Action, Text: p.Text}, taken: make(chan error, 1)}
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
	case len(record.Msg) > msgLimit:
		return fmt.Sprintf("msg takes %d bytes; it holds at most %d", len(record.Msg), msgLimit)
	case record.Progress != nil && (*record.Progress < 0 || *record.Progress > 100):
		return fmt.Sprintf("progress is %d; give 0 to 100", *record.Progress)
	case len(record.Actions) > actionCount:
		return fmt.Sprintf("there are %d actions; a record offers at most %d", len(record.Actions), actionCount)
	}

	for _, action := range record.Actions {
		if len(action.ID)+len(action.Label) > actionLimit {
			return fmt.Sprintf("action %q takes %d bytes; an action holds at most %d", action.ID, len(action.ID)+len(action.Label), actionLimit)
		}
	}

	return ""
}
