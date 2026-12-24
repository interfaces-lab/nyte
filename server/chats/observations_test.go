package chats_test

import (
	"testing"

	"github.com/interfaces-lab/nyte/server/chats"
)

func TestAnObservationIsWrittenForAnAgentAsPlacesAndWhatWasChecked(t *testing.T) {
	t.Parallel()
	finding := func(path string, line, column int, message, scope string, status chats.FindingStatus) chats.ObservedFinding {
		return chats.ObservedFinding{Path: path, Line: line, Column: column, Message: message, Code: "WrongArgCount", Checkers: []string{"gopls"}, Scope: scope, Status: status}
	}
	got := chats.ObservationText(chats.Observation{
		State: chats.ObservedFindings,
		Scopes: []chats.ObservedScope{
			{Path: "server", Compared: chats.ComparedEarlier},
			{Path: "packages/sdk", Compared: chats.ComparedNone},
		},
		Findings: []chats.ObservedFinding{
			finding("server/cmd/main.go", 5, 37, "too many arguments in call to shape.Area\n\thave (shape.Size)\n\twant (int, int)", "server", chats.FindingNew),
			// A finding about a whole file has no line.
			finding("packages/sdk/src/a.ts", 0, 0, "the checker flags the file", "packages/sdk", chats.FindingPresent),
		},
		More:   2,
		Counts: chats.ObservedCounts{New: 1, Present: 3},
		Answer: &chats.ObservedAnswer{
			State:     "partial",
			Unchecked: []chats.ObservedUnchecked{{What: "oxlint", Why: "declared in .nyte/code.json, not run: the folder is not trusted"}},
			Declared:  ".nyte/code.json declares how gopls starts, not used: the folder is not trusted",
		},
	})
	want := `1 new error in server after your last run, not there at the check before it:

server/cmd/main.go:5:37 too many arguments in call to shape.Area have (shape.Size) want (int, int) (gopls WrongArgCount)

3 errors in packages/sdk after your last run. Nothing checked there before, so they may be older than the run:

packages/sdk/src/a.ts:1:1 the checker flags the file (gopls WrongArgCount)

2 more are not listed. nyte code check lists them all.

Not checked:
oxlint: declared in .nyte/code.json, not run: the folder is not trusted

.nyte/code.json declares how gopls starts, not used: the folder is not trusted`
	if got != want {
		t.Errorf("the observation is written as\n%s\nwant\n%s", got, want)
	}
}
