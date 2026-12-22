package machine

import (
	"os"
	"strings"
)

func hostName() string {
	host, _ := os.Hostname()
	host, _, _ = strings.Cut(host, ".")
	return host
}
