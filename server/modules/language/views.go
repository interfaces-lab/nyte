package language

import (
	"context"
	"encoding/json/jsontext"
	"encoding/json/v2"
	"slices"
	"strings"
)

type viewing struct {
	command, id string
}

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

// Whole says whether a server that loads its root answers every question from what it loaded when it started.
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
