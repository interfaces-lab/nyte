package cli

import (
	"fmt"
	"os"
	"strings"

	"golang.org/x/term"
)

func printable(text string) string {
	var out strings.Builder

	for _, r := range text {
		if r < 0x20 || r == 0x7f {
			_, _ = fmt.Fprintf(&out, `\x%02x`, r)

			continue
		}

		out.WriteRune(r)
	}

	return out.String()
}

func isTerminal(file *os.File) bool {
	return term.IsTerminal(int(file.Fd()))
}
