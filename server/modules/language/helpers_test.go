package language_test

import (
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/interfaces-lab/nyte/server/internal/lsptest"
	"github.com/interfaces-lab/nyte/server/internal/nytetest"
)

func TestHelpersInstalledInTheProjectAddTheirFindingsFixesAndFormatting(t *testing.T) {
	t.Parallel()
	dir := workspaceDir(t, map[string]string{"package.json": "{}\n", "a.ts": "use missing\n"})
	lsptest.Install(t, dir, "typescript-language-server")
	lsptest.Install(t, dir, "oxlint", "NYTE_TEST_ACTS=1")
	lsptest.Install(t, dir, "oxfmt", "NYTE_TEST_ACTS=1")
	owner, at := nytetest.Trusting(t), params{"folder": dir, "path": "a.ts"}

	owner.Watch("language.diagnostics", at).Until(func(found *nytetest.JSON) bool {
		return len(found.Decode[[]any]("diagnostics")) == 3
	})
	owner.Call("language.status", at).JSON().Count("servers", 3)

	actions := owner.Call("language.request", params{"folder": dir, "path": "a.ts", "method": "textDocument/codeAction", "params": params{
		"textDocument": params{"uri": fileURL(dir, "a.ts")}, "range": span(0, 4, 0, 11),
		"context": params{"diagnostics": []params{{"range": span(0, 4, 0, 11), "message": "missing is not declared"}}},
	}}).Decode[[]map[string]any]("result")
	if len(actions) == 0 || actions[0]["nyteServer"] != "oxlint" {
		t.Errorf("the code actions are %v, want those of oxlint, which the server offers none beside", actions)
	}

	opened := owner.Watch("documents.open", at)
	owner.Call("documents.change", params{"folder": dir, "path": "a.ts", "version": opened.Next().Decode[int]("version"), "changes": []params{{"text": "use missing   \n"}}}).AssertOK()
	owner.Call("documents.save", params{"folder": dir, "path": "a.ts", "format": true}).AssertOK()
	if saved, _ := os.ReadFile(filepath.Join(dir, "a.ts")); string(saved) != "use missing\n" {
		t.Errorf("the save wrote %q, want the text the helper formats it to", saved)
	}
}

func TestAHelperOnlyOnThePathIsNotStarted(t *testing.T) { //nolint:paralleltest // OnPath sets PATH.
	dir := workspaceDir(t, map[string]string{"package.json": "{}\n", "a.ts": "use missing\n"})
	lsptest.Install(t, dir, "typescript-language-server")
	lsptest.OnPath(t, "oxlint")
	owner, at := nytetest.Trusting(t), params{"folder": dir, "path": "a.ts"}
	owner.Watch("language.diagnostics", at).Next().Count("diagnostics", 1)
	owner.Call("language.status", at).JSON().Count("servers", 1)
}

func TestHelpersFollowAFileAloneWhileItsServerIsMissing(t *testing.T) {
	t.Setenv("PATH", t.TempDir()+":/usr/bin:/bin")
	dir := workspaceDir(t, map[string]string{"package.json": "{}\n", "a.js": "use missing\n"})
	lsptest.Install(t, dir, "oxlint", "NYTE_TEST_NAME=oxlint", "NYTE_TEST_CONFIGURES=1")
	owner, at := nytetest.Trusting(t), params{"folder": dir, "path": "a.js"}

	found := owner.Watch("language.diagnostics", at)
	found.Until(func(found *nytetest.JSON) bool {
		return len(found.Decode[[]any]("diagnostics")) == 1
	}).Equals("diagnostics.0.source", "oxlint")

	lsptest.Install(t, dir, "typescript-language-server")
	owner.Call("language.restart", at).AssertOK()
	found.Until(func(found *nytetest.JSON) bool {
		return len(found.Decode[[]any]("diagnostics")) == 2
	}).Equals("diagnostics.0.source", "fake").Equals("diagnostics.1.source", "oxlint")
}

func TestAHelperThatReportsAnErrorWithItsConfigWarnsInTheFile(t *testing.T) {
	t.Parallel()
	dir := workspaceDir(t, map[string]string{"package.json": "{}\n", "src/.oxlintrc.json": "broken\n", "src/a.ts": "use missing\n"})
	lsptest.Install(t, dir, "typescript-language-server")
	lsptest.Install(t, dir, "oxlint", "NYTE_TEST_NAME=oxlint", "NYTE_TEST_CONFIGURES=1", "NYTE_TEST_COMPLAINS=src/.oxlintrc.json")
	owner, at := nytetest.Trusting(t), params{"folder": dir, "path": "src/a.ts"}

	found := owner.Watch("language.diagnostics", at)
	found.Until(func(found *nytetest.JSON) bool {
		return len(found.Decode[[]any]("diagnostics")) == 2
	}).Equals("diagnostics.1", map[string]any{
		"range": span(0, 0, 0, 0), "severity": 2, "source": "oxlint",
		"message": "oxlint is not running, for an error with its config src/.oxlintrc.json: Failed to parse config src/.oxlintrc.json",
	})

	writeFile(t, dir, "src/.oxlintrc.json", "{}\n")
	owner.Call("language.restart", at).AssertOK()
	found.Until(func(found *nytetest.JSON) bool {
		diagnostics := found.Decode[[]map[string]any]("diagnostics")
		return len(diagnostics) == 2 && diagnostics[1]["code"] == "undefined"
	})
}

func TestRestartEndsTheServersOfAFileAndSaysItsConfig(t *testing.T) {
	t.Parallel()
	dir := workspaceDir(t, map[string]string{"package.json": "{}\n", ".oxlintrc.json": "{}\n", "a.ts": "use missing\n"})
	lsptest.Install(t, dir, "typescript-language-server")
	started := filepath.Join(t.TempDir(), "started")
	lsptest.Install(t, dir, "oxlint", "NYTE_TEST_ACTS=1", "NYTE_TEST_STARTED="+started)
	owner, at := nytetest.Trusting(t), params{"folder": dir, "path": "a.ts"}
	owner.Watch("language.diagnostics", at).Until(func(found *nytetest.JSON) bool {
		return len(found.Decode[[]any]("diagnostics")) == 2
	})
	owner.Call("language.status", at).JSON().
		Equals("servers.0.kind", "server").
		Equals("servers.1.kind", "linter").
		Equals("servers.1.config", filepath.Join(dir, ".oxlintrc.json"))
	owner.Call("language.restart", at).AssertOK()
	owner.Watch("language.diagnostics", at).Until(func(found *nytetest.JSON) bool {
		return len(found.Decode[[]any]("diagnostics")) == 2
	})
	if starts, _ := os.ReadFile(started); strings.Count(string(starts), "\n") != 2 {
		t.Errorf("oxlint started %q, want twice: once more after the restart", starts)
	}
}
