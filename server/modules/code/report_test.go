package code_test

import (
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
		{What: "doctor", Why: "react-doctor failed", Files: []string{"x.txt"}},
		{What: "sariftool", Why: "its report says it did not run to its end", Files: []string{"x.txt"}},
	}
	if !slices.EqualFunc(got.Answer.Unchecked, want, code.Unchecked.Same) {
		t.Fatalf("unchecked is %+v, want %+v", got.Answer.Unchecked, want)
	}
}
