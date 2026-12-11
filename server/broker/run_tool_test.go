package broker_test

import (
	"os"
	"path/filepath"
	"strings"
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
	if read := active.read(); len(read.Turns) != 1 {
		t.Fatalf("turns = %d, want 1", len(read.Turns))
	}

	ran := active.Call("tools.run", params{
		"call":  "mcp-shell-1",
		"name":  "shell",
		"input": params{"command": "printf 'from-tools-run'"},
	}).Decode[runToolResult]("")
	if ran.Outcome != "ok" || !strings.Contains(ran.Output, "from-tools-run") {
		t.Fatalf("shell result = %+v", ran)
	}

	active.engine.Dial().Call("tools.run", params{"run": active.ID, "name": "shell", "input": params{"command": "echo nope"}}).AssertCode(api.CodeDenied)

	hold := mkfifo(t)
	done := active.Watch("tools.run", params{"call": "mcp-shell-stop", "name": "shell", "input": params{"command": "sleep 60 > '" + hold + "' & wait"}})

	child, err := os.Open(hold)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = child.Close() }()

	active.owner.Call("runs.stop", params{"chat": active.Chat, "run": active.ID}).AssertOK()
	if stopped := done.End().Decode[runToolResult](""); stopped.Outcome != "stopped" {
		t.Fatalf("stopped outcome = %q, want stopped (output=%q)", stopped.Outcome, stopped.Output)
	}
}
