package main

import (
	"testing"

	"tailscale.com/ipn/ipnstate"
	"tailscale.com/tailcfg"
)

func TestDescribeRunningWaitsForSelfAndTailnet(t *testing.T) {
	t.Parallel()

	self := &ipnstate.PeerStatus{DNSName: "phone.example.ts.net.", UserID: 7}
	tailnet := &ipnstate.TailnetStatus{Name: "example.com"}
	users := map[tailcfg.UserID]tailcfg.UserProfile{7: {LoginName: "person@example.com"}}

	cases := []struct {
		name string
		now  ipnstate.Status
		want Status
	}{
		{
			name: "no self yet",
			now:  ipnstate.Status{BackendState: "Running", CurrentTailnet: tailnet, User: users},
			want: Status{State: stateStarting},
		},
		{
			name: "no tailnet yet",
			now:  ipnstate.Status{BackendState: "Running", Self: self, User: users},
			want: Status{State: stateStarting},
		},
		{
			name: "both",
			now:  ipnstate.Status{BackendState: "Running", Self: self, CurrentTailnet: tailnet, User: users},
			want: Status{
				State:   stateRunning,
				Name:    "phone.example.ts.net",
				Tailnet: "example.com",
				Login:   "person@example.com",
			},
		},
	}

	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			t.Parallel()

			if got := describe(&c.now); got != c.want {
				t.Fatalf("describe = %+v, want %+v", got, c.want)
			}
		})
	}
}
