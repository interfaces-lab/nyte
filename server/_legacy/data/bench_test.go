package data

import (
	"testing"

	"github.com/interfaces-lab/nyte/server/proto"
)

func BenchmarkTicketsIssueRedeem(b *testing.B) {
	tickets := NewTickets()
	scope := Scope{Client: "c1", Subprotocol: proto.DataTerminalV1}

	for range 100 {
		tickets.Issue(scope)
	}

	b.ReportAllocs()

	for b.Loop() {
		k, _ := tickets.Issue(scope)
		_, _ = tickets.Redeem(k, proto.DataTerminalV1)
	}
}
