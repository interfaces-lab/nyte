package language_test

import (
	"testing"

	"github.com/interfaces-lab/nyte/server/internal/nytetest"
)

func TestAClientIsToldToAskForInlayHintsAgainWhenTheServerAsksAndWhenTheOwnerDecides(t *testing.T) {
	t.Parallel()
	dir := scriptedProject(t, map[string]string{"a.ts": "export const a = 1;\n"})
	owner, at := nytetest.Trusting(t), params{"folder": dir, "path": "a.ts"}

	refreshes := owner.Watch("language.refreshes", at)
	refreshes.Next()

	command(owner, dir, "a.ts", "hint")
	refreshes.Next()

	owner.Call("language.assign", params{"folder": dir, "path": "a.ts", "language": "typescript"}).AssertOK()
	refreshes.Next()
}
