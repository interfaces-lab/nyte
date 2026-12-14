package broker_test

import (
	"slices"
	"testing"

	"github.com/interfaces-lab/nyte/server/nytetest"
)

// reading are the tool kinds a side chat may use: those that only read.
var reading = []string{"fetch", "list", "read", "render", "script", "search"}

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

	reads := []string{"read", "list", "code_definition"}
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

	side.Equals("tools", reading)
	for _, name := range changes[:2] {
		refused := side.used(name, params{"command": "touch made", "path": "made", "new": "x"})
		if want := "This chat can't use " + name + " tools."; refused.Outcome != "error" || refused.text() != want {
			t.Errorf("a side chat's call to %s answered %q (%s), want the error %q", name, refused.text(), refused.Outcome, want)
		}
	}

	for _, name := range reachingChats {
		if slices.Contains(offered, name) {
			t.Errorf("a side chat's run is offered %q, which holds %s: a side chat starts no agents", offered, name)
		}
	}
}
