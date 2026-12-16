// Nyte runs and manages this machine's Nyte server, calls its API, and opens
// the chat in the terminal. Run nyte --help to see its commands.
package main

import (
	"os"

	"github.com/interfaces-lab/nyte/server/cli"
)

var version = "dev"

func main() {
	os.Exit(cli.Main(version, os.Args[1:], os.Stdin, os.Stdout, os.Stderr))
}
