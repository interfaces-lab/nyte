package main

import (
	"os"

	"github.com/interfaces-lab/nyte/server/cli"
)

var version = "dev"

func main() {
	os.Exit(cli.Main(version, os.Args[1:], os.Stdin, os.Stdout, os.Stderr))
}
