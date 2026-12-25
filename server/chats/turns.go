package chats

import (
	"context"
	"encoding/json/jsontext"
	"encoding/json/v2"
	"maps"
	"slices"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/google/jsonschema-go/jsonschema"

	"github.com/interfaces-lab/nyte/server/internal/id"
	"github.com/interfaces-lab/nyte/server/store"
)

const (
	messageLimit = 8 << 10
	answerLimit  = 16 << 10
	inboxLimit   = 1 << 10
	stepLimit    = 2 << 10
	errorLimit   = 512
	nameLimit    = 256
	labelLimit   = 160
	liveLimit    = 16 << 10
	pageBytes    = 96 << 10
	turnBytes    = 64 << 10
	pageTurns    = 20
	envelope     = 2 << 10
	cardFiles    = 10
	cardBytes    = 2 << 10
	stepEdits    = 20
	stepCalls    = 64
	callBytes    = 512
	liveItems    = 64
	folderLimit  = 1 << 10
	inboxItems   = 10
	contextLook  = 64
	stepsRead    = 256
	entryBatch   = 500
	stepBytes    = pageBytes - envelope
	stepGroups   = 8
	toldEntries  = 16
)

type stepDetail uint8

const (
	stepFull stepDetail = iota
	stepBrief
)

func detailOf(brief bool) stepDetail {
	if brief {
		return stepBrief
	}
	return stepFull
}

type Turn struct {
	Files     []store.File   `json:"files,omitzero"`
	CreatedAt time.Time      `json:"created_at"`
	Sequence  store.Sequence `json:"sequence"`
	ID        id.Entry       `json:"id"`
	Run       id.Run         `json:"run"`
	From      *id.Chat       `json:"from,omitzero" jsonschema:"on a subagent's report to its parent, the subagent's chat"`
	End       store.End      `json:"end,omitzero" jsonschema:"with from, how the run that wrote the report ended; with job, how the job did"`
	Job       *Job           `json:"job,omitzero" jsonschema:"on the server's report that a background job ended, the job; absent on any other message"`
	Answers   *Answers       `json:"answers,omitzero" jsonschema:"on the owner's answer to a question the agent stopped waiting on, what it answers; absent on any other message"`
	SentBy    *Sender        `json:"sent_by,omitzero" jsonschema:"on what an agent sent its subagent, the task or a later message: the agent; absent on any other message"`
	Text      string         `json:"text,omitzero"`
	Clipped   int            `json:"clipped,omitzero"`
	Branch    *Branch        `json:"branch,omitzero"`
	Work      Work           `json:"work"`
	Answer    *Reply         `json:"answer,omitzero"`
	Steps     []*Step        `json:"steps" jsonschema:"the turn's latest steps as work.list sends them, brief when the call asked for it"`
	Earlier   string         `json:"earlier_steps,omitzero" jsonschema:"with steps, the first step's key when older ones are left, to pass to work.list as before"`
}

type Branch struct {
	Prev  *id.Entry `json:"prev,omitzero"`
	Next  *id.Entry `json:"next,omitzero"`
	Index int       `json:"index"`
	Count int       `json:"count"`
}

type Work struct {
	Steps     int    `json:"steps,omitzero"`
	Calls     int    `json:"calls,omitzero"`
	Failed    int    `json:"failed,omitzero"`
	Last      string `json:"last,omitzero"`
	Compacted bool   `json:"compacted,omitzero"`
}

type Reply struct {
	CreatedAt time.Time      `json:"created_at"`
	Sequence  store.Sequence `json:"sequence,omitzero" jsonschema:"the sequence the reply was written at: it is unread while it is past the chat's read_through"`
	ID        id.Entry       `json:"id"`
	Text      string         `json:"text"`
	Clipped   int            `json:"clipped,omitzero"`
}

type RunView struct {
	ID        id.Run          `json:"id"`
	Status    store.RunStatus `json:"status,omitzero"`
	Error     string          `json:"error,omitzero"`
	Failure   store.Failure   `json:"failure,omitzero"`
	CreatedAt time.Time       `json:"created_at"`
	EndedAt   *time.Time      `json:"ended_at,omitzero"`
	Before    string          `json:"before,omitzero"`
	After     string          `json:"after,omitzero"`
	Changes   *Card           `json:"changes,omitzero"`
	Usage     *Usage          `json:"usage,omitzero"`
	ResetsAt  *time.Time      `json:"resets_at,omitzero" jsonschema:"with failure quota, when the provider said the quota resets"`
	Partial   bool            `json:"partial,omitzero"`
	Waiting   *Waiting        `json:"waiting,omitzero" jsonschema:"what the going run is waiting on, while it waits"`
	Retry     *Retry          `json:"retry,omitzero" jsonschema:"the provider error the going run is waiting out before it tries again"`
	// Observation is for the owner. No entry holds it, so no engine is sent it.
	Observation *Observation `json:"observation,omitzero" jsonschema:"what the server found in the folders the run changed, checked once the run had ended; absent while that check is going, when the run changed no file a checker reads, and when observing is off. Send its findings to the agent with runs.send_observation"`
}

type WaitKind string

const (
	WaitOwner    WaitKind = "owner"
	WaitSubagent WaitKind = "subagent"
)

func (WaitKind) JSONSchema() *jsonschema.Schema {
	return &jsonschema.Schema{Type: "string", Enum: []any{WaitOwner, WaitSubagent}}
}

type Waiting struct {
	On    WaitKind `json:"on"`
	Chat  *id.Chat `json:"chat,omitzero" jsonschema:"with on subagent, the subagent's chat, the first the run began waiting on"`
	Title string   `json:"title,omitzero" jsonschema:"with on subagent, the subagent's title"`
}

type Card struct {
	Files   []store.ChangedFile `json:"files"`
	More    int                 `json:"more,omitzero"`
	Added   int                 `json:"added"`
	Removed int                 `json:"removed"`
	Before  string              `json:"before,omitzero"`
	After   string              `json:"after,omitzero"`
}

func runeJSONSize(r rune) int {
	switch {
	case r == '"' || r == '\\' || r == '\n' || r == '\r' || r == '\t' || r == '\b' || r == '\f':
		return 2
	case r < 0x20 || r == 0x2028 || r == 0x2029 || r == utf8.RuneError:
		return 6
	default:
		return utf8.RuneLen(r)
	}
}

func clip(text string, limit int) (cut string, whole int) {
	written := 0
	for i := 0; i < len(text); {
		b := text[i]
		if b >= 0x20 && b < 0x7f && b != '"' && b != '\\' {
			if written+1 > limit {
				return strings.Clone(text[:i]), len(text)
			}
			written++
			i++
			continue
		}
		r, w := utf8.DecodeRuneInString(text[i:])
		size := runeJSONSize(r)
		if written+size > limit {
			return strings.Clone(text[:i]), len(text)
		}
		written += size
		i += w
	}
	return text, 0
}

func jsonSize(text string) int {
	size := 0
	for i := 0; i < len(text); {
		b := text[i]
		if b >= 0x20 && b < 0x7f && b != '"' && b != '\\' {
			size++
			i++
			continue
		}
		r, w := utf8.DecodeRuneInString(text[i:])
		size += runeJSONSize(r)
		i += w
	}
	return size
}

func tail(text string, limit int) (offset, used int) {
	for at := len(text); at > 0; {
		b := text[at-1]
		if b >= 0x20 && b < 0x7f && b != '"' && b != '\\' {
			if used+1 > limit {
				return at, used
			}
			used++
			at--
			continue
		}
		r, size := utf8.DecodeLastRuneInString(text[:at])
		weight := runeJSONSize(r)
		if used+weight > limit {
			return at, used
		}
		used += weight
		at -= size
	}
	return 0, used
}

func label(name, subject string, input []byte) string {
	var fields map[string]jsontext.Value
	_ = json.Unmarshal(input, &fields)

	text := func(key string) string {
		var value string
		if raw, ok := fields[key]; ok {
			_ = json.Unmarshal(raw, &value)
		}
		return value
	}

	line := name
	switch {
	case text("command") != "":
		line = "$ " + text("command")
	case text("task") != "" && text("title") != "":
		line = name + ": " + text("title")
	case text("task") != "" || text("prompt") != "":
		line = name + ": " + text("task") + text("prompt")
	case text("path") != "":
		line = name + " " + text("path")
	case text("pattern") != "":
		line = name + " " + text("pattern")
	case subject != "" && text(subject) != "":
		line = name + " " + text(subject)
	case len(fields) > 0:
		line = name + " " + string(input)
	}
	line, _, _ = strings.Cut(line, "\n")
	line, _ = clip(strings.TrimSuffix(line, "\r"), labelLimit)
	return line
}

func fileJSONSize(f store.File) int {
	return 52 + jsonSize(f.Path) + jsonSize(f.Name) + jsonSize(f.Mime)
}

func turnJSONSize(t *Turn) int {
	size := 215
	if t.Text != "" {
		size += 10 + jsonSize(t.Text)
	}
	if t.Clipped != 0 {
		size += 16
	}
	for _, f := range t.Files {
		size += fileJSONSize(f)
	}
	if t.From != nil {
		size += 68
	}
	if t.Job != nil {
		size += 90 + jsonSize(t.Job.Command)
	}
	if t.Answers != nil {
		size += 28 + jsonSize(t.Answers.Question)
	}
	if t.SentBy != nil {
		size += 80
		if t.SentBy.Model != nil {
			size += 32 + jsonSize(t.SentBy.Model.Provider) + jsonSize(t.SentBy.Model.ID)
		}
	}
	if t.Branch != nil {
		size += 130
	}
	if t.Work.Last != "" {
		size += 10 + jsonSize(t.Work.Last)
	}
	if t.Answer != nil {
		size += 130 + jsonSize(t.Answer.Text)
		if t.Answer.Clipped != 0 {
			size += 16
		}
	}
	return size
}

func stepJSONSize(s *Step) int {
	size := 175 + len(s.Key) + len(s.Kind)
	if !s.StartedAt.IsZero() {
		size += 46
	}
	if !s.EndedAt.IsZero() {
		size += 46
	}
	if s.Child != nil {
		size += 54
	}
	if s.Text != "" {
		size += 10 + jsonSize(s.Text)
	}
	if s.Clipped != 0 {
		size += 16
	}
	if s.Name != "" {
		size += 10 + jsonSize(s.Name)
	}
	if s.Label != "" {
		size += 11 + jsonSize(s.Label)
	}
	if s.Tool != nil {
		size += 44 + len(s.Tool.Kind) + jsonSize(s.Tool.Title) + jsonSize(s.Tool.Extension)
	}
	if len(s.Input) > 0 {
		size += 9 + len(s.Input)
	}
	if s.Result != nil {
		size += 56
	}
	if s.Outcome != "" {
		size += 13 + len(s.Outcome)
	}
	for _, e := range s.Edits {
		size += 150 + jsonSize(e.Path)
	}
	if s.More != 0 {
		size += 18
	}
	for _, img := range s.Images {
		size += fileJSONSize(img)
	}
	for _, call := range s.Calls {
		size += 125 + len(call.ID) + len(call.Name) + jsonSize(call.Label) + len(call.Input) + jsonSize(call.Text)
		if call.Tool != nil {
			size += 44 + len(call.Tool.Kind) + jsonSize(call.Tool.Title) + jsonSize(call.Tool.Extension)
		}
		if call.Child != nil {
			size += 54
		}
	}
	if s.MoreCalls != 0 {
		size += 18
	}
	return size
}

func rowJSONSize(r *Row) int {
	size := 230 + jsonSize(r.Title)
	if r.Folder != "" {
		size += 12 + jsonSize(r.Folder)
	}
	if r.Parent != nil {
		size += 54
	}
	if r.Model != nil {
		size += 34 + jsonSize(r.Model.Provider) + jsonSize(r.Model.ID)
	}
	for _, tool := range r.Tools {
		size += 4 + len(tool)
	}
	if !r.StartedAt.IsZero() {
		size += 46
	}
	if r.Error != "" {
		size += 11 + jsonSize(r.Error)
	}
	if r.Failure != "" {
		size += 13 + len(r.Failure)
	}
	if r.Activity != nil {
		size += 70 + len(r.Activity.Name) + jsonSize(r.Activity.Label) + len(r.Activity.Input)
		if r.Activity.Tool != nil {
			size += 44 + len(r.Activity.Tool.Kind) + jsonSize(r.Activity.Tool.Title) + jsonSize(r.Activity.Tool.Extension)
		}
	}
	return size
}

type briefMessage Message

func (m *briefMessage) UnmarshalJSONFrom(dec *jsontext.Decoder) error {
	if _, err := dec.ReadToken(); err != nil {
		return err
	}
	for dec.PeekKind() != '}' {
		name, err := dec.ReadToken()
		if err != nil {
			return err
		}
		key := name.String()
		var field any
		switch key {
		case "role":
			field = &m.Role
		case "parts":
			field = &m.Parts
		case "edits":
			field = &m.Edits
		case "child":
			field = &m.Child
		case "call":
			field = &m.Call
		case "name":
			field = &m.Name
		case "outcome":
			field = &m.Outcome
		case "from":
			field = &m.From
		case "end":
			field = &m.End
		case "job":
			field = &m.Job
		case "answers":
			field = &m.Answers
		case "sent_by":
			field = &m.SentBy
		case "usage":
			field = &m.Usage
		case "calls":
			field = &m.Calls
		case "more_calls":
			field = &m.MoreCalls
		case "spans":
			field = &m.Spans
		}
		if field == nil || m.Role == RoleTool && (key == "parts" || key == "edits") {
			err = dec.SkipValue()
		} else {
			err = json.UnmarshalDecode(dec, field)
		}
		if err != nil {
			return err
		}
	}
	_, err := dec.ReadToken()
	return err
}

func readEntries(ctx context.Context, from store.Reader, chat id.Chat, ids []id.Entry, detail stepDetail) ([]store.Node[Message], error) {
	if detail == stepFull {
		return store.EntriesByID[Message](ctx, from, chat, ids)
	}
	return briefly(store.EntriesByID[briefMessage](ctx, from, chat, ids))
}

func readEntriesAfter(ctx context.Context, from store.Reader, chat id.Chat, after store.Sequence, detail stepDetail) ([]store.Node[Message], error) {
	if detail == stepFull {
		return store.EntriesAfter[Message](ctx, from, chat, after)
	}
	return briefly(store.EntriesAfter[briefMessage](ctx, from, chat, after))
}

func briefly(read []store.Node[briefMessage], err error) ([]store.Node[Message], error) {
	nodes := make([]store.Node[Message], len(read))
	for i, n := range read {
		nodes[i] = store.Node[Message]{ID: n.ID, Chat: n.Chat, Number: n.Number, Parent: n.Parent, Run: n.Run, At: n.At, Sequence: n.Sequence, Body: Message(n.Body)}
	}
	return nodes, err
}

func lastCall(message Message) (Part, bool) {
	for _, part := range slices.Backward(message.Parts) {
		if part.Type == PartToolCall {
			return part, true
		}
	}
	return Part{}, false
}

func spoken(message Message) string {
	var said []string
	for _, part := range message.Parts {
		if part.Type == PartText && part.Text != "" {
			said = append(said, part.Text)
		}
	}
	return strings.Join(said, "\n\n")
}

func opensTurn(path []store.Outlined, i int) bool {
	switch Role(path[i].Role) {
	case RoleUser:
		return true
	case RoleCompaction:
		return i > 0 && path[i-1].Run != path[i].Run
	}
	return false
}

type pathRange struct {
	path      []store.Outlined
	end       int
	truncated bool
	keep      []id.Entry
	detail    stepDetail
}

type pageResult struct {
	turns   []Turn
	pages   []turnPage
	earlier *id.Entry
	latest  []store.Outlined
}

func (p pageResult) named() (runs []id.Run) {
	for _, page := range p.pages {
		runs = append(runs, page.runs...)
	}
	return runs
}

// turnPage is what a page knows of a turn beside what it shows.
type turnPage struct {
	runs []id.Run
	size int
}

// pageStart is where the page of the last turns starts, which holds pageTurns
// of them within turnBytes, and always the last.
func pageStart(pages []turnPage) int {
	at, size := len(pages), 0
	for at > 0 && len(pages)-at < pageTurns && (at == len(pages) || size+pages[at-1].size <= turnBytes) {
		at--
		size += pages[at].size
	}
	return at
}

// page reads the turns before r.end, back to the earliest of r.keep that twice a
// page holds. The chat's latest turn comes without its steps.
func (c *Chats) page(ctx context.Context, from store.Reader, chat id.Chat, r pathRange, bodies *bodyCache) (pageResult, error) {
	var all [][]store.Outlined
	for i, entry := range r.path[:r.end] {
		if i == 0 || opensTurn(r.path, i) {
			all = append(all, nil)
		}
		all[len(all)-1] = append(all[len(all)-1], entry)
	}
	if len(all) == 0 {
		return pageResult{turns: []Turn{}}, nil
	}
	start, most, bytes := max(0, len(all)-pageTurns), pageTurns, turnBytes
	newest := all[max(0, len(all)-2*pageTurns):]
	keep := slices.IndexFunc(newest, func(turn []store.Outlined) bool { return slices.Contains(r.keep, turn[0].ID) })
	if keep >= 0 {
		keep += len(all) - len(newest)
		start, most, bytes = min(start, keep), 2*pageTurns, 2*turnBytes
	}
	branches, err := branchesOf(ctx, from, chat, all[start:])
	if err != nil {
		return pageResult{}, err
	}

	var result pageResult
	if r.end == len(r.path) {
		result.latest = all[len(all)-1]
	}
	outcomes := map[id.Entry]string{}
	at, unread, size := len(all), len(all), 0
	for at > start && len(result.turns) < most {
		if at == unread {
			var wanted, results []id.Entry
			for unread > start && (unread == at || len(wanted)+min(len(all[unread-1]), stepsRead) <= entryBatch) {
				unread--
				turn := all[unread]
				for i, entry := range turn {
					switch {
					case i == 0 || i >= len(turn)-stepsRead:
						wanted = append(wanted, entry.ID)
					case Role(entry.Role) == RoleTool:
						results = append(results, entry.ID)
					}
				}
			}
			if err := bodies.ensure(wanted); err != nil {
				return pageResult{}, err
			}
			ended, err := store.Outcomes(ctx, from, chat, results)
			if err != nil {
				return pageResult{}, err
			}
			maps.Copy(outcomes, ended)
		}
		turn, page := turnFrom(all[at-1], bodies.held, outcomes)
		turn.Branch = branches[turn.ID]
		if at < len(all) || result.latest == nil {
			turn.Work.Last = ""
		}
		page.size = turnJSONSize(&turn)
		if size += page.size; size > bytes && len(result.turns) > 0 {
			break
		}
		at--
		result.turns, result.pages = append(result.turns, turn), append(result.pages, page)
	}
	slices.Reverse(result.turns)
	slices.Reverse(result.pages)
	if keep >= 0 && at > keep {
		cut := pageStart(result.pages)
		if kept := slices.IndexFunc(result.turns, func(turn Turn) bool { return slices.Contains(r.keep, turn.ID) }); kept >= 0 {
			cut = min(cut, kept)
		}
		at, result.turns, result.pages = at+cut, result.turns[cut:], result.pages[cut:]
	}
	if at > 0 || r.truncated {
		result.earlier = &result.turns[0].ID
	}
	for i := range result.turns {
		if turn := &result.turns[i]; at+i < len(all)-1 || result.latest == nil {
			if turn.Steps, turn.Earlier, err = c.turnSteps(bodies, all[at+i], nil, "", r.detail, stepBytes); err != nil {
				return pageResult{}, err
			}
		}
	}
	return result, nil
}

func turnFrom(entries []store.Outlined, held map[id.Entry]*store.Node[Message], outcomes map[id.Entry]string) (Turn, turnPage) {
	first, last := held[entries[0].ID], held[entries[len(entries)-1].ID]
	turn := Turn{ID: first.ID, Run: last.Run, CreatedAt: first.At, Sequence: first.Sequence}
	if said := &first.Body; said.Role == RoleUser {
		turn.From, turn.End, turn.Job, turn.Answers, turn.SentBy = said.From, said.End, said.Job, said.Answers, said.SentBy
		for _, part := range said.Parts {
			if part.Type == PartFile {
				turn.Files = append(turn.Files, store.File{Path: part.Path, Name: part.Name, Mime: part.Mime, Size: part.Size})
			}
		}
		turn.Text, turn.Clipped = clip(spoken(*said), messageLimit)
	}
	var page turnPage
	var response *store.Node[Message]
	for _, entry := range entries {
		if !slices.Contains(page.runs, entry.Run) {
			page.runs = append(page.runs, entry.Run)
		}
		node := held[entry.ID]
		switch Role(entry.Role) {
		case RoleAssistant:
			turn.Work.Steps++
			response = node
		case RoleTool:
			turn.Work.Calls++
			outcome := Outcome(outcomes[entry.ID])
			if node != nil {
				outcome = node.Body.Outcome
			}
			if outcome != "" && outcome != OutcomeOK {
				turn.Work.Failed++
			}
		case RoleCompaction:
			turn.Work.Compacted = true
		}
	}
	if response != nil {
		if call, calls := lastCall(response.Body); calls {
			turn.Work.Last = label(call.Name, "", call.Input)
		} else if response == last {
			turn.Answer = answerFrom(response)
		}
	}
	return turn, page
}

// branchesOf finds the messages an edit made beside the ones that start turns.
func branchesOf(ctx context.Context, from store.Reader, chat id.Chat, turns [][]store.Outlined) (map[id.Entry]*Branch, error) {
	var parents []*id.Entry
	for _, turn := range turns {
		if Role(turn[0].Role) == RoleUser {
			parents = append(parents, turn[0].Parent)
		}
	}
	users, err := store.UserSiblings(ctx, from, chat, parents)
	if err != nil {
		return nil, err
	}
	beside := make(map[id.Entry][]id.Entry, len(users))
	for _, user := range users {
		var parent id.Entry
		if user.Parent != nil {
			parent = *user.Parent
		}
		beside[parent] = append(beside[parent], user.ID)
	}
	var tips map[id.Entry]id.Entry
	branches := map[id.Entry]*Branch{}
	for _, group := range beside {
		if len(group) < 2 {
			continue
		}
		if tips == nil {
			if tips, err = branchTips(ctx, from, chat); err != nil {
				return nil, err
			}
		}
		for i, message := range group {
			branch := &Branch{Index: i + 1, Count: len(group)}
			if i > 0 {
				branch.Prev = new(tips[group[i-1]])
			}
			if i+1 < len(group) {
				branch.Next = new(tips[group[i+1]])
			}
			branches[message] = branch
		}
	}
	return branches, nil
}

func branchTips(ctx context.Context, from store.Reader, chat id.Chat) (map[id.Entry]id.Entry, error) {
	all, err := store.ChatOutline(ctx, from, chat)
	if err != nil {
		return nil, err
	}
	tips := make(map[id.Entry]store.Outlined, len(all))
	for _, entry := range slices.Backward(all) {
		tip, ok := tips[entry.ID]
		if !ok {
			tip = entry
			tips[entry.ID] = tip
		}
		if entry.Parent == nil {
			continue
		}
		if above, ok := tips[*entry.Parent]; !ok || tip.Number > above.Number {
			tips[*entry.Parent] = tip
		}
	}
	ids := make(map[id.Entry]id.Entry, len(tips))
	for entry, tip := range tips {
		ids[entry] = tip.ID
	}
	return ids, nil
}

func views(ctx context.Context, from store.Reader, runs []store.Run, ends map[id.Run]int) ([]RunView, error) {
	var tipIDs []id.Run
	for _, run := range runs {
		if !run.Status.Live() {
			if _, onPath := ends[run.ID]; onPath {
				tipIDs = append(tipIDs, run.ID)
			}
		}
	}
	tips, err := store.RunTips(ctx, from, tipIDs)
	if err != nil {
		return nil, err
	}

	shown := make([]RunView, len(runs))
	for i, run := range runs {
		view := RunView{ID: run.ID, CreatedAt: run.CreatedAt}
		if !run.Status.Live() {
			if end, ok := ends[run.ID]; ok && end < tips[run.ID] {
				view.Partial = true
				shown[i] = view
				continue
			}
		}

		view.Status = run.Status
		view.Error, _ = clip(run.Error, errorLimit)
		view.Failure = run.Failure
		view.EndedAt, view.Before, view.After, view.Usage = run.EndedAt, run.Before, run.After, run.Usage
		if run.Failure == store.FailureQuota {
			view.ResetsAt = run.ResetsAt
		}
		if view.Observation, err = observationOf(run); err != nil {
			return nil, err
		}

		if run.Changes != nil {
			card := Card{Before: run.Changes.Before, After: run.Changes.After, Files: []store.ChangedFile{}}
			paths := cardBytes
			for _, file := range run.Changes.Files {
				card.Added += file.Added
				card.Removed += file.Removed
				if len(card.Files) < cardFiles && paths >= 0 {
					if paths -= jsonSize(file.Path) + 40; paths >= 0 {
						card.Files = append(card.Files, file)
					}
				}
			}
			card.More = len(run.Changes.Files) - len(card.Files)
			view.Changes = &card
		}
		shown[i] = view
	}
	return shown, nil
}
