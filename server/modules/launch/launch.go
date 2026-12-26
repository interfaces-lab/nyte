// Package launch tells the engine how to start a program in a folder, so that
// the folder doesn't choose what runs.
package launch

import (
	"context"
	"errors"
	"os/exec"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/internal/programs"
)

type (
	findParams struct {
		api.Object
		Name    string   `json:"name" jsonschema:"the program's name, such as codex"`
		Path    []string `json:"path" jsonschema:"the folders to look in, in order; one that isn't absolute is passed over"`
		Outside []string `json:"outside,omitzero" jsonschema:"folders whose programs are passed over"`
	}
	found struct {
		api.Object
		Command []string `json:"command,omitzero" jsonschema:"what to run, before the program's own arguments; absent when there is no such program"`
	}
)

// Methods are the calls of the engine.
func Methods() []api.Method {
	return []api.Method{
		api.Define("programs.find", "Find how to start a program in a folder that mustn't choose what runs. The shim of a version manager runs what the folder it is started in names, so the answer is the program behind it, as the owner chose it outside of every folder. A script that env would find an interpreter for comes with that interpreter, found the same way. A shim whose program can't be told is passed over, and so is a script whose env does more than that.", find, api.Repeatable),
	}
}

func find(ctx context.Context, _ api.Engine, p findParams) (found, error) {
	command, err := programs.Command(ctx, p.Path, p.Name, p.Outside...)
	if errors.Is(err, exec.ErrNotFound) {
		return found{}, nil
	}
	return found{Command: command}, err
}
