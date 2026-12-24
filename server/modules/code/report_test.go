package code_test

import (
	"bytes"
	"os"
	"path/filepath"
	"slices"
	"testing"

	"github.com/interfaces-lab/nyte/server/internal/nytetest"
	"github.com/interfaces-lab/nyte/server/modules/code"
)

func TestUnfinishedReportWithBlankErrorIsNotComplete(t *testing.T) {
	t.Parallel()
	dir := tree(t, map[string]string{
		"x.txt": "hello\n",
		".nyte/code.json": `{
			"version": 1,
			"checkers": [
				{
					"name": "doctor",
					"files": ["*.txt"],
					"command": "printf '%s' '{\"schemaVersion\":3,\"ok\":false,\"error\":{}}'",
					"reader": "react-doctor"
				},
				{
					"name": "sariftool",
					"files": ["*.txt"],
					"command": "printf '%s' '{\"runs\":[{\"invocations\":[{\"executionSuccessful\":false,\"toolExecutionNotifications\":[{\"level\":\"error\",\"message\":{\"text\":\"  \"}}]}]}]}'",
					"reader": "sarif"
				}
			]
		}`,
	})
	owner := nytetest.New(t).Owner()
	owner.Call("workspace.trust", params{"folder": dir, "trusted": true}).AssertOK()

	got := owner.Call("code.check", params{"folder": dir, "paths": []string{"x.txt"}}).Decode[checked]("")
	if got.Answer.State != code.Partial {
		t.Fatalf("answer state is %s, want partial (result: %+v)", got.Answer.State, got)
	}
	if len(got.Checkers) != 0 {
		t.Fatalf("checkers is %+v, want none", got.Checkers)
	}
	want := []code.Unchecked{
		{What: "doctor", Why: "its report says it did not run to its end", Files: []string{"x.txt"}},
		{What: "sariftool", Why: "its report says it did not run to its end", Files: []string{"x.txt"}},
	}
	if !slices.EqualFunc(got.Answer.Unchecked, want, code.Unchecked.Same) {
		t.Fatalf("unchecked is %+v, want %+v", got.Answer.Unchecked, want)
	}
}

func TestDeclaredCheckDoesNotDropIneligibleOrUntrustedUnsavedFiles(t *testing.T) {
	t.Parallel()

	t.Run("absent marker leaves file unchecked", func(t *testing.T) {
		t.Parallel()
		dir := tree(t, map[string]string{
			"x.txt": "hello\n",
			".nyte/code.json": `{
				"version": 1,
				"checkers": [
					{"name": "lint", "files": ["*.txt"], "marker": "special.cfg", "command": "true"}
				]
			}`,
		})
		owner := nytetest.New(t).Owner()
		owner.Call("workspace.trust", params{"folder": dir, "trusted": true}).AssertOK()

		file := owner.Call("code.check", params{"folder": dir, "paths": []string{"x.txt"}}).Decode[checked]("")
		wantFile := []code.Unchecked{{What: "x.txt", Why: "no language server serves it"}}
		if file.Answer.State != code.Partial || !slices.EqualFunc(file.Answer.Unchecked, wantFile, code.Unchecked.Same) {
			t.Fatalf("checking x.txt answered %+v, want partial with %+v", file.Answer, wantFile)
		}

		root := owner.Call("code.check", params{"folder": dir, "paths": []string{"."}}).Decode[checked]("")
		wantRoot := []code.Unchecked{{What: ".", Why: "no language server serves a file in it"}}
		if root.Answer.State != code.Partial || !slices.EqualFunc(root.Answer.Unchecked, wantRoot, code.Unchecked.Same) {
			t.Fatalf("checking . answered %+v, want partial with %+v", root.Answer, wantRoot)
		}
	})

	t.Run("untrusted disk checker still reports unsaved file", func(t *testing.T) {
		t.Parallel()
		dir := tree(t, map[string]string{
			"x.txt": "hello\n",
			".nyte/code.json": `{
				"version": 1,
				"checkers": [
					{"name": "lint", "files": ["*.txt"], "command": "true"}
				]
			}`,
		})
		owner := nytetest.New(t).Owner()
		doc := owner.Watch("documents.open", params{"folder": dir, "path": "x.txt"})
		owner.Call("documents.change", params{
			"folder":  dir,
			"path":    "x.txt",
			"version": doc.Next().Decode[int]("version"),
			"changes": []params{{"text": "edited\n"}},
		}).AssertOK()

		got := owner.Call("code.check", params{"folder": dir, "paths": []string{"x.txt"}}).Decode[checked]("")
		want := []code.Unchecked{{What: "lint", Why: "declared in .nyte/code.json, not run: the folder is not trusted", Files: []string{"x.txt"}}}
		if got.Answer.State != code.Partial || !slices.EqualFunc(got.Answer.Unchecked, want, code.Unchecked.Same) {
			t.Fatalf("checking unsaved x.txt in untrusted folder answered %+v, want partial with %+v", got.Answer, want)
		}
	})
}

func TestTruncatedLinesReportIsNotComplete(t *testing.T) {
	t.Parallel()
	reportDir := t.TempDir()
	reportPath := filepath.Join(reportDir, "big.out")
	f, err := os.Create(reportPath)
	if err != nil {
		t.Fatal(err)
	}
	chunk := bytes.Repeat([]byte("a\n"), 32<<10) // 64 KiB
	for range 1024 {
		if _, err := f.Write(chunk); err != nil {
			_ = f.Close()
			t.Fatal(err)
		}
	}
	if _, err := f.WriteString("x.txt:1: missed\n"); err != nil {
		_ = f.Close()
		t.Fatal(err)
	}
	if err := f.Close(); err != nil {
		t.Fatal(err)
	}

	dir := tree(t, map[string]string{
		"x.txt": "hello\n",
		".nyte/code.json": `{
			"version": 1,
			"checkers": [
				{
					"name": "huge",
					"files": ["*.txt"],
					"command": "cat '` + reportPath + `'",
					"reader": "lines"
				}
			]
		}`,
	})
	owner := nytetest.New(t).Owner()
	owner.Call("workspace.trust", params{"folder": dir, "trusted": true}).AssertOK()

	got := owner.Call("code.check", params{"folder": dir, "paths": []string{"x.txt"}}).Decode[checked]("")
	want := []code.Unchecked{{What: "huge", Why: "its report is over 64 MiB", Files: []string{"x.txt"}}}
	if got.Answer.State != code.Partial || !slices.EqualFunc(got.Answer.Unchecked, want, code.Unchecked.Same) {
		t.Fatalf("checking x.txt with >64 MiB lines report answered %+v, want partial with %+v", got.Answer, want)
	}
}
