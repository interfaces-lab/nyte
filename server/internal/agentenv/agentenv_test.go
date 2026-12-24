package agentenv_test

import (
	"os"
	"path/filepath"
	"slices"
	"testing"

	"github.com/interfaces-lab/nyte/server/internal/agentenv"
	"github.com/interfaces-lab/nyte/server/internal/id"
)

func TestAServerThatStartsTakesTheLinkFromTheBuildBeforeIt(t *testing.T) {
	t.Parallel()

	env := agentenv.Env{Home: t.TempDir(), Bin: filepath.Join(t.TempDir(), "bin")}
	link := filepath.Join(env.Bin, "nyte")
	if err := os.Mkdir(env.Bin, 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink("/the/build/before/nyte", link); err != nil {
		t.Fatal(err)
	}

	for range 2 {
		if err := env.Link(); err != nil {
			t.Fatal(err)
		}
	}

	self, err := os.Executable()
	if err != nil {
		t.Fatal(err)
	}
	if self, err = filepath.EvalSymlinks(self); err != nil {
		t.Fatal(err)
	}
	if linked, err := os.Readlink(link); err != nil || linked != self {
		t.Errorf("the link names %q (%v), want this executable, %s", linked, err, self)
	}
	if held, err := os.ReadDir(env.Bin); err != nil || len(held) != 1 {
		t.Errorf("the folder holds %v (%v), want the link alone", held, err)
	}
}

func TestVarsPutTheServersHomeAndLinkAheadOfWhatItInherited(t *testing.T) {
	t.Parallel()

	chat := id.NewChat()
	env := agentenv.Env{Home: "/the/servers/home", Bin: "/the/servers/bin"}
	path := "PATH=/the/servers/bin" + string(os.PathListSeparator) + os.Getenv("PATH")

	if got, want := env.Vars(&chat), []string{"NYTE_HOME=/the/servers/home", path, "NYTE_CHAT=" + chat.String()}; !slices.Equal(got, want) {
		t.Errorf("a chat's process gets %q, want %q", got, want)
	}
	if got, want := env.Vars(nil), []string{"NYTE_HOME=/the/servers/home", path}; !slices.Equal(got, want) {
		t.Errorf("a process of no chat gets %q, want %q", got, want)
	}
	if got := (agentenv.Env{}).Vars(&chat); got != nil {
		t.Errorf("a server without a home adds %q, want nothing", got)
	}
}
