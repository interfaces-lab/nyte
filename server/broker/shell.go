package broker

import (
	"context"
	"fmt"
	"os"
	"path/filepath"
	"strings"

	"github.com/interfaces-lab/nyte/server/chats"
	"github.com/interfaces-lab/nyte/server/supervisor"
)

type shellInput struct {
	Command string `json:"command" jsonschema:"the command line to run"`
	Dir     string `json:"cwd,omitzero" jsonschema:"the folder to run in, as an absolute path; the home folder when left out"`
}

func runShell(ctx context.Context, input shellInput) (string, chats.Outcome) {
	dir := input.Dir

	if dir == "" {
		home, err := os.UserHomeDir()
		if err != nil {
			return "Can't find the home folder to run in: " + err.Error(), chats.OutcomeError
		}

		dir = home
	}

	if !filepath.IsAbs(dir) {
		return fmt.Sprintf("cwd is %q; give an absolute path", dir), chats.OutcomeError
	}

	exit, err := supervisor.Run(ctx, supervisor.Command{Path: "/bin/sh", Args: []string{"-c", input.Command}, Dir: dir})
	if err != nil {
		return "Couldn't run the command: " + err.Error(), chats.OutcomeError
	}

	var output strings.Builder

	if exit.Dropped {
		output.WriteString("[earlier output dropped]\n")
	}

	output.WriteString(exit.Output)

	note := ""

	switch {
	case exit.Killed:
		note = "Stopped before it finished."
	case exit.Code != 0:
		note = fmt.Sprintf("Exit code %d.", exit.Code)
	}

	if note == "" {
		return output.String(), chats.OutcomeOK
	}

	if output.Len() > 0 && !strings.HasSuffix(output.String(), "\n") {
		output.WriteString("\n")
	}

	output.WriteString(note)

	return output.String(), chats.OutcomeError
}
