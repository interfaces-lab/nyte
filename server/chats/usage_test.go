package chats_test

import (
	"math"
	"testing"
	"time"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/internal/nytetest"
)

type usageList struct {
	Entries []struct {
		Day   string `json:"day"`
		Chat  string `json:"chat"`
		Usage struct {
			Input  int64   `json:"input"`
			Output int64   `json:"output"`
			Cost   float64 `json:"cost"`
		} `json:"usage"`
	} `json:"entries"`
	Chats []struct {
		ID     string `json:"id"`
		Title  string `json:"title"`
		Folder string `json:"folder"`
	} `json:"chats"`
	First string `json:"first"`
}

func (s *scene) spend(chat string, cost float64) {
	s.t.Helper()

	s.send(chat, "count it", "")
	s.claims()
	s.held.Call("runs.append", params{"id": newID("entry"), "parts": said("counted"), "usage": params{"input": 100, "output": 10, "cost": cost}}).AssertOK()
	s.held.Finish()
}

func TestUsageCountsEachRunOnceTowardTheChatTheOwnerStarted(t *testing.T) {
	t.Parallel()

	s := play(t)
	s.spend(s.chat, 0.01)
	side := s.side(s.chat)
	s.spend(side, 0.02)
	s.Owner().Call("chats.fork", params{"chat": s.chat, "id": newID("chat")}).AssertOK()

	read := s.Owner().Call("usage.list", params{"zone": "UTC"}).Decode[usageList]("")

	if len(read.Entries) != 1 {
		t.Fatalf("usage.list has the entries %+v, want one: the side chat's run counts toward its chat, and the fork's copy not at all", read.Entries)
	}
	got := read.Entries[0]
	if got.Chat != s.chat || got.Day != read.First || got.Usage.Input != 200 || got.Usage.Output != 20 || math.Abs(got.Usage.Cost-0.03) > 1e-9 {
		t.Errorf("the entry is %+v, want both runs added up for %s on %s", got, s.chat, read.First)
	}
	if len(read.Chats) != 1 || read.Chats[0].ID != s.chat || read.Chats[0].Title != "count it" {
		t.Errorf("usage.list names the chats %+v, want only %s, titled by its first message", read.Chats, s.chat)
	}

	first, err := time.Parse("2006-01-02", read.First)
	if err != nil {
		t.Fatalf("first is %q, not a day: %v", read.First, err)
	}
	before := first.AddDate(0, 0, -1).Format("2006-01-02")
	earlier := s.Owner().Call("usage.list", params{"zone": "UTC", "since": before, "until": before}).Decode[usageList]("")
	if len(earlier.Entries) != 0 || earlier.First != read.First {
		t.Errorf("the day before the first spend reads %+v, want nothing spent and first still %s", earlier, read.First)
	}

	s.Owner().Call("usage.list", params{"since": read.First, "until": before}).AssertCode(api.CodeBadRequest)
	s.Owner().Call("usage.list", params{"zone": "Nowhere/Atlantis"}).AssertCode(api.CodeBadRequest)
	s.Owner().Call("usage.list", params{"since": "yesterday"}).AssertCode(api.CodeBadRequest)
}

func TestUsageOfOneChatCountsItsTreeAndNoOtherChat(t *testing.T) {
	t.Parallel()

	s := play(t)
	s.spend(s.chat, 0.01)
	side := s.side(s.chat)
	s.spend(side, 0.02)
	other := newID("chat")
	s.Owner().Call("chats.create", params{"id": other}).AssertOK()
	s.spend(other, 0.04)

	read := s.Owner().Call("usage.list", params{"zone": "UTC", "chat": s.chat}).Decode[usageList]("")
	if len(read.Entries) != 1 || read.Entries[0].Chat != s.chat || math.Abs(read.Entries[0].Usage.Cost-0.03) > 1e-9 {
		t.Errorf("the chat's usage has the entries %+v, want its run and its side chat's added up, and no other chat's", read.Entries)
	}
	if len(read.Chats) != 1 || read.Chats[0].ID != s.chat {
		t.Errorf("the chat's usage names the chats %+v, want only %s", read.Chats, s.chat)
	}
}

func TestUsageCountsWhatNoMessageCarries(t *testing.T) {
	t.Parallel()

	s := play(t)
	s.send(s.chat, "count it", "")
	s.claims()
	s.held.Call("runs.append", params{"id": newID("entry"), "parts": said("counted"), "usage": params{"input": 100}}).AssertOK()
	s.held.Call("runs.spend", params{"usage": params{"output": 10, "cost": 0.01}}).AssertOK()
	s.held.Finish()

	read := s.Owner().Call("usage.list", params{"zone": "UTC"}).Decode[usageList]("")
	if len(read.Entries) != 1 || read.Entries[0].Usage.Input != 100 || read.Entries[0].Usage.Output != 10 || math.Abs(read.Entries[0].Usage.Cost-0.01) > 1e-9 {
		t.Errorf("usage.list has the entries %+v, want one with the message's 100 tokens in and the 10 out and cost given apart", read.Entries)
	}
}

func TestUsageIsEmptyBeforeAnyRunSpends(t *testing.T) {
	t.Parallel()

	read := nytetest.New(t).Owner().Call("usage.list", params{}).Decode[usageList]("")
	if len(read.Entries) != 0 || len(read.Chats) != 0 || read.First != "" {
		t.Errorf("a new server's usage reads %+v, want nothing", read)
	}
}
