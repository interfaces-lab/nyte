package secrets

import (
	"context"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/interfaces-lab/nyte/server/api"
)

const (
	nameLimit  = 128
	valueLimit = 64 << 10
)

// Secrets stores owner-readable secret files isolated from client reads.
type Secrets struct {
	dir string
}

// New returns a Secrets store backed by dir.
func New(dir string) *Secrets {
	return &Secrets{dir: dir}
}

type putParams struct {
	api.Object
	Name  string `json:"name" jsonschema:"letters, digits and underscores, not starting with a digit, such as GITHUB_TOKEN"`
	Value string `json:"value"`
}

type putResult struct {
	api.Object
	Path string `json:"path" jsonschema:"the file holding the value, readable only by the owner"`
}

type nameParams struct {
	api.Object
	Name string `json:"name"`
}

// Secret describes a stored secret file without its value.
type Secret struct {
	Name      string    `json:"name"`
	Path      string    `json:"path"`
	UpdatedAt time.Time `json:"updated_at"`
}

type listResult struct {
	api.Object
	Secrets []Secret `json:"secrets"`
}

// Methods returns the RPC methods served by Secrets.
func (s *Secrets) Methods() []api.Method {
	return []api.Method{
		api.Define("secrets.put", "Keep a secret the owner gave, such as an API key an agent asked for, in a file only the owner can read, replacing one of the same name, and answer with the file's path. Hand a command the path, never the value: the model doesn't see what the file holds.", s.put),
		api.Define("secrets.list", "Read the names of the secrets kept, with each one's file and when it was last set. Their values are never sent.", s.list, api.Repeatable),
		api.Define("secrets.remove", "Delete a secret's file. Removing one that isn't there changes nothing.", s.remove),
	}
}

func (s *Secrets) put(_ context.Context, _ api.Engine, p putParams) (putResult, error) {
	switch {
	case !validName(p.Name):
		return putResult{}, &api.Error{Code: api.CodeBadRequest, Message: fmt.Sprintf("secrets.put: name is %q; give letters, digits and underscores, not starting with a digit, at most %d bytes", p.Name, nameLimit)}
	case len(p.Value) > valueLimit:
		return putResult{}, &api.Error{Code: api.CodeBadRequest, Message: fmt.Sprintf("secrets.put: the value is over %d bytes", valueLimit)}
	}
	if err := os.MkdirAll(s.dir, 0o700); err != nil {
		return putResult{}, err
	}

	tmp, err := os.CreateTemp(s.dir, "."+p.Name+"-*")
	if err != nil {
		return putResult{}, err
	}
	_, err = tmp.WriteString(p.Value)
	err = errors.Join(err, tmp.Sync(), tmp.Close())

	path := filepath.Join(s.dir, p.Name)
	if err == nil {
		err = os.Rename(tmp.Name(), path)
	}
	if err != nil {
		_ = os.Remove(tmp.Name())
		return putResult{}, err
	}
	return putResult{Path: path}, nil
}

func (s *Secrets) list(context.Context, api.Owner, api.None) (listResult, error) {
	entries, err := os.ReadDir(s.dir)
	if errors.Is(err, fs.ErrNotExist) {
		return listResult{Secrets: []Secret{}}, nil
	}
	if err != nil {
		return listResult{}, err
	}

	kept := make([]Secret, 0, len(entries))
	for _, entry := range entries {
		if !entry.Type().IsRegular() || !validName(entry.Name()) {
			continue
		}
		info, err := entry.Info()
		if err != nil {
			continue
		}
		kept = append(kept, Secret{Name: entry.Name(), Path: filepath.Join(s.dir, entry.Name()), UpdatedAt: info.ModTime().UTC()})
	}
	return listResult{Secrets: kept}, nil
}

func (s *Secrets) remove(_ context.Context, _ api.Owner, p nameParams) (api.None, error) {
	if !validName(p.Name) {
		return api.None{}, &api.Error{Code: api.CodeBadRequest, Message: fmt.Sprintf("secrets.remove: no secret can be named %q", p.Name)}
	}
	if err := os.Remove(filepath.Join(s.dir, p.Name)); err != nil && !errors.Is(err, fs.ErrNotExist) {
		return api.None{}, err
	}
	return api.None{}, nil
}

func validName(name string) bool {
	return name != "" && len(name) <= nameLimit && (name[0] < '0' || name[0] > '9') &&
		strings.Trim(name, "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_") == ""
}
