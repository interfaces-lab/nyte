package moves

import (
	"archive/tar"
	"bytes"
	"context"
	"encoding/json/v2"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"time"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/chats"
	"github.com/interfaces-lab/nyte/server/modules/attachments"
	"github.com/interfaces-lab/nyte/server/workspace"
)

const (
	// format is the version of what is in a package. A server refuses one it
	// doesn't know.
	format    = 1
	sizeLimit = attachments.UploadLimit

	manifestEntry = "manifest.json"
	bundleEntry   = "work.bundle"
	chatEntry     = "chat.json"
	fileEntry     = "file-%d"

	tarBlock = 512

	packageExt = ".tar"
	// notesExt is of the list of repositories that have refs of a package.
	notesExt = ".json"
)

var objectName = regexp.MustCompile(`^(?:[0-9a-f]{40}|[0-9a-f]{64})$`)

type manifest struct {
	Version int            `json:"version"`
	Folder  string         `json:"folder"`
	Title   string         `json:"title,omitzero"`
	Chat    bool           `json:"chat,omitzero"`
	Work    workspace.Work `json:"work"`
}

func (m *Moves) path(name string) string { return filepath.Join(m.opts.Dir, name+packageExt) }

func (m *Moves) scratch() (string, error) {
	partial, err := m.uploads.Partial(m.opts.Dir)
	if err != nil {
		return "", err
	}
	return os.MkdirTemp(partial, "move-")
}

// parcel is what goes in a package.
type parcel struct {
	Manifest manifest
	bundle   string
	said     *chats.Exported
}

// write makes the package whole beside where it goes, then moves it there.
func (p *parcel) write(tmp, to string) (int64, error) {
	bundle, err := os.Open(p.bundle)
	if err != nil {
		return 0, err
	}
	defer bundle.Close()
	info, err := bundle.Stat()
	if err != nil {
		return 0, err
	}

	p.Manifest.Chat = p.said != nil
	about, err := json.Marshal(p.Manifest)
	if err != nil {
		return 0, err
	}
	room := sizeLimit - 2*tarBlock - inTar(int64(len(about))) - inTar(info.Size())
	var chat []byte
	var files []string
	if p.said != nil {
		if chat, files, err = pack(p.said, room); err != nil {
			return 0, err
		}
		room -= inTar(int64(len(chat)))
	}
	if room < 0 {
		return 0, workspace.ErrTooLarge
	}

	file, err := os.OpenFile(tmp, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0o600) //nolint:gosec // G304: a file in a folder made for this call.
	if err != nil {
		return 0, err
	}
	defer file.Close()
	out := tar.NewWriter(file)
	add := func(name string, size int64, from io.Reader) error {
		if err := out.WriteHeader(&tar.Header{Name: name, Mode: 0o600, Size: size, ModTime: time.Now()}); err != nil {
			return err
		}
		_, err := io.Copy(out, from)
		return err
	}
	err = errors.Join(add(manifestEntry, int64(len(about)), bytes.NewReader(about)), add(bundleEntry, info.Size(), bundle))
	if err == nil && chat != nil {
		err = add(chatEntry, int64(len(chat)), bytes.NewReader(chat))
	}
	for i, path := range files {
		if err != nil {
			break
		}
		err = func() error {
			sent, err := os.Open(path) //nolint:gosec // G304: a file the server keeps for the chat.
			if err != nil {
				return err
			}
			defer sent.Close()
			info, err := sent.Stat()
			if err != nil {
				return err
			}
			return add(fmt.Sprintf(fileEntry, i), info.Size(), sent)
		}()
	}
	if err := errors.Join(err, out.Close(), file.Sync()); err != nil {
		return 0, err
	}
	whole, err := file.Stat()
	if err != nil {
		return 0, err
	}
	return whole.Size(), os.Rename(tmp, to)
}

// inTar is what an entry of a size takes in a tar.
func inTar(size int64) int64 { return tarBlock + (size+tarBlock-1)/tarBlock*tarBlock }

// contents is a package that is open to read.
type contents struct {
	manifest
	file *os.File
}

func (m *Moves) read(name string) (*contents, func(), error) {
	file, err := os.Open(m.path(name))
	if errors.Is(err, fs.ErrNotExist) {
		return nil, nil, &api.Error{Code: api.CodeNotFound, Message: fmt.Sprintf("there is no package %s here; packages are removed after a day", name)}
	}
	if err != nil {
		return nil, nil, err
	}
	c := &contents{file: file}
	if err := c.about(); err != nil {
		_ = file.Close()
		return nil, nil, err
	}
	return c, func() { _ = file.Close() }, nil
}

func damaged(why string) error {
	return &api.Error{Code: api.CodeConflict, Message: "the package can't be read: " + why}
}

func (c *contents) about() error {
	if err := c.decode(manifestEntry, &c.manifest); err != nil {
		return err
	}
	if c.Version != format {
		return &api.Error{Code: api.CodeConflict, Message: fmt.Sprintf("the package has format %d, and this server reads format %d; update the older of the two servers", c.Version, format)}
	}
	work := c.Work
	for _, name := range []string{work.Tip, work.Snapshot} {
		if !objectName.MatchString(name) {
			return damaged("its manifest names no commit")
		}
	}
	for _, name := range []string{work.Arrived, work.Base} {
		if name != "" && !objectName.MatchString(name) {
			return damaged(fmt.Sprintf("its manifest names %q as a commit", name))
		}
	}
	if !filepath.IsLocal(work.Inside) {
		return damaged(fmt.Sprintf("its folder %q leads out of the checkout", work.Inside))
	}
	return nil
}

// entry finds an entry by its name.
func (c *contents) entry(name string) (io.Reader, error) {
	if _, err := c.file.Seek(0, io.SeekStart); err != nil {
		return nil, err
	}
	in := tar.NewReader(c.file)
	for {
		header, err := in.Next()
		if err != nil {
			return nil, damaged(fmt.Sprintf("%s: %v", name, err))
		}
		if header.Name == name && header.Typeflag == tar.TypeReg {
			if header.Size > sizeLimit {
				return nil, damaged(name + " is too large")
			}
			return in, nil
		}
	}
}

func (c *contents) decode(name string, into any) error {
	in, err := c.entry(name)
	if err != nil {
		return err
	}
	if err := json.UnmarshalRead(in, into); err != nil {
		return damaged(fmt.Sprintf("%s: %v", name, err))
	}
	return nil
}

func (c *contents) extract(name, to string) error {
	in, err := c.entry(name)
	if err != nil {
		return err
	}
	file, err := os.OpenFile(to, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0o600) //nolint:gosec // G304: a new file in a folder the server made.
	if err != nil {
		return err
	}
	_, err = io.Copy(file, in)
	if err != nil {
		err = damaged(fmt.Sprintf("%s: %v", name, err))
	}
	return errors.Join(err, file.Close())
}

// note saves that a repository has refs of a package, before it has them.
func (m *Moves) note(name, repository string) error {
	noted, err := m.noted(name)
	if err != nil || slices.Contains(noted, repository) {
		return err
	}
	encoded, err := json.Marshal(append(noted, repository))
	if err != nil {
		return err
	}
	return os.WriteFile(filepath.Join(m.opts.Dir, name+notesExt), encoded, 0o600)
}

func (m *Moves) noted(name string) ([]string, error) {
	data, err := os.ReadFile(filepath.Join(m.opts.Dir, name+notesExt)) //nolint:gosec // G304: name was checked to be a UUID.
	if errors.Is(err, fs.ErrNotExist) {
		return nil, nil
	}
	var noted []string
	if err == nil {
		err = json.Unmarshal(data, &noted)
	}
	return noted, err
}

// Expire removes the packages last written before cutoff, and the refs the
// repositories they went to have of them.
func (m *Moves) Expire(ctx context.Context, cutoff time.Time) error {
	entries, err := os.ReadDir(m.opts.Dir)
	if errors.Is(err, fs.ErrNotExist) {
		return nil
	}
	if err != nil {
		return err
	}
	written := map[string]time.Time{}
	for _, entry := range entries {
		name, isPackage := strings.CutSuffix(entry.Name(), packageExt)
		if !isPackage {
			name = strings.TrimSuffix(entry.Name(), notesExt)
		}
		info, err := entry.Info()
		if err != nil || checkID(name) != nil {
			continue
		}
		if _, known := written[name]; isPackage || !known {
			written[name] = info.ModTime()
		}
	}
	var failed []error
	for name, at := range written {
		if at.Before(cutoff) {
			failed = append(failed, m.expire(ctx, name))
		}
	}
	return errors.Join(failed...)
}

func (m *Moves) expire(ctx context.Context, name string) error {
	done, err := m.take(ctx, name)
	if err != nil {
		return err
	}
	defer done()
	if err := os.Remove(m.path(name)); err != nil && !errors.Is(err, fs.ErrNotExist) {
		return err
	}
	noted, err := m.noted(name)
	if err != nil {
		return err
	}
	for _, repository := range noted {
		if err := m.opts.Files.DropMove(ctx, repository, name); err != nil {
			return err
		}
	}
	if err := os.Remove(filepath.Join(m.opts.Dir, name+notesExt)); err != nil && !errors.Is(err, fs.ErrNotExist) {
		return err
	}
	return nil
}
