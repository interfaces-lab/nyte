package cli

import (
	"os"
	"path/filepath"
	"strings"
	"syscall"

	"github.com/interfaces-lab/nyte/server/internal/agentenv"
	"github.com/interfaces-lab/nyte/server/internal/procinfo"
)

// handedOver is set for the nyte a command was handed over to, which then
// runs the command whatever it finds, so a command is handed over once.
const handedOver = "NYTE_HANDED_OVER"

// handOver gives the command to the nyte of the server it is for, when that
// server runs another build than this nyte: it runs the link the server keeps
// to its own executable in its place, with the same arguments, environment,
// input and output. A chat's commands then run on the build of the server
// that runs the chat even when a login shell has put another nyte first on
// the PATH. It returns when the command is this nyte's to run.
//
// Every command is handed over but nyte server and nyte version, so a command
// the server's build has and this one lacks still reaches it. nyte server
// starts, stops and replaces a server and says which build this nyte is, and
// nyte version is this nyte's. The chat app is not a command: it is nyte-tui,
// which finds out what its server can do.
//
// No server at the home, a link that is gone or whose executable is, and a
// server on this build all leave the command here.
func handOver(args []string) {
	if os.Getenv(handedOver) != "" {
		_ = os.Unsetenv(handedOver)
		return
	}

	var command, home string
	for i := 0; i < len(args) && args[i] != "--"; i++ {
		named, inOne := strings.CutPrefix(args[i], "--home=")
		switch {
		case inOne:
			home = named
		case args[i] == "--home" && i+1 < len(args):
			i++
			home = args[i]
		case command == "":
			command = args[i]
		}
	}
	chat := strings.HasPrefix(command, "-") && command != "-h" && command != "--help"
	if command == "" || chat || command == "server" || command == "version" {
		return
	}

	p, err := (&env{home: home}).paths()
	if err != nil {
		return
	}
	link := agentenv.Env{Home: p.home, Bin: p.bin}.Nyte()
	theirs, err := filepath.EvalSymlinks(link)
	if err != nil {
		return
	}
	if self, _ := procinfo.Executable(); theirs == self {
		return
	}
	running, err := probe(p)
	if err != nil {
		return
	}
	if build, _ := thisBuild(); running.Build == build {
		return
	}
	_ = syscall.Exec(link, append([]string{"nyte"}, args...), append(os.Environ(), handedOver+"=1"))
}
