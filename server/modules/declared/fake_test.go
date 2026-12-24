package declared_test

import (
	"os"
	"path/filepath"
	"testing"

	"github.com/interfaces-lab/nyte/server/internal/lsptest"
)

// The language server of these tests is lsptest's: a line that starts with
// bad is an error, in the text it is shown or, for a file it is not shown, on
// disk.
func TestMain(m *testing.M) {
	if lsptest.Served() {
		return
	}
	os.Exit(m.Run())
}

// tree makes a folder with files in it, by their paths.
func tree(t *testing.T, files map[string]string) string {
	t.Helper()
	dir, err := filepath.EvalSymlinks(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	write(t, dir, files)
	return dir
}

func write(t *testing.T, dir string, files map[string]string) {
	t.Helper()
	for name, text := range files {
		file := filepath.Join(dir, name)
		if err := os.MkdirAll(filepath.Dir(file), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(file, []byte(text), 0o644); err != nil {
			t.Fatal(err)
		}
	}
}

// testdata is a file of this package's testdata.
func testdata(t *testing.T, name string) string {
	t.Helper()
	text, err := os.ReadFile(filepath.Join("testdata", name))
	if err != nil {
		t.Fatal(err)
	}
	return string(text)
}
