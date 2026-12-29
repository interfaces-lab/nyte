package imports_test

import (
	"context"
	"encoding/json/jsontext"
	"encoding/json/v2"
	"fmt"
	"maps"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/internal/nytetest"
	"github.com/interfaces-lab/nyte/server/modules/imports"
)

type params = nytetest.Params

const (
	claudeID    = "1a2b3c4d-0000-4000-8000-000000000001"
	codexID     = "019a0000-0000-7000-8000-000000000002"
	archivedID  = "019a0000-0000-7000-8000-000000000003"
	untitledID  = "1a2b3c4d-0000-4000-8000-000000000004"
	sidechainID = "1a2b3c4d-0000-4000-8000-000000000005"
	printID     = "1a2b3c4d-0000-4000-8000-000000000006"
	execID      = "019a0000-0000-7000-8000-000000000007"
	subagentID  = "019a0000-0000-7000-8000-000000000008"
	nyteID      = "019a0000-0000-7000-8000-000000000009"
	oldID       = "1a2b3c4d-0000-4000-8000-000000000010"
	silentID    = "1a2b3c4d-0000-4000-8000-000000000011"
)

// machine is an isolated machine's Claude Code and Codex: their homes, the
// folders their sessions ran in, and a temporary folder of its own.
type machine struct {
	t      *testing.T
	app    *nytetest.App
	claude string
	codex  string
	tmp    string
	now    time.Time
}

// newMachine starts a server whose owner's ~/.claude and ~/.codex are empty and
// whose temporary folder is its own, so the folders its sessions ran in aren't
// temporary. It sets environment variables, so its tests run one at a time.
func newMachine(t *testing.T) *machine {
	t.Helper()
	app := nytetest.New(t)
	m := &machine{t: t, app: app, claude: filepath.Join(app.UserHome(), ".claude"), codex: filepath.Join(app.UserHome(), ".codex"), tmp: filepath.Join(app.Home(), "tmp"), now: time.Now()}
	t.Setenv("CLAUDE_CONFIG_DIR", "")
	t.Setenv("CODEX_HOME", "")
	t.Setenv("TMPDIR", m.tmp)
	m.folder("tmp")
	return m
}

func (m *machine) folder(name string) string {
	m.t.Helper()
	path := filepath.Join(m.app.Home(), name)
	if err := os.MkdirAll(path, 0o700); err != nil {
		m.t.Fatal(err)
	}
	return path
}

func (m *machine) write(path string, records []any, age time.Duration) {
	m.t.Helper()
	var lines []string
	for _, record := range records {
		line, err := json.Marshal(record)
		if err != nil {
			m.t.Fatal(err)
		}
		lines = append(lines, string(line))
	}
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		m.t.Fatal(err)
	}
	if err := os.WriteFile(path, []byte(strings.Join(lines, "\n")+"\n"), 0o600); err != nil {
		m.t.Fatal(err)
	}
	at := m.now.Add(-age)
	if err := os.Chtimes(path, at, at); err != nil {
		m.t.Fatal(err)
	}
}

func (m *machine) claudeSession(id, folder string, age time.Duration, records ...any) {
	m.t.Helper()
	slug := strings.Map(func(r rune) rune {
		if r == '/' || r == '.' {
			return '-'
		}
		return r
	}, folder)
	m.write(filepath.Join(m.claude, "projects", slug, id+".jsonl"), records, age)
}

func claudeUser(folder, text string, extra ...string) params {
	record := params{"type": "user", "cwd": folder, "entrypoint": "cli", "isSidechain": false, "message": params{"role": "user", "content": text}}
	for at := 0; at+1 < len(extra); at += 2 {
		record[extra[at]] = extra[at+1]
	}
	return record
}

func (m *machine) codexSession(id, folder string, age time.Duration, meta params, prompt string) {
	m.t.Helper()
	payload := params{"id": id, "cwd": folder, "originator": "codex_cli_rs", "source": "cli"}
	maps.Copy(payload, meta)
	day := m.now.Add(-age)
	path := filepath.Join(m.codex, "sessions", day.Format("2006"), day.Format("01"), day.Format("02"), "rollout-"+day.UTC().Format("2006-01-02T15-04-05")+"-"+id+".jsonl")
	if meta["archived"] != nil {
		delete(payload, "archived")
		path = filepath.Join(m.codex, "archived_sessions", filepath.Base(path))
	}
	// Codex now saves the items it completes; an archived session here is of an older Codex, which saved events.
	said := params{"type": "event_msg", "payload": params{"type": "item_completed", "item": params{"type": "UserMessage", "id": "item_1", "content": []params{{"type": "text", "text": prompt}}}}}
	if meta["archived"] != nil {
		said = params{"type": "event_msg", "payload": params{"type": "user_message", "message": prompt}}
	}
	m.write(path, []any{params{"type": "session_meta", "payload": payload}, said}, age)
}

func scanned(m *machine, p params) []imports.Session {
	m.t.Helper()
	return m.app.Owner().Call("imports.scan", p).Decode[[]imports.Session]("sessions")
}

func ids(sessions []imports.Session) []string {
	var listed []string
	for _, s := range sessions {
		listed = append(listed, s.ID)
	}
	return listed
}

func TestScanListsTheSessionsOfTheLast30DaysNewestFirstWithWhereTheyRan(t *testing.T) { //nolint:paralleltest // newMachine sets environment variables.
	m := newMachine(t)
	app, api := m.folder("app"), m.folder("api")

	m.claudeSession(claudeID, app, time.Hour,
		params{"type": "file-history-snapshot"},
		claudeUser(app, "<command-name>/init</command-name><command-args></command-args>"),
		claudeUser(app, "Fix the login form\nIt drops the password when the page reloads, every time."),
		params{"type": "assistant", "cwd": app, "message": params{"role": "assistant", "model": "claude-opus-4-5", "content": []params{{"type": "text", "text": "On it."}}}},
		params{"type": "custom-title", "customTitle": "Login form"},
	)
	m.claudeSession(untitledID, app, 3*time.Hour, claudeUser(app, strings.Repeat("word ", 30)))
	m.codexSession(codexID, api, 2*time.Hour, nil, "Add pagination")
	m.codexSession(archivedID, api, 4*time.Hour, params{"archived": true}, "Old idea")
	m.write(filepath.Join(m.codex, "session_index.jsonl"), []any{params{"id": codexID, "thread_name": "First name"}, params{"id": codexID, "thread_name": "Pagination"}}, 0)

	m.claudeSession(printID, app, time.Hour, claudeUser(app, "Summarize", "entrypoint", "sdk-cli"))
	m.claudeSession(silentID, app, time.Hour, claudeUser(app, "<local-command-stdout>ok</local-command-stdout>"))
	m.codexSession(execID, api, time.Hour, params{"source": "exec", "originator": "codex_exec"}, "Lint")
	m.codexSession(subagentID, api, time.Hour, params{"source": params{"subagent": "review"}}, "Review")
	m.codexSession(nyteID, api, time.Hour, params{"originator": "nyte"}, "From Nyte")
	m.claudeSession(oldID, app, 40*24*time.Hour, claudeUser(app, "Long ago"))
	m.claudeSession(sidechainID, app, time.Hour, params{"type": "user", "cwd": app, "isSidechain": true, "message": params{"role": "user", "content": "Search the repo"}})

	sessions := scanned(m, params{})
	if got, want := ids(sessions), []string{claudeID, codexID, untitledID, archivedID}; !slices.Equal(got, want) {
		t.Fatalf("imports.scan lists %v, want %v", got, want)
	}
	want := []imports.Session{
		{Provider: "claude-code", ID: claudeID, Folder: app, Title: "Login form", UpdatedAt: m.now.Add(-time.Hour).UnixMilli(), Continuable: true},
		{Provider: "codex-cli", ID: codexID, Folder: api, Title: "Pagination", UpdatedAt: m.now.Add(-2 * time.Hour).UnixMilli(), Continuable: true},
		{Provider: "claude-code", ID: untitledID, Folder: app, Title: strings.TrimSpace(strings.Repeat("word ", 12)) + "…", UpdatedAt: m.now.Add(-3 * time.Hour).UnixMilli(), Continuable: true},
		{Provider: "codex-cli", ID: archivedID, Folder: api, Title: "Old idea", UpdatedAt: m.now.Add(-4 * time.Hour).UnixMilli(), Continuable: true},
	}
	if !slices.Equal(sessions, want) {
		t.Errorf("imports.scan lists\n%+v\nwant\n%+v", sessions, want)
	}

	if got := ids(scanned(m, params{"since": m.now.Add(-150 * time.Minute).UnixMilli()})); !slices.Equal(got, []string{claudeID, codexID}) {
		t.Errorf("imports.scan since 150 minutes ago lists %v", got)
	}
	if got := ids(scanned(m, params{"since": m.now.Add(-50 * 24 * time.Hour).UnixMilli()})); !slices.Contains(got, oldID) {
		t.Errorf("imports.scan since 50 days ago lists %v, without the session of 40 days ago", got)
	}
}

func TestASessionInAFolderThatIsGoneOrTemporaryIsntContinuable(t *testing.T) { //nolint:paralleltest // newMachine sets environment variables.
	m := newMachine(t)
	gone := filepath.Join(m.app.Home(), "gone")
	scratch := m.folder("tmp/scratch")
	handoff := m.folder("tmp/nyte-handoff-0b7e")
	m.claudeSession(claudeID, gone, time.Hour, claudeUser(gone, "Hello"))
	m.claudeSession(untitledID, scratch, 2*time.Hour, claudeUser(scratch, "Hello"))
	m.codexSession(codexID, handoff, 3*time.Hour, nil, "Hello")

	sessions := scanned(m, params{})
	if len(sessions) != 3 || slices.ContainsFunc(sessions, func(s imports.Session) bool { return s.Continuable }) {
		t.Fatalf("imports.scan lists %+v, want three sessions none continuable", sessions)
	}

	result := m.app.Owner().Call("imports.run", params{"sessions": []params{{"provider": "claude-code", "id": claudeID}, {"provider": "claude-code", "id": untitledID}, {"provider": "codex-cli", "id": codexID}}}).JSON()
	result.Count("chats", 0).Count("failed", 3)
	for at, want := range []string{"its folder is gone", "it ran in a temporary folder", "it ran in a folder Nyte made to hand a chat over"} {
		result.Equals(fmt.Sprintf("failed.%d.message", at), want)
	}
}

func TestSessionsNytesChatsRanAreLeftOut(t *testing.T) { //nolint:paralleltest // newMachine sets environment variables.
	m := newMachine(t)
	app := m.folder("app")
	m.claudeSession(claudeID, app, time.Hour, claudeUser(app, "Hello"))
	m.codexSession(codexID, app, 2*time.Hour, nil, "Hello")
	checkpoint := fmt.Sprintf(`{"session":%q,"cwd":%q}`, claudeID, app)
	m.app.Engine().Call("blobs.write", params{"name": "sessions/claude-code/" + nytetest.NewID("chat"), "value": checkpoint}).AssertOK()

	if got := ids(scanned(m, params{})); !slices.Equal(got, []string{codexID}) {
		t.Errorf("imports.scan lists %v, want the session Nyte's chat ran left out", got)
	}
	m.app.Owner().Call("imports.run", params{"sessions": []params{{"provider": "claude-code", "id": claudeID}}}).JSON().
		Count("chats", 0).Equals("failed.0.message", "it ran in one of Nyte's chats")
}

// reader serves imports.read as the engine does, saying what the session holds.
type reader struct {
	reads atomic.Int32
	said  []params
	model string
}

func (r *reader) serve(m *machine) {
	m.app.Engine().Serve(func(_ context.Context, method string, input jsontext.Value, emit func(any) error) (any, error) {
		if method != "imports.read" {
			return nil, &api.Error{Code: api.CodeNotFound, Message: "this engine doesn't do " + method}
		}
		var asked struct {
			Path   string `json:"path"`
			Folder string `json:"folder"`
		}
		if err := json.Unmarshal(input, &asked); err != nil {
			return nil, err
		}
		if _, err := os.Stat(asked.Path); err != nil || asked.Folder == "" {
			return nil, &api.Error{Code: api.CodeBadRequest, Message: fmt.Sprintf("asked to read %+v", asked)}
		}
		r.reads.Add(1)
		for _, said := range r.said {
			if err := emit(said); err != nil {
				return nil, err
			}
		}
		return params{"model": r.model}, nil
	}, "imports")
}

func TestAnImportedChatHoldsTheTranscriptAndItsNextRunGoesOnInTheSession(t *testing.T) { //nolint:paralleltest // newMachine sets environment variables.
	m := newMachine(t)
	app := m.folder("app")
	m.claudeSession(claudeID, app, time.Hour, claudeUser(app, "Fix the login form"), params{"type": "custom-title", "customTitle": "Login form"})
	m.app.Engine().Call("engine.publish", params{"providers": []params{{
		"id": "claude-code", "name": "Claude Code", "kind": "harness", "configured": true, "sign_in": []params{}, "accounts": []params{},
		"models": []params{{"id": "default", "name": "Default"}, {"id": "opus", "name": "Opus"}},
	}}}).AssertOK()
	start := m.now.Add(-2 * time.Hour).UnixMilli()
	r := &reader{model: "claude-opus-4-5-20251101", said: []params{
		{"at": start, "role": "user", "parts": []params{{"type": "text", "text": "Fix the login form"}}},
		{"at": start + 1000, "role": "assistant", "parts": []params{{"type": "thinking", "text": "Read it first."}, {"type": "tool_call", "id": "toolu_1", "name": "read", "input": params{"path": app + "/form.ts"}}}},
		{"at": start + 2000, "role": "tool", "call": "toolu_1", "parts": []params{{"type": "text", "text": "export {}"}}},
		{"at": start + 2500, "role": "tool", "call": "toolu_9", "parts": []params{{"type": "text", "text": "a result with no call"}}},
		{"at": start + 3000, "role": "assistant", "parts": []params{{"type": "tool_call", "id": "toolu_2", "name": "shell", "input": params{"command": "npm test"}}}},
		{"at": start + 4000, "role": "user", "parts": []params{{"type": "text", "text": "Go on"}}},
		{"at": start + 5000, "role": "assistant", "parts": []params{{"type": "text", "text": "Fixed."}}},
	}}
	r.serve(m)

	run := func() *nytetest.JSON {
		return m.app.Owner().Call("imports.run", params{"sessions": []params{{"provider": "claude-code", "id": claudeID}, {"provider": "claude-code", "id": claudeID}}}).JSON()
	}
	first := run().Count("chats", 1).Count("failed", 0).Equals("chats.0.provider", "claude-code").Equals("chats.0.id", claudeID)
	chat := first.String("chats.0.chat")
	if chat != imports.ChatOf("claude-code", claudeID).String() {
		t.Errorf("the chat is %s, want the one its session names", chat)
	}
	run().Count("chats", 1).Count("failed", 0).Equals("chats.0.chat", chat)
	if reads := r.reads.Load(); reads != 1 {
		t.Errorf("two imports read the session %d times, want once", reads)
	}
	if got := ids(scanned(m, params{})); len(got) != 0 {
		t.Errorf("imports.scan lists %v after the import, want it left out", got)
	}

	m.app.Owner().Call("chats.list", params{}).JSON().
		Count("chats", 1).
		Equals("chats.0.id", chat).
		Equals("chats.0.title", "Login form").
		Equals("chats.0.folder", app).
		Missing("chats.0.unread").
		Equals("chats.0.updated_at", time.UnixMilli(start+5000).UTC().Format(time.RFC3339Nano))
	m.app.Owner().Watch("workspaces.watch", params{}).Next().Count("workspaces", 1).Equals("workspaces.0.path", app)

	blob := m.app.Engine().Call("blobs.read", params{"name": "sessions/claude-code/" + chat}).String("value")
	var checkpoint struct {
		Session   string `json:"session"`
		CWD       string `json:"cwd"`
		LastEntry string `json:"lastEntry"`
	}
	if err := json.Unmarshal([]byte(blob), &checkpoint); err != nil || checkpoint.Session != claudeID || checkpoint.CWD != app {
		t.Fatalf("the checkpoint is %s, want the session and its folder", blob)
	}

	message := nytetest.NewID("entry")
	m.app.Owner().Call("chats.send", params{"chat": chat, "id": message, "text": "And the signup form?"}).AssertOK()
	claimed := m.app.Engine().Watch("runs.claim", params{"wait": true}).Next()
	claimed.Equals("model.provider", "claude-code").Equals("model.id", "opus").Equals("chat.folder", app)
	type entry struct {
		ID      string `json:"id"`
		Message struct {
			Role    string `json:"role"`
			Call    string `json:"call"`
			Outcome string `json:"outcome"`
			Parts   []struct {
				Type string `json:"type"`
				Text string `json:"text"`
				Name string `json:"name"`
			} `json:"parts"`
		} `json:"message"`
	}
	history := claimed.Decode[[]entry]("history")
	var said []string
	for _, e := range history {
		line := []string{e.Message.Role}
		for _, part := range e.Message.Parts {
			line = append(line, part.Type+":"+part.Text+part.Name)
		}
		if e.Message.Call != "" {
			line = append(line, e.Message.Call+"="+e.Message.Outcome)
		}
		said = append(said, strings.Join(line, " "))
	}
	want := []string{
		"user text:Fix the login form",
		"assistant thinking:Read it first. tool_call:read",
		"tool text:export {} toolu_1=ok",
		"assistant tool_call:shell",
		"tool text:No result was saved for this call. The tool may or may not have run. toolu_2=unknown",
		"user text:Go on",
		"assistant text:Fixed.",
		"user text:And the signup form?",
	}
	if !slices.Equal(said, want) {
		t.Fatalf("the next run's history is\n%s\nwant\n%s", strings.Join(said, "\n"), strings.Join(want, "\n"))
	}
	// The engine goes on in the checkpoint's session when its last entry is the one before the new message.
	if last := history[len(history)-2].ID; checkpoint.LastEntry != last || history[len(history)-1].ID != message {
		t.Errorf("the checkpoint's last entry is %s, want %s, the last before the new message", checkpoint.LastEntry, last)
	}
}

func TestImportRefusesWhatItCantBringIn(t *testing.T) { //nolint:paralleltest // newMachine sets environment variables.
	m := newMachine(t)
	app := m.folder("app")
	m.claudeSession(claudeID, app, time.Hour, claudeUser(app, "Hello"))
	m.claudeSession(printID, app, time.Hour, claudeUser(app, "Summarize", "entrypoint", "sdk-cli"))
	m.codexSession(codexID, app, time.Hour, nil, "Hello")
	sessions := []params{{"provider": "claude-code", "id": claudeID}, {"provider": "claude-code", "id": printID}, {"provider": "claude-code", "id": oldID}}

	m.app.Owner().Call("imports.run", params{"sessions": sessions}).JSON().
		Count("chats", 0).
		Where("failed.0.message", func(s string) bool {
			return strings.HasPrefix(s, "the engine couldn't read it: The engine isn't connected")
		}).
		Equals("failed.1.message", "it is a run of claude -p or the Agent SDK, not a chat").
		Equals("failed.2.message", "no session of this agent with this ID is on the server's machine")

	r := &reader{model: "sonnet", said: []params{{"at": m.now.UnixMilli(), "role": "user", "parts": []params{{"type": "text", "text": "Hello"}}}}}
	r.serve(m)
	both := []params{{"provider": "claude-code", "id": claudeID}, {"provider": "codex-cli", "id": codexID}}
	chat := m.app.Owner().Call("imports.run", params{"sessions": both}).JSON().Count("chats", 2).String("chats.0.chat")
	m.app.Owner().Call("chats.delete", params{"chat": chat}).AssertOK()

	if got := ids(scanned(m, params{})); len(got) != 0 {
		t.Errorf("imports.scan lists %v, want the session whose chat was deleted left out", got)
	}
	m.app.Owner().Call("imports.run", params{"sessions": both[:1]}).JSON().
		Count("chats", 0).Equals("failed.0.message", fmt.Sprintf("it was imported as chat %s, which was deleted", chat))
}

func TestScanSkipsForkedCheckpointTurnSessions(t *testing.T) { //nolint:paralleltest // newMachine sets environment variables.
	m := newMachine(t)
	app := m.folder("app")
	m.claudeSession(claudeID, app, time.Hour, claudeUser(app, "Original branch"))
	m.claudeSession(oldID, app, time.Hour, claudeUser(app, "Forked branch"))
	checkpoint := fmt.Sprintf(`{"session":%q,"cwd":%q,"turns":[{"entry":"entry_1","session":%q,"at":"u1"},{"entry":"entry_2","session":%q,"at":"u2"}]}`, oldID, app, claudeID, oldID)
	m.app.Engine().Call("blobs.write", params{"name": "sessions/claude-code/" + nytetest.NewID("chat"), "value": checkpoint}).AssertOK()

	if got := ids(scanned(m, params{})); len(got) != 0 {
		t.Errorf("imports.scan lists %v, want sessions referenced in checkpoint turns left out", got)
	}
}
