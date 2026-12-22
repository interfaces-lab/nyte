package nytetest

import (
	"github.com/interfaces-lab/nyte/server/chats"
	"github.com/interfaces-lab/nyte/server/internal/id"
	"github.com/interfaces-lab/nyte/server/internal/tree"
	"github.com/interfaces-lab/nyte/server/store"
)

func ChatsOptions(s *store.Store) chats.Options {
	return chats.Options{
		Store:     s,
		Folders:   struct{ chats.Folders }{},
		Version:   "test",
		Catalog:   struct{ chats.Catalog }{},
		Resources: struct{ chats.Resources }{},
		Trees:     &tree.Ledger{},
		Outputs:   "unused",
		Review:    struct{ chats.Reviewer }{},
		Asking:    func(id.Run) bool { return false },
		ToolInput: func(chats.ToolInput) {},
		ReplyText: func(chats.ReplyText) {},
		Present:   func(string) (chats.ToolView, bool) { return chats.ToolView{}, false },
	}
}
