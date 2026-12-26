package workspace_test

import (
	"slices"
	"testing"

	"github.com/interfaces-lab/nyte/server/internal/gittest"
	"github.com/interfaces-lab/nyte/server/internal/nytetest"
	"github.com/interfaces-lab/nyte/server/workspace"
)

func TestAListingSaysWhichOfItsEntriesGitIgnores(t *testing.T) {
	t.Parallel()
	r := gittest.New(t)
	r.Write(".gitignore", "node_modules\n.env.local\n:odd\n")
	for _, name := range []string{"node_modules/pkg/index.js", ".env.local", "main.go", ":odd", ":kept", "we*ird[1].txt", "sub/.env.local", "sub/lib.go", "sub/node_modules/x.js"} {
		r.Write(name, "text\n")
	}
	owner := nytetest.New(t).Owner()

	type listed struct {
		Files   []string `json:"files"`
		Ignored []string `json:"ignored"`
	}
	got := owner.Call("files.list", map[string]any{"folder": r.Dir, "paths": []string{"sub"}}).Decode[listed]("")
	// A name with a colon first, or with what a pathspec reads as a
	// pattern, is a file like any other.
	if want := []string{".gitignore", ":kept", "main.go", "sub/", "sub/lib.go", "we*ird[1].txt"}; !slices.Equal(got.Files, want) {
		t.Errorf("the files are %q, want %q", got.Files, want)
	}
	if want := []string{".env.local", ":odd", "node_modules/", "sub/.env.local", "sub/node_modules/"}; !slices.Equal(got.Ignored, want) {
		t.Errorf("git ignores %q of them, want %q", got.Ignored, want)
	}

	for path, want := range map[string]bool{":odd": true, ":kept": false, "sub/node_modules/x.js": true, "main.go": false} {
		if got, err := workspace.Ignores(t.Context(), r.Dir, path); err != nil || got != want {
			t.Errorf("Ignores of %s is %t (%v), want %t", path, got, err, want)
		}
	}
}
