package language

import (
	"testing"

	"github.com/interfaces-lab/nyte/server/workspace"
)

func TestAnEditAtALineBeforeTheFirstIsRefused(t *testing.T) {
	t.Parallel()

	at := workspace.Position{Line: -1}
	edits := ordered("a\r\nb\r\n", []TextEdit{{Range: workspace.Span{Start: at, End: at}, NewText: "x\n"}})
	if _, err := workspace.Spliced("a.go", "a\r\nb\r\n", edits); err == nil {
		t.Error("an edit at line -1 was applied")
	}
}
