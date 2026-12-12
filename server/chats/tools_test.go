package chats_test

import "testing"

func TestAChatKeepsTheToolKindsItWasMadeWith(t *testing.T) {
	t.Parallel()

	s := start(t)
	s.chat = newID("chat")
	want := []string{"read", "search"}
	s.Owner().Call("chats.create", params{"id": s.chat, "tools": want}).AssertOK()

	s.say("look", "steer")
	s.claims()
	s.held.Equals("tools", want)
	answer := s.held.Reply("found it")
	s.held.Finish()
	s.Owner().Call("chats.read", params{"chat": s.chat}).JSON().Equals("chat.tools", want)

	forked := newID("chat")
	s.Owner().Call("chats.fork", params{"chat": s.chat, "id": forked, "entry": answer}).AssertOK()
	s.send(forked, "and now?", "")
	s.claims()
	s.held.Equals("tools", want)
}
