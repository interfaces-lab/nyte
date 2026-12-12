package broker_test

import (
	"slices"
	"testing"

	"github.com/interfaces-lab/nyte/server/nytetest"
)

const readOnly = "This chat belongs to a side chat, which is read-only: it can't edit files, run commands or use tools that change things. Tell the user they can do this from the main chat."

func (c *turn) offered() []string {
	c.t.Helper()
	var names []string
	for _, listed := range c.owner.Call("tools.list", params{"run": c.ID}).Decode[[]struct {
		Name string `json:"name"`
	}]("tools") {
		names = append(names, listed.Name)
	}
	return names
}

func (s *session) beside(chat string) *turn {
	s.t.Helper()
	side := nytetest.NewID("chat")
	s.owner.Call("chats.create", params{"id": side, "side_of": chat}).AssertOK()
	s.owner.Call("chats.send", params{"chat": side, "id": nytetest.NewID("entry"), "text": "what is it doing?"}).AssertOK()
	return s.next()
}

func TestASideChatOnlyReads(t *testing.T) {
	t.Parallel()

	reads := []string{"read", "list", "delegate", "code_definition"}
	changes := []string{"shell", "edit", "job", "code_rename", "thread_start"}

	r := connect(t)
	main := r.start("go", params{"folder": realTempDir(t)})
	for _, name := range slices.Concat(reads, changes) {
		if !slices.Contains(main.offered(), name) {
			t.Errorf("a chat's run is offered %q, want it to hold %s", main.offered(), name)
		}
	}
	main.Finish()

	side := r.beside(main.Chat)
	offered := side.offered()
	for _, name := range reads {
		if !slices.Contains(offered, name) {
			t.Errorf("a side chat's run is offered %q, want it to hold %s, which only reads", offered, name)
		}
	}
	for _, name := range changes {
		if slices.Contains(offered, name) {
			t.Errorf("a side chat's run is offered %q, which holds %s", offered, name)
		}
	}

	for _, name := range changes[:2] {
		refused := side.used(name, params{"command": "touch made", "path": "made", "new": "x"})
		if refused.Outcome != "error" || refused.text() != readOnly {
			t.Errorf("a side chat's call to %s answered %q (%s), want an error saying it is read-only", name, refused.text(), refused.Outcome)
		}
	}

	child, subagent := side.delegates("look around")
	subagent.Equals("read_only", true)
	if offered := subagent.offered(); slices.Contains(offered, "shell") {
		t.Errorf("subagent %s of a side chat is offered %q, which holds shell", child, offered)
	}
	refused := subagent.used("shell", params{"command": "true"})
	if refused.Outcome != "error" || refused.text() != readOnly {
		t.Errorf("a side chat's subagent's shell call answered %q (%s), want an error saying it is read-only", refused.text(), refused.Outcome)
	}
}
