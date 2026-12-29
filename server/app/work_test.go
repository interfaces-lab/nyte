package app_test

import (
	"testing"

	"github.com/interfaces-lab/nyte/server/internal/nytetest"
	"github.com/interfaces-lab/nyte/server/internal/nytetest/enginetest"
)

func TestServerWorkDoesNotWarnAboutLosingASavedSubagentResult(t *testing.T) {
	t.Parallel()

	r := nytetest.New(t)
	engine := enginetest.New(r)
	chat := newChat(r)
	sendTo(t, r, chat)
	parent := engine.Claim()
	child := engine.Delegate(params{"chat": chat, "task": "read", "background": true})
	child.Reply("done")
	r.Owner().Call("server.work", nil).JSON().Count("runs", 2)
	child.Call("runs.outcome", params{}).AssertOK()
	r.Owner().Call("server.work", nil).JSON().Count("runs", 1).Equals("runs.0.id", parent.ID)
}
