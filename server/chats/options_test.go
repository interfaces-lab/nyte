package chats_test

import (
	"testing"

	"github.com/interfaces-lab/nyte/server/chats"
	"github.com/interfaces-lab/nyte/server/internal/nytetest"
	"github.com/interfaces-lab/nyte/server/store"
)

func TestNewNamesTheMissingFields(t *testing.T) {
	t.Parallel()

	opts := nytetest.ChatsOptions(&store.Store{})
	opts.Trees, opts.Outputs = nil, ""

	if _, err := chats.New(opts); err == nil || err.Error() != "chats.Options is missing Trees, Outputs" {
		t.Errorf("New without Trees and Outputs answered %v", err)
	}
}
