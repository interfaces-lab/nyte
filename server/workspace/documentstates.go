package workspace

import (
	"context"
	"path/filepath"
	"slices"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/internal/abs"
)

type (
	statesParams struct {
		api.Object
		Folder abs.Path `json:"folder"`
		Paths  []string `json:"paths,omitzero" jsonschema:"files to answer for whether they have unsaved text or not"`
	}
	documentState struct {
		Path  string `json:"path" jsonschema:"relative to folder"`
		Disk  string `json:"disk" jsonschema:"the version of the file on disk, or absent"`
		Dirty bool   `json:"dirty,omitzero" jsonschema:"the text its editors share differs from the file"`
	}
	documentStates struct {
		api.Object
		Documents []documentState `json:"documents" jsonschema:"in path order"`
	}
)

func (w *Workspace) statesOfDocuments(_ context.Context, _ api.Owner, p statesParams) (documentStates, error) {
	folder := filepath.Clean(string(p.Folder))
	root, err := rooted(folder)
	if err != nil {
		return documentStates{}, err
	}
	defer root.Close()
	var states documentStates
	unsaved := map[string]bool{}
	for _, file := range w.Unsaved() {
		if path, err := filepath.Rel(folder, file); err == nil && filepath.IsLocal(path) {
			unsaved[path] = true
		}
	}
	asked := make([]string, 0, len(p.Paths)+len(unsaved))
	for _, path := range p.Paths {
		asked = append(asked, filepath.Clean(path))
	}
	for path := range unsaved {
		asked = append(asked, path)
	}
	slices.Sort(asked)
	for _, path := range slices.Compact(asked) {
		_, disk, _, err := onDisk(root, path)
		if err != nil && !unsaved[path] {
			// What can't be read as text has no version to compare.
			continue
		}
		states.Documents = append(states.Documents, documentState{Path: filepath.ToSlash(path), Disk: disk, Dirty: unsaved[path]})
	}
	return states, nil
}
