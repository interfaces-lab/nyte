package broker_test

import (
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
)

func TestCodeToolsAskTheWorkspacesLanguageServer(t *testing.T) {
	t.Parallel()
	if _, err := exec.LookPath("gopls"); err != nil {
		t.Skip("this machine has no gopls")
	}

	folder := realTempDir(t)
	for name, text := range map[string]string{
		"go.mod":    "module example.com/m\n\ngo 1.24\n",
		"main.go":   "package main\n\nfunc main() {\n\tgreet(\"é\")\n\t_ = \"é\"; greet(\"x\")\n}\n",
		"greet.go":  "package main\n\n// greet says hello.\nfunc greet(name string) {}\n",
		"broken.go": "package main\n\nvar count int = \"three\"\n",
	} {
		if err := os.WriteFile(filepath.Join(folder, name), []byte(text), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	chat := connect(t).start("go", params{"folder": folder})
	use := func(tool string, input params) message {
		t.Helper()
		return chat.used(tool, input)
	}

	cases := []struct {
		name    string
		tool    string
		input   params
		outcome string
		says    string
	}{
		{name: "a definition", tool: "code_definition", input: params{"path": "main.go", "line": 5, "symbol": "greet"}, outcome: "ok", says: "greet.go:4:6"},
		{name: "references, the declaration among them", tool: "code_references", input: params{"path": "greet.go", "line": 4, "symbol": "greet"}, outcome: "ok", says: "3 references:\n"},
		{name: "a file's errors", tool: "code_diagnostics", input: params{"path": "broken.go"}, outcome: "ok", says: "broken.go:3:17 error: "},
		{name: "a file with none", tool: "code_diagnostics", input: params{"path": "main.go"}, outcome: "ok", says: "main.go has no diagnostics."},
		{name: "a symbol the line doesn't hold", tool: "code_definition", input: params{"path": "main.go", "line": 1, "symbol": "greet"}, outcome: "error", says: "Line 1 of main.go does not contain greet."},
		{name: "a line past the end", tool: "code_references", input: params{"path": "main.go", "line": 40, "symbol": "greet"}, outcome: "error", says: "main.go has no line 40."},
		{name: "a line before the first", tool: "code_definition", input: params{"path": "main.go", "line": 0, "symbol": "greet"}, outcome: "error", says: "The input doesn't fit code_definition"},
		{name: "a file outside the folder", tool: "code_diagnostics", input: params{"path": "../elsewhere.go"}, outcome: "error", says: "../elsewhere.go is outside the workspace root"},
	}
	for _, c := range cases {
		if got := use(c.tool, c.input); got.Outcome != c.outcome || !strings.Contains(got.text(), c.says) {
			t.Errorf("%s: %s answered %q (%s), want %s saying %q", c.name, c.tool, got.text(), got.Outcome, c.outcome, c.says)
		}
	}

	renaming := chat.uses("code_rename", params{"path": "greet.go", "line": 4, "symbol": "greet", "newName": "welcome"}).End()
	renaming.JSON().Count("entry.message.edits", 2)
	renamed := renaming.Decode[message]("entry.message")
	if renamed.Outcome != "ok" || !strings.HasPrefix(renamed.text(), "Renamed greet to welcome: 4 edits in ") {
		t.Errorf("code_rename answered %q (%s)", renamed.text(), renamed.Outcome)
	}
	for name, want := range map[string]string{
		"main.go":  "package main\n\nfunc main() {\n\twelcome(\"é\")\n\t_ = \"é\"; welcome(\"x\")\n}\n",
		"greet.go": "package main\n\n// welcome says hello.\nfunc welcome(name string) {}\n",
	} {
		if got, err := os.ReadFile(filepath.Join(folder, name)); err != nil || string(got) != want {
			t.Errorf("after code_rename %s holds %q (%v), want %q", name, got, err, want)
		}
	}
	if got := use("code_rename", params{"path": "greet.go", "line": 4, "symbol": "nothing", "newName": "x"}); got.Outcome != "error" || got.text() != "Line 4 of greet.go does not contain nothing." {
		t.Errorf("code_rename of a name the line lacks answered %q (%s)", got.text(), got.Outcome)
	}
}
