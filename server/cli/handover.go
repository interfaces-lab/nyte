package cli

import (
	"os"
	"path/filepath"
	"strings"
	"syscall"

	"github.com/interfaces-lab/nyte/server/internal/agentenv"
	"github.com/interfaces-lab/nyte/server/internal/procinfo"
)

const handedOver = "NYTE_HANDED_OVER"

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
