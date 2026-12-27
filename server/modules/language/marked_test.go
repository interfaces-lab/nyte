package language_test

import (
	"path/filepath"
	"testing"

	"github.com/interfaces-lab/nyte/server/modules/language"
)

func TestAFilesPackageIsFoundWithoutAServer(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	for _, marker := range []string{"package.json", "pkg/a/tsconfig.json", "svc/go.mod"} {
		writeFile(t, dir, marker, "{}\n")
	}
	for file, want := range map[string]string{
		"pkg/a/src/deep/a.ts": "pkg/a",
		"pkg/b/b.ts":          ".",
		"svc/internal/x/x.go": "svc",
		// A file that is gone, in a folder that is gone, is still in its package.
		"svc/gone/gone.go": "svc",
		// A Go file has no package under a TypeScript marker alone.
		"pkg/a/main.go":  ".",
		"docs/readme.md": "",
	} {
		got := language.New(nil, nil, nil, nil).Marked(dir, filepath.Join(dir, filepath.FromSlash(file)))
		if want != "" {
			want = filepath.Join(dir, filepath.FromSlash(want))
		}
		if got != want {
			t.Errorf("Marked(%s) = %q, want %q", file, got, want)
		}
	}
}
