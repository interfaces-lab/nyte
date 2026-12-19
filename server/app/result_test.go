package app_test

import (
	"net/http"
	"net/url"
	"path/filepath"
	"strings"
	"testing"
	"time"
	"unicode/utf8"

	"github.com/interfaces-lab/nyte/server/internal/nytetest"
)

func TestALongToolResultIsCutAndKeptWholeInAFile(t *testing.T) {
	t.Parallel()

	h := nytetest.New(t)
	chat := newChat(h)
	h.Owner().Call("chats.send", params{"chat": chat, "id": nytetest.NewID("entry"), "text": "run the tests"}).AssertOK()

	run := claim(h).Run.ID
	h.Engine().Call("runs.append", params{"run": run, "id": nytetest.NewID("entry"), "parts": []params{{"type": "tool_call", "id": "call_tests", "name": "shell", "input": params{"command": "go test ./..."}}}}).AssertOK()

	output := strings.Repeat("ok  \tpackage — 0.1s\n", 20_000)
	recorded := h.Engine().Call("runs.result", params{"run": run, "call": "call_tests", "text": output}).Decode[struct {
		ID      string `json:"id"`
		Message struct {
			Parts []struct {
				Type string `json:"type"`
				Text string `json:"text"`
				Path string `json:"path"`
				Size int    `json:"size"`
			} `json:"parts"`
		} `json:"message"`
	}]("entry")

	parts := recorded.Message.Parts
	if len(parts) != 2 || parts[0].Type != "text" || parts[1].Type != "file" {
		t.Fatalf("the result of %d bytes was saved as the parts %+v, want its text cut short and the file holding it whole", len(output), parts)
	}

	cut, file := parts[0].Text, parts[1]
	head, _, _ := strings.Cut(cut, "\n\n[")
	if len(cut) > 64<<10 || !utf8.ValidString(cut) || len(head) < 60<<10 || !strings.HasPrefix(output, head) || !strings.Contains(cut, file.Path) {
		t.Errorf("the result's text is %d bytes, valid UTF-8 %t, and names the file %t, want at most 64 KiB of the output's start naming %s", len(cut), utf8.ValidString(cut), strings.Contains(cut, file.Path), file.Path)
	}
	if file.Size != len(output) {
		t.Errorf("the file part says %d bytes, want %d", file.Size, len(output))
	}

	h.Owner().Call("entries.read", params{"chat": chat, "entry": recorded.ID}).JSON().Equals("entry.message.parts.1.path", file.Path)

	age(t, filepath.Join(h.Home(), "attachments"), 8*24*time.Hour)

	if _, err := h.Server().Maintain(t.Context()); err != nil {
		t.Fatal(err)
	}

	if status, body := attachment(t, h, http.MethodGet, chat, url.Values{"path": {file.Path}}, nil); status != http.StatusOK || string(body) != output {
		t.Errorf("the result's file answers %d with %d bytes after maintenance, want the whole output of %d", status, len(body), len(output))
	}
}
