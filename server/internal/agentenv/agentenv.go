// Package agentenv is the environment of a process a server starts for an
// agent: a shell tool's command, a background job and the engine, which passes
// it on to Claude Code, Codex and the ACP agents. A nyte command run in one
// reaches the server that started it, on that server's build. A shell the
// owner opens in a terminal is theirs and gets none of it.
package agentenv

import (
	"os"
	"path/filepath"
	"strconv"

	"github.com/interfaces-lab/nyte/server/internal/id"
	"github.com/interfaces-lab/nyte/server/internal/procinfo"
)

const (
	// Home names the variable nyte reads its home directory from.
	Home = "NYTE_HOME"
	// Chat names the variable that holds the ID of the chat a process works for.
	Chat = "NYTE_CHAT"
)

// Env is a server's home and the folder of its link to itself. The zero Env
// is a server without a home, which adds nothing to what it starts.
type Env struct {
	// Home is the server's home directory.
	Home string
	// Bin is a folder the server keeps to itself. It holds a link named nyte
	// to the server's executable, and nothing else.
	Bin string
}

// Nyte is the path of the link. A nyte of another build that is given a
// command for this server runs the link in its place.
func (e Env) Nyte() string { return filepath.Join(e.Bin, "nyte") }

// Link points Bin's nyte at this executable. The link moves in one step, so a
// process that runs nyte while a server starts gets the old build or the new
// one, never a missing command.
func (e Env) Link() error {
	self, err := procinfo.Executable()
	if err != nil {
		return err
	}
	if err := os.MkdirAll(e.Bin, 0o700); err != nil {
		return err
	}
	link := e.Nyte()
	fresh := link + "." + strconv.Itoa(os.Getpid())
	_ = os.Remove(fresh)
	if err := os.Symlink(self, fresh); err != nil {
		return err
	}
	return os.Rename(fresh, link)
}

// Path returns PATH with Bin prepended, or the inherited PATH for the zero Env.
func (e Env) Path() string {
	if e == (Env{}) {
		return os.Getenv("PATH")
	}
	return e.Bin + string(os.PathListSeparator) + os.Getenv("PATH")
}

// Vars are the variables to put after the server's own environment for a
// process that works for chat, or for no chat when it is nil. They set
// NYTE_HOME to the server's home, whatever the server inherited, and put Bin
// first on the PATH, ahead of any other nyte.
func (e Env) Vars(chat *id.Chat) []string {
	if e == (Env{}) {
		return nil
	}
	vars := []string{
		Home + "=" + e.Home,
		"PATH=" + e.Path(),
	}
	if chat != nil {
		vars = append(vars, Chat+"="+chat.String())
	}
	return vars
}
