package app_test

import (
	"context"
	"testing"

	"github.com/interfaces-lab/nyte/server/internal/nytetest"
)

type network struct {
	asked chan struct{}
	back  chan struct{}
}

func offline() *network {
	return &network{asked: make(chan struct{}), back: make(chan struct{})}
}

func (n *network) online(ctx context.Context) {
	close(n.asked)
	select {
	case <-n.back:
	case <-ctx.Done():
	}
}

func waking(t *testing.T, r *nytetest.App, n *network) <-chan error {
	t.Helper()

	woke := make(chan error, 1)
	go func() { woke <- r.Server().Wake(t.Context(), n.online) }()

	select {
	case <-n.asked:
	case err := <-woke:
		t.Fatalf("waking resumed the agents (%v) without asking whether the network is back", err)
	}

	return woke
}

func unclaimable(t *testing.T, r *nytetest.App, why string) {
	t.Helper()

	none := r.Engine().Call("runs.claim", params{}).Decode[struct {
		Run *struct {
			ID string `json:"id"`
		} `json:"run"`
	}]("")

	if none.Run != nil {
		t.Errorf("the engine claimed run %s %s", none.Run.ID, why)
	}
}

func TestWakingKeepsRunsPausedUntilTheNetworkIsBack(t *testing.T) {
	t.Parallel()

	r := nytetest.New(t)
	chat := newChat(r)

	sendTo(t, r, chat)
	held := claim(r)

	if err := r.Server().Pause(t.Context()); err != nil {
		t.Fatal(err)
	}

	n := offline()
	woke := waking(t, r, n)

	unclaimable(t, r, "after the machine woke with no network")

	close(n.back)

	if err := <-woke; err != nil {
		t.Fatal(err)
	}

	if again := claim(r); again.Run.ID != held.Run.ID {
		t.Errorf("once the network was back the engine claimed run %s, want %s again", again.Run.ID, held.Run.ID)
	}
}

func TestSleepingAgainBeforeTheNetworkIsBackKeepsRunsPaused(t *testing.T) {
	t.Parallel()

	r := nytetest.New(t)
	chat := newChat(r)

	sendTo(t, r, chat)
	held := claim(r)

	if err := r.Server().Pause(t.Context()); err != nil {
		t.Fatal(err)
	}

	n := offline()
	woke := waking(t, r, n)

	if err := r.Server().Pause(t.Context()); err != nil {
		t.Fatal(err)
	}

	close(n.back)

	if err := <-woke; err != nil {
		t.Fatal(err)
	}

	unclaimable(t, r, "though the machine went back to sleep before its network was back")

	if err := r.Server().Wake(t.Context(), func(context.Context) {}); err != nil {
		t.Fatal(err)
	}

	if again := claim(r); again.Run.ID != held.Run.ID {
		t.Errorf("after the next wake the engine claimed run %s, want %s again", again.Run.ID, held.Run.ID)
	}
}
