package chats_test

import (
	"testing"

	"github.com/interfaces-lab/nyte/server/api"
)

func TestAnIdleEngineWaitsForTheLastTranscriptToClose(t *testing.T) {
	t.Parallel()

	s := play(t)
	chat := params{"chat": s.chat}
	s.Engine().Call("chats.unwatched", chat).AssertOK()

	full := s.Owner().Watch("turns.watch", chat)
	full.Next()
	client := s.Owner().Dial()
	brief := client.Watch("turns.watch", params{"chat": s.chat, "brief": true})
	brief.Next()
	wait := s.Engine().Watch("chats.unwatched", chat)
	full.Cancel()
	full.End()

	s.Engine().Call("chats.unwatched", params{"chat": s.create()}).AssertOK()
	if wait.Answered() {
		t.Fatal("the engine released a chat another client was still watching")
	}
	client.Close()
	wait.End().AssertOK()
	s.Owner().Call("chats.unwatched", chat).AssertCode(api.CodeDenied)
}
