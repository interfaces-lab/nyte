package secrets

import (
	"context"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/interfaces-lab/nyte/server/api"
)

const (
	nameLimit  = 128
	valueLimit = 64 << 10
)

// Secrets stores owner-readable secret files isolated from client reads.
type Secrets struct {
	dir    string
	mu     sync.Mutex
	timer  *time.Timer
	closed bool
}

// New returns a Secrets store backed by dir.
func New(dir string) *Secrets {
	return &Secrets{dir: dir}
}

type putParams struct {
	api.Object
	Name  string `json:"name" jsonschema:"letters, digits and underscores, not starting with a digit, such as GITHUB_TOKEN"`
	Value string `json:"value"`
	Days  int    `json:"days,omitzero" jsonschema:"days to keep this secret, 1 to 30, omitted for no expiry"`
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
	ExpiresAt time.Time `json:"expires_at,omitzero"`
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
	case p.Days < 0 || p.Days > 30:
		return putResult{}, &api.Error{Code: api.CodeBadRequest, Message: "secrets.put: give 1 to 30 days or omit days to keep the secret"}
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

	s.mu.Lock()
	defer s.mu.Unlock()

	// Publish the lifetime and value in the same rename. Plain names are the
	// permanent files written by older servers.
	path := filepath.Join(s.dir, p.Name)
	if p.Days != 0 {
		path += ".days-" + strconv.Itoa(p.Days)
	}
	if err == nil {
		err = os.Rename(tmp.Name(), path)
	}
	if err != nil {
		_ = os.Remove(tmp.Name())
		return putResult{}, err
	}
	if _, err := s.scan(p.Name, path); err != nil {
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
	if !validName(p.Name) {
		return api.None{}, &api.Error{Code: api.CodeBadRequest, Message: fmt.Sprintf("secrets.remove: no secret can be named %q", p.Name)}
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	_, err := s.scan(p.Name, "")
	return api.None{}, err
}

// Expire removes expired secrets after startup or sleep and schedules the next expiry.
func (s *Secrets) Expire() error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.closed || s.dir == "" {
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

// scan removes expired values and any older file replaced by keep.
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
		if !entry.Type().IsRegular() || !validName(name) {
			continue
		}
		info, err := entry.Info()
		if err != nil {
			return listResult{}, err
		}
		secret := Secret{Name: name, Path: filepath.Join(s.dir, entry.Name()), UpdatedAt: info.ModTime().UTC()}
		if timed {
			n, err := strconv.Atoi(days)
			if err != nil || n < 1 || n > 30 {
				continue
			}
			secret.ExpiresAt = secret.UpdatedAt.Add(time.Duration(n) * 24 * time.Hour)
		}
		// A crash after publishing a replacement can leave both lifetimes.
		// Resolve that pair before checking expiry so an old value cannot return.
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
	kept := make([]Secret, 0, len(latest))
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
		kept = append(kept, secret)
	}
	slices.SortFunc(kept, func(a, b Secret) int { return strings.Compare(a.Name, b.Name) })
	if s.timer != nil {
		s.timer.Stop()
	}
	if !next.IsZero() && !s.closed {
		s.timer = time.AfterFunc(time.Until(next), func() { _ = s.Expire() })
	}
	return listResult{Secrets: kept}, nil
}

func validName(name string) bool {
	return name != "" && len(name) <= nameLimit && (name[0] < '0' || name[0] > '9') &&
		strings.Trim(name, "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_") == ""
}
