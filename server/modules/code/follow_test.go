package code_test

import (
	"cmp"
	"fmt"
	"slices"
	"testing"

	"github.com/interfaces-lab/nyte/server/internal/lsptest"
	"github.com/interfaces-lab/nyte/server/internal/nytetest"
	"github.com/interfaces-lab/nyte/server/modules/code"
)

// An editor marks a file's text with what language.diagnostics sends as the
// owner types, and lists the problems of its open files from code.check. The
// two say the same of a file: the same findings, which the check has in the
// order of their places.
func TestWhatAnEditorFollowsForAFileIsWhatACheckOfTheFileFinds(t *testing.T) {
	t.Parallel()
	for _, provider := range []struct {
		name, command, path string
		env                 []string
	}{
		{name: "asked", command: "typescript-language-server", path: "app/main.ts"},
		{name: "publishing", command: "clangd", path: "app/main.c", env: []string{"NYTE_TEST_LACKS=diagnosticProvider", "NYTE_TEST_PUBLISHES=1"}},
	} {
		t.Run(provider.name, func(t *testing.T) {
			t.Parallel()
			dir := tree(t, map[string]string{
				"package.json":          "{}\n",
				"app/compile_flags.txt": "",
				provider.path:           "note tidy this\nuse gone\nwarn slow\n  use lost\ndef kept\nuse kept\n",
			})
			lsptest.Install(t, dir, provider.command, provider.env...)
			owner := nytetest.New(t).Owner()

			type finding struct {
				Range struct {
					Start struct {
						Line      int `json:"line"`
						Character int `json:"character"`
					} `json:"start"`
				} `json:"range"`
				Severity int    `json:"severity"`
				Code     string `json:"code"`
				Source   string `json:"source"`
				Message  string `json:"message"`
			}
			type followed struct {
				Diagnostics []finding `json:"diagnostics"`
			}
			stream := owner.Watch("language.diagnostics", params{"folder": dir, "path": provider.path})
			live := stream.Next().Decode[followed]("")
			// A server that publishes is heard a moment after the file is opened.
			for len(live.Diagnostics) == 0 {
				live = stream.Next().Decode[followed]("")
			}
			slices.SortStableFunc(live.Diagnostics, func(a, b finding) int {
				return cmp.Or(cmp.Compare(a.Range.Start.Line, b.Range.Start.Line), cmp.Compare(a.Range.Start.Character, b.Range.Start.Character))
			})
			severities := []code.Severity{"error", "warning", "information", "hint"}
			var want []string
			for _, d := range live.Diagnostics {
				want = append(want, fmt.Sprintf("%d:%d %s %s %s: %s", d.Range.Start.Line+1, d.Range.Start.Character+1, severities[d.Severity-1], d.Source, d.Code, d.Message))
			}

			found := owner.Call("code.check", params{"folder": dir, "paths": []string{provider.path}, "severity": "hint"}).Decode[checked]("")
			var got []string
			for _, d := range found.Diagnostics {
				got = append(got, fmt.Sprintf("%d:%d %s %s %s: %s", d.Line, d.Column, d.Severity, d.Source, d.Code, d.Message))
			}
			if len(want) != 4 || !slices.Equal(got, want) || found.Answer.State != code.Complete {
				t.Errorf("code.check finds in %s\n%q\n%+v\nwant, complete, what language.diagnostics sent for it:\n%q", provider.path, got, found.Answer, want)
			}
			if found.Counts != (code.Counts{Errors: 2, Warnings: 1, Hints: 1}) {
				t.Errorf("code.check counts %+v, want 2 errors, a warning and a hint", found.Counts)
			}
		})
	}
}
