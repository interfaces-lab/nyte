package secrets

import (
	"context"
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/google/jsonschema-go/jsonschema"

	"github.com/interfaces-lab/nyte/server/api"
)

type Secrets struct {
	dir    string
	mu     sync.Mutex
	timer  *time.Timer
	closed bool
}

func New(dir string) *Secrets {
	return &Secrets{dir: dir}
}

type putParams struct {
	api.Object
	Name  Name   `json:"name" jsonschema:"such as GITHUB_TOKEN"`
	Value string `json:"value"`
	Days  days   `json:"days,omitzero" jsonschema:"how many days to keep the secret, up to 30. Left out, it is kept until it is removed"`
}

type Name string

var validName = regexp.MustCompile("^[A-Za-z_][A-Za-z0-9_]{0,127}$")

func (Name) JSONSchema() *jsonschema.Schema {
	return &jsonschema.Schema{Type: "string", Pattern: validName.String()}
}

type days int

func (days) JSONSchema() *jsonschema.Schema {
	return &jsonschema.Schema{Type: "integer", Minimum: new(0.0), Maximum: new(30.0)}
}

type putResult struct {
	api.Object
	Path string `json:"path" jsonschema:"the file holding the value, readable only by the owner"`
}

type nameParams struct {
	api.Object
	Name string `json:"name"`
}

type Secret struct {
	Name      string    `json:"name"`
	Path      string    `json:"path" jsonschema:"the file holding the value, readable only by the owner"`
	UpdatedAt time.Time `json:"updated_at" jsonschema:"when the value was last set"`
	ExpiresAt time.Time `json:"expires_at,omitzero" jsonschema:"when the secret is removed, absent when it is kept until it is removed"`
}

type listResult struct {
	api.Object
	Secrets []Secret `json:"secrets"`
}

func (s *Secrets) Methods() []api.Method {
	return []api.Method{
		api.Define("secrets.put", "Keep a secret the owner gave, such as an API key an agent asked for, in a file only the owner can read, replacing one of the same name, and answer with the file's path. With days, the secret is removed that many days after it is set. Hand a command the path, never the value: the model doesn't see what the file holds.", s.put),
		api.Define("secrets.list", "Read the names of the secrets kept, sorted by name, with each one's file, when it was last set and when it expires, if it does. Their values are never sent.", s.list, api.Repeatable),
		api.Define("secrets.remove", "Delete a secret's file. Removing one that isn't there changes nothing.", s.remove),
	}
}

func (s *Secrets) put(_ context.Context, _ api.Engine, p putParams) (putResult, error) {
	name := string(p.Name)
	if err := os.MkdirAll(s.dir, 0o700); err != nil {
		return putResult{}, err
	}

	tmp, err := os.CreateTemp(s.dir, "."+name+"-*")
	if err != nil {
		return putResult{}, err
	}
	_, err = tmp.WriteString(p.Value)
	err = errors.Join(err, tmp.Sync(), tmp.Close())

	s.mu.Lock()
	defer s.mu.Unlock()

	path := filepath.Join(s.dir, name)
	if p.Days != 0 {
		path += ".days-" + strconv.Itoa(int(p.Days))
	}
	if err == nil {
		err = os.Rename(tmp.Name(), path)
	}
	if err != nil {
		_ = os.Remove(tmp.Name())
		return putResult{}, err
	}
	if _, err := s.scan(name, path); err != nil {
		return putResult{}, err
	}
	return putResult{Path: path}, nil
}

func (s *Secrets) list(context.Context, api.Owner, api.None) (listResult, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.scan("", "")
}

func (s *Secrets) remove(_ context.Context, _ api.Owner, p nameParams) (api.None, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	_, err := s.scan(p.Name, "")
	return api.None{}, err
}

func (s *Secrets) Expire() error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.closed {
		return nil
	}
	_, err := s.scan("", "")
	return err
}

func (s *Secrets) Close() {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.closed = true
	if s.timer != nil {
		s.timer.Stop()
	}
}

func (s *Secrets) scan(replace, keep string) (listResult, error) {
	entries, err := os.ReadDir(s.dir)
	if errors.Is(err, fs.ErrNotExist) {
		return listResult{Secrets: []Secret{}}, nil
	}
	if err != nil {
		return listResult{}, err
	}
	now := time.Now()
	var next time.Time
	latest := make(map[string]Secret, len(entries))
	for _, entry := range entries {
		name, days, timed := strings.Cut(entry.Name(), ".days-")
		if !entry.Type().IsRegular() || !validName.MatchString(name) {
			continue
		}
		info, err := entry.Info()
		if err != nil {
			return listResult{}, err
		}
		secret := Secret{Name: name, Path: filepath.Join(s.dir, entry.Name()), UpdatedAt: info.ModTime().UTC()}
		if timed {
			n, err := strconv.Atoi(days)
			if err != nil {
				continue
			}
			secret.ExpiresAt = secret.UpdatedAt.Add(time.Duration(n) * 24 * time.Hour)
		}
		if old, ok := latest[name]; ok {
			if old.Path == keep || (secret.Path != keep && old.UpdatedAt.After(secret.UpdatedAt)) {
				old, secret = secret, old
			}
			if err := os.Remove(old.Path); err != nil && !errors.Is(err, fs.ErrNotExist) {
				return listResult{}, err
			}
		}
		latest[name] = secret
	}
	secrets := make([]Secret, 0, len(latest))
	for _, secret := range latest {
		if (secret.Name == replace && secret.Path != keep) || (!secret.ExpiresAt.IsZero() && !now.Before(secret.ExpiresAt)) {
			if err := os.Remove(secret.Path); err != nil && !errors.Is(err, fs.ErrNotExist) {
				return listResult{}, err
			}
			continue
		}
		if !secret.ExpiresAt.IsZero() && (next.IsZero() || secret.ExpiresAt.Before(next)) {
			next = secret.ExpiresAt
		}
		secrets = append(secrets, secret)
	}
	slices.SortFunc(secrets, func(a, b Secret) int { return strings.Compare(a.Name, b.Name) })
	if s.timer != nil {
		s.timer.Stop()
	}
	if !next.IsZero() && !s.closed {
		s.timer = time.AfterFunc(time.Until(next), func() { _ = s.Expire() })
	}
	return listResult{Secrets: secrets}, nil
}
