package id_test

import (
	"strings"
	"testing"

	"github.com/interfaces-lab/nyte/server/internal/id"
)

func TestIDRoundTripAndValidation(t *testing.T) {
	t.Parallel()

	chat := id.NewChat()
	text, err := chat.MarshalText()
	if err != nil {
		t.Fatal(err)
	}

	var parsed id.Chat
	if err = parsed.UnmarshalText(text); err != nil {
		t.Fatal(err)
	}
	if parsed != chat || parsed.Compare(chat) != 0 {
		t.Fatalf("parsed %s, want %s", parsed, chat)
	}

	val, err := chat.Value()
	if err != nil {
		t.Fatal(err)
	}
	var scanned id.Chat
	if err = scanned.Scan(val); err != nil || scanned != chat {
		t.Fatalf("Scan(%v) = %s, %v; want %s", val, scanned, err, chat)
	}
	if err = scanned.Scan(42); err == nil {
		t.Error("Scan(42) succeeded, want error")
	}

	if got := chat.SchemaName(); got != "id.Chat" {
		t.Errorf("Chat.SchemaName() = %q, want id.Chat", got)
	}
	if _, err = (id.Chat{}).MarshalText(); err == nil {
		t.Error("zero Chat marshaled, want error")
	}
	if _, err = (id.Chat{}).Value(); err == nil {
		t.Error("zero Chat Value succeeded, want error")
	}

	rawUUID := strings.TrimPrefix(string(text), "chat_")
	for _, bad := range []string{
		"",
		"run_" + rawUUID,
		strings.ToUpper(string(text)),
		"chat_" + strings.ReplaceAll(rawUUID, "-", ""),
		"chat_00000000-0000-0000-0000-000000000000",
		string(text) + "x",
	} {
		var dst id.Chat
		if err = dst.UnmarshalText([]byte(bad)); err == nil {
			t.Errorf("UnmarshalText(%q) succeeded, want error", bad)
		}
	}
}
