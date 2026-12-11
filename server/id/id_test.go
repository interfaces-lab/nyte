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
	if got := (id.Terminal{}).SchemaName(); got != "id.Terminal" {
		t.Errorf("Terminal.SchemaName() = %q, want id.Terminal", got)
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
		"chat-" + rawUUID,
		strings.ToUpper(string(text)),
		"chat_01890a5d-ac96-774b-bcce-b302099a805F",
		"chat_" + rawUUID[:len(rawUUID)-1] + "g",
		"chat_" + strings.ReplaceAll(rawUUID, "-", ""),
		"chat_{" + rawUUID + "}",
		"chat_01890a5d0ac96-774b-bcce-b302099a8057",
		"chat_00000000-0000-0000-0000-000000000000",
		"chat_not-a-uuid",
		string(text) + "x",
	} {
		var dst id.Chat
		if err = dst.UnmarshalText([]byte(bad)); err == nil {
			t.Errorf("UnmarshalText(%q) succeeded, want error", bad)
		}
		if err = dst.Scan(bad); err == nil {
			t.Errorf("Scan(%q) succeeded, want error", bad)
		}
	}
}
