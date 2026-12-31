// Package agentenv is the environment of a process a server starts for an
// agent: a shell tool's command, a background job and the engine, which passes
// it on to Claude Code, Codex and the ACP agents.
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

// Env is a server's home and the folder of its link to itself.
type Env struct {
	// Home is the server's home directory.
	Home string
	// Bin is a folder the server keeps to itself.
	Bin string
}

// Nyte is the path of the link.
func (e Env) Nyte() string { return filepath.Join(e.Bin, "nyte") }

// Link points Bin's nyte at this executable.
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

// Vars are the variables to put after the server's own environment for a process that works for chat.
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
