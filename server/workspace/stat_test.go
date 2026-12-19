package workspace_test

import (
	"os"
	"path/filepath"
	"testing"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/internal/nytetest"
)

func TestStatSaysWhatIsAtAPathWithoutWatchingIt(t *testing.T) {
	t.Parallel()

	app := nytetest.New(t)
	server := app.Owner()
	dir := t.TempDir()
	file := filepath.Join(dir, "notes.txt")

	if err := os.WriteFile(file, []byte("hi"), 0o600); err != nil {
		t.Fatal(err)
	}
	link := filepath.Join(dir, "link")
	if err := os.Symlink(file, link); err != nil {
		t.Fatal(err)
	}

	server.Call("files.stat", map[string]string{"path": dir}).AssertOK().JSON().Equals("exists", true).Equals("folder", true)
	server.Call("files.stat", map[string]string{"path": file}).AssertOK().JSON().Equals("exists", true).Missing("folder")
	server.Call("files.stat", map[string]string{"path": link}).AssertOK().JSON().Equals("exists", true).Missing("folder")
	server.Call("files.stat", map[string]string{"path": filepath.Join(dir, "gone")}).AssertOK().JSON().Equals("exists", false)
	server.Call("files.stat", map[string]string{"path": filepath.Join(file, "child")}).AssertOK().JSON().Equals("exists", false)
	server.Call("files.stat", map[string]string{"path": "relative/path"}).AssertCode(api.CodeBadRequest)
	server.Call("files.stat", map[string]string{"path": ""}).AssertCode(api.CodeBadRequest)
}
