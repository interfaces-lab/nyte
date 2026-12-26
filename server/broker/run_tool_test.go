package broker_test

import (
	"os"
	"path/filepath"
	"testing"

	"github.com/interfaces-lab/nyte/server/api"
)

type runToolResult struct {
	Output  string `json:"output"`
	Outcome string `json:"outcome"`
	Edits   []struct {
		Path    string  `json:"path"`
		OldText *string `json:"old_text"`
		NewText *string `json:"new_text"`
	} `json:"edits"`
}

func TestToolsRun(t *testing.T) {
	t.Parallel()

	folder := t.TempDir()
	file := filepath.Join(folder, "hello.txt")
	if err := os.WriteFile(file, []byte("hello world\n"), 0o600); err != nil {
		t.Fatal(err)
	}

	active := connect(t).start("go", params{"folder": folder})

	edited := active.Call("tools.run", params{
		"call":  "mcp-edit-1",
		"name":  "edit",
		"input": params{"path": "hello.txt", "old": "world", "new": "nyte"},
	}).Decode[runToolResult]("")
	if edited.Outcome != "ok" {
		t.Fatalf("edit outcome = %q, output = %q", edited.Outcome, edited.Output)
	}
	if len(edited.Edits) != 1 || edited.Edits[0].Path != file || edited.Edits[0].OldText == nil || *edited.Edits[0].OldText != "hello world\n" || edited.Edits[0].NewText == nil || *edited.Edits[0].NewText != "hello nyte\n" {
		t.Fatalf("unexpected edits: %+v", edited.Edits)
	}

	active.engine.Dial().Call("tools.run", params{"run": active.ID, "name": "shell", "input": params{"command": "echo nope"}}).AssertCode(api.CodeDenied)
}
