package language

import (
	"context"
	"maps"
	"slices"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/internal/abs"
)

type assignParams struct {
	api.Object
	Folder   abs.Path `json:"folder"`
	Path     string   `json:"path"`
	Language string   `json:"language,omitzero" jsonschema:"the LSP language ID to serve the file as, such as typescript, typescriptreact, javascript, go or python, or one no server has, such as json or plaintext; absent to serve it by its name again"`
}

// assign has a file served as the language a client assigns it, and closes it
// in the servers it was shown to, so that those that serve it open it again
// as that language.
func (l *Language) assign(_ context.Context, _ api.Owner, p assignParams) (api.None, error) {
	t, err := locate(string(p.Folder), p.Path)
	if err != nil {
		return api.None{}, err
	}
	file := t.file()
	l.assigning.Lock()
	was := l.assigned[file]
	if p.Language == "" {
		delete(l.assigned, file)
	} else {
		l.assigned[file] = p.Language
	}
	l.assigning.Unlock()
	if was == p.Language {
		return api.None{}, nil
	}
	l.mu.Lock()
	running := slices.Collect(maps.Values(l.running))
	l.decide()
	l.mu.Unlock()
	for _, in := range running {
		rel, ok := in.within(file)
		if !ok {
			continue
		}
		in.syncing.Lock()
		if _, shown := in.shown[rel]; shown {
			_ = in.hide(rel)
		}
		in.syncing.Unlock()
	}
	return api.None{}, nil
}

// language is the language a server takes a file to be in: the one assigned to
// the file where the server has it among its languages, or else the one of its
// name. It is empty for a file the server doesn't serve.
func (l *Language) language(s *server, file string) string {
	l.assigning.Lock()
	id, assigned := l.assigned[file]
	l.assigning.Unlock()
	if !assigned {
		return s.language(file)
	}
	for _, has := range s.languages {
		if has == id {
			return id
		}
	}
	return ""
}
