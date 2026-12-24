package language

import (
	"context"
	"encoding/json/jsontext"
	"encoding/json/v2"
	"slices"
	"strings"
)

// viewing is how a server that loads its root lists the views it has of the
// code. It starts with the views of its root, and takes another when it is
// shown a file none of them has: one built for another system, or in a
// project the root leaves out.
type viewing struct {
	// command is the workspace/executeCommand command, which takes no
	// argument and answers a list with an object for each view. id is the
	// member of one that names it apart from what it is a view of: two
	// lists are of the same views when they are equal without it.
	command, id string
}

// viewed asks the server for its views, as a text that is the same for the
// same views. It is empty when the server's row has no way to ask, or the
// server doesn't offer it.
func (in *instance) viewed(ctx context.Context) (string, error) {
	views := in.server.views
	var offered struct {
		ExecuteCommandProvider struct {
			Commands []string `json:"commands"`
		} `json:"executeCommandProvider"`
	}
	if views.command == "" || json.Unmarshal(in.offered, &offered) != nil || !slices.Contains(offered.ExecuteCommandProvider.Commands, views.command) {
		return "", nil
	}
	answer, err := in.call(ctx, "workspace/executeCommand", map[string]any{"command": views.command, "arguments": []any{}})
	if err != nil {
		return "", err
	}
	var listed []map[string]jsontext.Value
	if err := json.Unmarshal(answer, &listed); err != nil {
		return "", err
	}
	each := make([]string, len(listed))
	for i, view := range listed {
		delete(view, views.id)
		said, err := json.Marshal(view, json.Deterministic(true))
		if err != nil {
			return "", err
		}
		each[i] = string(said)
	}
	slices.Sort(each)
	return strings.Join(each, "\n") + "\n", nil
}

// Whole says whether a server that loads its root answers every question
// from what it loaded when it started: it is shown no file, or its views of
// the code are the ones it had when it was shown none. A file it is shown
// that its views have, as most files an editor has open, leaves them as they
// were. One that makes it take another view has it answer some questions
// from there, and what it then says of one file says nothing of another.
//
// told counts each time the server was shown a file or a change to one. A
// caller that finds the server whole, and the same count when it looks
// again, knows it was whole in between.
func (s *Server) Whole(ctx context.Context) (whole bool, told uint64, err error) {
	in := s.in
	in.syncing.Lock()
	if in.server.loads != loadsRoot {
		opened := in.opened
		in.syncing.Unlock()
		return false, opened, nil
	}
	before, empty := in.opened, len(in.shown) == 0
	in.syncing.Unlock()

	now, err := in.viewed(ctx)
	if err != nil {
		return false, before, err
	}

	in.syncing.Lock()
	defer in.syncing.Unlock()
	in.mu.Lock()
	defer in.mu.Unlock()
	switch {
	case in.opened != before:
		return false, in.opened, nil
	case empty && len(in.shown) == 0:
		in.views = now
		return true, in.opened, nil
	case now == "":
		return false, in.opened, nil
	}
	return now == in.views, in.opened, nil
}
