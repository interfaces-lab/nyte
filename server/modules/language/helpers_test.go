package language_test

import (
	"os"
	"path/filepath"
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
	owner.Call("documents.save", at).AssertOK()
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
