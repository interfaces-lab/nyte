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
	folder := t.TempDir()
	file := filepath.Join(folder, "hello.txt")
	if err := os.WriteFile(file, []byte("hello world\n"), 0o600); err != nil {
		t.Fatal(err)
	}

	active := begin(t, params{"folder": folder})

	// Runs edit directly, returns raw edits without adding transcript entries.
	edited := must[runToolResult](active, engine, "tools.run", params{
		"run":  active.run.ID,
		"call": "mcp-edit-1",
		"name": "edit",
		"input": params{
			"path": "hello.txt",
			"old":  "world",
			"new":  "nyte",
		},
	})
	if edited.Outcome != "ok" {
		t.Fatalf("edit outcome = %q, output = %q", edited.Outcome, edited.Output)
	}

	if len(edited.Edits) != 1 || edited.Edits[0].Path != file || edited.Edits[0].OldText == nil || *edited.Edits[0].OldText != "hello world\n" || edited.Edits[0].NewText == nil || *edited.Edits[0].NewText != "hello nyte\n" {
		t.Fatalf("unexpected edits: %+v", edited.Edits)
	}

	// Transcript still has only the user message (no duplicate RoleTool entry).
	read := must[chatRead](active, owner, "chats.read", params{"chat": active.chat})
	if len(read.Turns) != 1 {
		t.Fatalf("turns = %d, want 1", len(read.Turns))
	}

	// Runs shell directly.
	ran := must[runToolResult](active, engine, "tools.run", params{
		"run":   active.run.ID,
		"call":  "mcp-shell-1",
		"name":  "shell",
		"input": params{"command": "printf 'from-tools-run'"},
	})
	if ran.Outcome != "ok" || !strings.Contains(ran.Output, "from-tools-run") {
		t.Fatalf("shell result = %+v", ran)
	}

	// Refuses non-claiming engine connection.
	if _, refused := ask[runToolResult](active, api.Engine{Connection: 99}, "tools.run", params{
		"run":   active.run.ID,
		"name":  "shell",
		"input": params{"command": "echo nope"},
	}); refused == nil || refused.Code != api.CodeDenied {
		t.Fatalf("other engine refused = %v, want denied", refused)
	}

	// Cancels a running tools.run and waits for exit on runs.stop.
	started := filepath.Join(folder, "started")
	done := make(chan runToolResult, 1)
	go func() {
		res, _ := ask[runToolResult](active, engine, "tools.run", params{
			"run":   active.run.ID,
			"call":  "mcp-shell-stop",
			"name":  "shell",
			"input": params{"command": "touch " + started + " && sleep 60"},
		})
		done <- res
	}()

	// Wait for command to actually start by polling the marker file.
	for {
		if _, err := os.Stat(started); err == nil {
			break
		}
	}

	must[struct{}](active, owner, "runs.stop", params{"chat": active.chat, "run": active.run.ID})

	stopped := <-done
	if stopped.Outcome != "stopped" {
		t.Fatalf("stopped outcome = %q, want stopped (output=%q)", stopped.Outcome, stopped.Output)
	}
}
