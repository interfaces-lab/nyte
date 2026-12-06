package id_test

import (
	"strings"
	"testing"

	"github.com/interfaces-lab/nyte/server/id"
)

func TestIDRoundTripAndValidation(t *testing.T) {
	t.Parallel()

	chat := id.NewChat()
	text, err := chat.MarshalText()
	if err != nil {
		t.Fatal(err)
	}

	var parsed id.Chat
	if err := parsed.UnmarshalText(text); err != nil {
		t.Fatal(err)
	}

	if parsed != chat {
		t.Fatalf("parsed %s, want %s", parsed, chat)
	}

	if got := chat.SchemaName(); got != "id.Chat" {
		t.Errorf("Chat.SchemaName() = %q, want id.Chat", got)
	}

	if got := (id.Terminal{}).SchemaName(); got != "id.Terminal" {
		t.Errorf("Terminal.SchemaName() = %q, want id.Terminal", got)
	}

	var zero id.Chat
	if _, err := zero.MarshalText(); err == nil {
		t.Error("zero Chat marshaled, want error")
	}

	for _, bad := range []string{
		"",
		"run_" + strings.TrimPrefix(string(text), "chat_"),
		strings.ToUpper(string(text)),
		"chat_00000000-0000-0000-0000-000000000000",
		"chat_not-a-uuid",
	} {
		var dst id.Chat
		if err := dst.UnmarshalText([]byte(bad)); err == nil {
			t.Errorf("UnmarshalText(%q) succeeded, want error", bad)
		}
	}
}
