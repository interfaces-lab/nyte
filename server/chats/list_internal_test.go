package chats

import (
	"testing"
	"time"

	"github.com/interfaces-lab/nyte/server/internal/id"
	"github.com/interfaces-lab/nyte/server/store"
)

func TestARowReadSinceIsNotSetBackByWhatTheListHearsLate(t *testing.T) {
	t.Parallel()

	chat := id.NewChat()
	v := &listView{roots: []store.Row{{ID: chat, Sequence: 6}}}

	if kept, err := v.follow(t.Context(), map[id.Chat]store.Growth{chat: {Sequence: 5, At: time.Now()}}); !kept || err != nil {
		t.Fatalf("follow = %t, %v; want the row kept", kept, err)
	}
	if row := v.roots[0]; row.Sequence != 6 || row.Unread {
		t.Errorf("hearing of sequence 5 after reading 6 left the row at %d, unread %t; want it as it was read", row.Sequence, row.Unread)
	}
}
