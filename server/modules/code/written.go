package code

import (
	"cmp"
	"encoding/json/v2"
	"fmt"
	"os"
	"path/filepath"
	"slices"

	"github.com/interfaces-lab/nyte/server/modules/language"
	"github.com/interfaces-lab/nyte/server/workspace"
)

// writtenLimit is how many places a name path is written at that one call
// asks about to learn what it names: the first in each of as many files. A
// server that loads the projects of the files it is shown loads one for each.
const writtenLimit = 24

var finds = operation{"find", "workspace/symbol", "workspaceSymbolProvider"}

// inside says a file is under the folder.
func (q *query) inside(file string) bool { return q.shown(file) != file }

// ours says a file is one of the folder's own: under it, and not one git
// ignores, as what a project depends on or builds is. What is declared in
// any other file is not the folder's to change.
func (q *query) ours(file string) (bool, error) {
	if !q.inside(file) {
		return false, nil
	}
	ignored, err := workspace.Ignores(q.ctx, q.folder, q.shown(file))
	return !ignored, err
}

// written finds the symbol a name path names when no outline under the
// folder has it: one declared outside the folder, or one the address names
// with more than its outline does, such as its package. It is nil when the
// name path names nothing a provider knows.
//
// The name path is first read as it is written at a use. The files under the
// folder where its names are written joined by dots are found, and a provider
// is asked what the last name is at the first place in each of the first of
// them, in path order. What they lead to is the symbol when they all lead to
// one thing. When they lead to several, several lists each with a place it
// is written at.
//
// When it is written nowhere that leads anywhere, the providers of the files
// that have the first of its names are asked for a symbol of that name, where
// they answer workspace/symbol.
func (q *query) written(name string, want []string) (found *target, several []string, err error) {
	last := want[len(want)-1]
	mention := func(text string) ([]string, error) {
		found, err := workspace.Mentioning(q.ctx, q.folder, workspace.Mention{Text: text, CaseSensitive: true, WholeWord: true})
		if err != nil {
			return nil, err
		}
		files := slices.Concat(found, q.code.files.Open(q.folder))
		slices.Sort(files)
		files = slices.DeleteFunc(slices.Compact(files), func(rel string) bool {
			info, err := os.Stat(filepath.Join(q.folder, rel))
			return language.Named(rel) == "" || err == nil && info.Size() > sizeLimit
		})
		return files, nil
	}
	// A file is read by the server at hand for its kind, started for the
	// first file of the kind in path order.
	var readers []*language.Server
	reader := func(file string) (*language.Server, error) {
		at := slices.IndexFunc(readers, func(s *language.Server) bool { return s.Language(file) != "" && s.Within(file) })
		if at >= 0 {
			return readers[at], nil
		}
		server, err := q.serve(file)
		if _, ok := unavailable(err); ok {
			return nil, nil
		}
		if err == nil {
			readers = append(readers, server)
		}
		return server, err
	}

	type use struct {
		place
		server *language.Server
		leads  []place
	}
	files, err := mention(name)
	if err != nil {
		return nil, nil, err
	}
	var asked []use
	for _, rel := range files {
		if len(asked) >= writtenLimit {
			break
		}
		file := filepath.Join(q.folder, rel)
		server, err := reader(file)
		if err != nil {
			return nil, nil, err
		}
		if server == nil || !server.Offers(defines.method, defines.capability) {
			continue
		}
		lines, err := q.lines(server, file)
		if err != nil {
			return nil, nil, err
		}
		at := occurrences(lines, name)
		if len(at) > 0 && !server.LoadsRoot() {
			if err := server.Show(file); err != nil {
				return nil, nil, err
			}
		}
		if len(at) > 0 {
			at[0].Character += units(name[:len(name)-len(last)])
			asked = append(asked, use{file: file, at: at[0], server: server})
		}
	}
	err = each(len(asked), func(i int) error {
		err := q.asked(asked[i].server, asked[i].file, func() (err error) {
			asked[i].leads, err = q.places(asked[i].server, defines.method, asked[i].place, nil)
			return err
		})
		if refused(err) {
			return nil
		}
		slices.SortFunc(asked[i].leads, comparePlaces)
		asked[i].leads = slices.Compact(asked[i].leads)
		return err
	})
	if err != nil {
		return nil, nil, err
	}
	// The first use for each thing the name leads to stands for it.
	var named []use
	for _, each := range asked {
		if len(each.leads) > 0 && !slices.ContainsFunc(named, func(n use) bool { return slices.Equal(n.leads, each.leads) }) {
			named = append(named, each)
		}
	}
	switch len(named) {
	case 0:
	case 1:
		one := named[0]
		// One declaration in a file of the folder's own is addressed as its
		// outline would address it. Anything else is addressed where it is
		// written.
		if to := one.leads[0]; len(one.leads) == 1 {
			own, err := q.ours(to.file)
			if err != nil {
				return nil, nil, err
			}
			if own {
				server, err := q.serve(to.file)
				return &target{place: to, server: server, name: last, declared: true}, nil, err
			}
		}
		return &target{place: one.place, server: one.server, name: last}, nil, nil
	default:
		for _, each := range named {
			several = append(several, fmt.Sprintf("%s:%d:%d, written at %s:%d:%d", q.shown(each.leads[0].file), each.leads[0].at.Line+1, each.leads[0].at.Character+1, q.shown(each.file), each.at.Line+1, each.at.Character+1))
		}
		return nil, several, nil
	}

	// Written nowhere: a provider that searches what it has loaded by name
	// may know it. Its answer names a symbol in its own way, so the ones
	// taken are those named as the address is, or whose name is the end of
	// the address and whose container has the rest.
	files, err = mention(want[0])
	if err != nil {
		return nil, nil, err
	}
	type known struct {
		place
		server *language.Server
	}
	var (
		candidates []known
		rows       = map[string]bool{}
	)
	for _, rel := range files {
		if rows[language.Named(rel)] {
			continue
		}
		rows[language.Named(rel)] = true
		server, err := reader(filepath.Join(q.folder, rel))
		if err != nil {
			return nil, nil, err
		}
		if server == nil || !server.Offers(finds.method, finds.capability) {
			continue
		}
		answer, err := server.Request(q.ctx, finds.method, map[string]string{"query": name})
		if refused(err) {
			continue
		}
		if err != nil {
			return nil, nil, err
		}
		var listed []struct {
			Name          string `json:"name"`
			ContainerName string `json:"containerName"`
			Location      struct {
				URI   string `json:"uri"`
				Range struct {
					Start position `json:"start"`
				} `json:"range"`
			} `json:"location"`
		}
		if err := json.Unmarshal(answer, &listed); err != nil {
			return nil, nil, fmt.Errorf("%s answered %s with what isn't a list of symbols: %w", server.Name(), finds.method, err)
		}
		for _, each := range listed {
			file, ok := q.file(each.Location.URI)
			own := parts(each.Name)
			full := slices.Concat(parts(each.ContainerName), own)
			if !ok || len(own) == 0 || len(own) > len(want) || len(full) < len(want) || !slices.Equal(own, want[len(want)-len(own):]) || !slices.Equal(full[len(full)-len(want):], want) && !slices.Equal(own, want) {
				continue
			}
			candidates = append(candidates, known{place{file: file, at: each.Location.Range.Start}, server})
		}
	}
	slices.SortFunc(candidates, func(a, b known) int {
		return cmp.Or(comparePlaces(a.place, b.place), cmp.Compare(a.server.Name(), b.server.Name()))
	})
	candidates = slices.CompactFunc(candidates, func(a, b known) bool { return a.place == b.place })
	if len(candidates) == 1 {
		return &target{place: candidates[0].place, server: candidates[0].server, name: last, declared: true}, nil, nil
	}
	for _, each := range candidates {
		several = append(several, fmt.Sprintf("%s:%d:%d", q.shown(each.file), each.at.Line+1, each.at.Character+1))
	}
	return nil, several, nil
}

// referencesLimit is how many uses one call lists.
const referencesLimit = 1000
