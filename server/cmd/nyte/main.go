// Command nyte is the Nyte server and the commands that manage and call it.
package main

import (
	"os"

	"github.com/interfaces-lab/nyte/server/cli"
	"github.com/interfaces-lab/nyte/server/supervisor"
)

var version = "dev"

func main() {
	// The server starts this program again to watch each command it runs.
	if code, ok := supervisor.Watcher(os.Args[1:]); ok {
		os.Exit(code)
	}

	os.Exit(cli.Main(version, os.Args[1:], os.Stdin, os.Stdout, os.Stderr))
}
