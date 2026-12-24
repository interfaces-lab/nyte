package debug

import (
	"archive/tar"
	"bytes"
	"cmp"
	"compress/gzip"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"syscall"
	"time"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/internal/id"
	"github.com/interfaces-lab/nyte/server/modules/code"
)

const (
	// fetchWithin is how long a fetch may take, and unpackLimit the most it
	// may unpack to.
	fetchWithin = 5 * time.Minute
	unpackLimit = 64 << 20
)

// unpacked is the folder a fetched build is unpacked in. Its name has the
// build's hash, so another build is never taken for it.
func (d *Debug) unpacked(row *Adapter) string {
	return filepath.Join(d.fetched, fmt.Sprintf("%s-%s-%s", row.Name, row.Fetch.Version, row.Fetch.SHA256[:12]))
}

// onPath is where a program is on the PATH that what the debugger starts
// gets, or empty.
func (d *Debug) onPath(program string, chat *id.Chat) string {
	for _, dir := range filepath.SplitList(d.path(chat)) {
		at := filepath.Join(dir, program)
		if info, err := os.Stat(at); err == nil && !info.IsDir() && info.Mode()&0o111 != 0 {
			return at
		}
	}
	return ""
}

// usable is a row as it can be used here: whether its adapter is there, and
// the command that starts it. One on the PATH is used before one that was
// fetched.
func (d *Debug) usable(row *Adapter, chat *id.Chat) (listed Row, command []string) {
	listed = Row{Name: row.Name, Files: row.Files, State: "ready", Launches: kinds(row)}
	if row.Needs != "" {
		listed.Program = d.onPath(row.Needs, chat)
	}
	if row.Needs == "" || listed.Program != "" {
		command = row.Command
	}
	lacks := fmt.Sprintf("%s is not on the PATH of the Nyte server; install %s", row.Needs, row.Install)
	if from := row.Fetch; from != nil {
		_, err := os.Stat(d.unpacked(row))
		listed.Build = &Build{Version: from.Version, URL: from.URL, Size: from.Size, Installed: err == nil}
		runs := from.Needs == "" || d.onPath(from.Needs, chat) != ""
		lacks = fmt.Sprintf("%s is not on the PATH of the Nyte server; nyte debug adapters --install %s fetches version %s, %.1f MB", row.Needs, row.Name, from.Version, float64(from.Size)/1e6)
		switch {
		case command != nil:
		case err == nil && runs:
			listed.Program = d.unpacked(row)
			command = make([]string, len(from.Command))
			for i, word := range from.Command {
				command[i] = strings.ReplaceAll(word, "{fetched}", listed.Program)
			}
		case !runs:
			lacks = fmt.Sprintf("%s, which runs it, is not on the PATH of the Nyte server; install %s", from.Needs, from.Needs)
		}
	}
	if command == nil {
		listed.State, listed.Message = "missing", lacks
	}
	return listed, command
}

func (d *Debug) install(ctx context.Context, _ api.Owner, p adapterParams) (adaptersResult, error) {
	row, err := named(p.Adapter)
	if err != nil {
		return adaptersResult{}, err
	}
	// Of two calls at once the second waits, and finds the adapter there.
	select {
	case d.fetching <- struct{}{}:
		defer func() { <-d.fetching }()
	case <-ctx.Done():
		return adaptersResult{}, ctx.Err()
	}
	answered := func(fetched bool, unavailable string) adaptersResult {
		listed, _ := d.usable(row, nil)
		result := adaptersResult{Adapters: []Row{listed}, Fetched: fetched, Answer: code.Answer{State: code.Complete, Provider: row.Name}}
		if unavailable == "" {
			unavailable = listed.Message
		}
		if unavailable != "" {
			result.Answer.State, result.Answer.Reason = code.Unavailable, unavailable
		}
		return result
	}
	listed, _ := d.usable(row, nil)
	switch {
	case listed.State == "ready" || row.Fetch != nil && listed.Build.Installed:
		return answered(false, ""), nil
	case row.Fetch == nil:
		return answered(false, "Nyte fetches no build of "+row.Name+": "+listed.Message), nil
	}
	if err := d.fetch(ctx, row); err != nil {
		if ctx.Err() != nil {
			return adaptersResult{}, ctx.Err()
		}
		return answered(false, fmt.Sprintf("%s %s was not installed: %s; nothing was left behind", row.Name, row.Fetch.Version, err)), nil
	}
	return answered(true, ""), nil
}

// fetch downloads the row's build, checks it, and only then unpacks it. The
// folder it is unpacked in gets its name last, in one step.
func (d *Debug) fetch(ctx context.Context, row *Adapter) error {
	from := row.Fetch
	ctx, cancel := context.WithTimeout(ctx, fetchWithin)
	defer cancel()
	asked, err := http.NewRequestWithContext(ctx, http.MethodGet, from.URL, nil)
	if err != nil {
		return err
	}
	answer, err := http.DefaultClient.Do(asked)
	if err != nil {
		return fmt.Errorf("it could not be fetched: %w", err)
	}
	defer func() { _ = answer.Body.Close() }()
	if answer.StatusCode != http.StatusOK {
		return fmt.Errorf("%s answered %s", from.URL, answer.Status)
	}
	build, err := io.ReadAll(io.LimitReader(answer.Body, from.Size+1))
	if err != nil {
		return fmt.Errorf("the download broke off after %d of %d bytes: %w", len(build), from.Size, err)
	}
	if sum := sha256.Sum256(build); int64(len(build)) != from.Size || hex.EncodeToString(sum[:]) != from.SHA256 {
		return fmt.Errorf("what %s sent is not the build Nyte expects: its sha256 is %x and not %s", from.URL, sum, from.SHA256)
	}

	if err := os.MkdirAll(d.fetched, 0o700); err != nil {
		return kept(err)
	}
	tmp, err := os.MkdirTemp(d.fetched, unpacking)
	if err != nil {
		return kept(err)
	}
	defer func() { _ = os.RemoveAll(tmp) }()
	if err := unpack(build, tmp); err != nil {
		return kept(err)
	}
	if err := os.Rename(tmp, d.unpacked(row)); err != nil {
		return kept(err)
	}
	d.clear(row, filepath.Base(d.unpacked(row)))
	return nil
}

// unpacking begins the name of a folder that is being written or removed.
const unpacking = ".tmp-"

// kept says why a build could not be written.
func kept(err error) error {
	if errors.Is(err, syscall.ENOSPC) {
		return errors.New("the disk is full")
	}
	return fmt.Errorf("it could not be unpacked: %w", err)
}

func unpack(build []byte, dir string) error {
	root, err := os.OpenRoot(dir)
	if err != nil {
		return err
	}
	defer func() { _ = root.Close() }()
	unzipped, err := gzip.NewReader(bytes.NewReader(build))
	if err != nil {
		return err
	}
	left := int64(unpackLimit)
	for files := tar.NewReader(unzipped); ; {
		file, err := files.Next()
		if errors.Is(err, io.EOF) {
			return nil
		}
		if err != nil {
			return err
		}
		if file.Typeflag == tar.TypeDir {
			continue
		}
		if left -= file.Size; file.Typeflag != tar.TypeReg || left < 0 {
			return fmt.Errorf("%s is not a file, or is past %d bytes", file.Name, unpackLimit)
		}
		name := filepath.Clean(filepath.FromSlash(file.Name))
		if err := root.MkdirAll(filepath.Dir(name), 0o700); err != nil {
			return err
		}
		out, err := root.OpenFile(name, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0o600)
		if err != nil {
			return err
		}
		_, err = io.Copy(out, files) //nolint:gosec // G110: the entry's size is counted against unpackLimit.
		if err := cmp.Or(err, out.Close()); err != nil {
			return err
		}
	}
}

// clear removes the builds of a row but one, and says whether there were any.
func (d *Debug) clear(row *Adapter, but string) (cleared bool) {
	held, _ := os.ReadDir(d.fetched)
	for _, build := range held {
		if !strings.HasPrefix(build.Name(), row.Name+"-") || build.Name() == but {
			continue
		}
		cleared = true
		// A build that is half removed is under a name nothing looks for.
		gone := filepath.Join(d.fetched, unpacking+build.Name())
		_ = os.Rename(filepath.Join(d.fetched, build.Name()), gone)
		_ = os.RemoveAll(gone)
	}
	return cleared
}

func (d *Debug) uninstall(ctx context.Context, _ api.Owner, p adapterParams) (adaptersResult, error) {
	row, err := named(p.Adapter)
	if err != nil {
		return adaptersResult{}, err
	}
	select {
	case d.fetching <- struct{}{}:
		defer func() { <-d.fetching }()
	case <-ctx.Done():
		return adaptersResult{}, ctx.Err()
	}
	if listed, _ := d.usable(row, nil); row.Fetch != nil && listed.Program == d.unpacked(row) {
		d.mu.Lock()
		used := ""
		for name, s := range d.sessions {
			if s.row.Name == row.Name {
				used = name
			}
		}
		d.mu.Unlock()
		if used != "" {
			return adaptersResult{}, &api.Error{Code: api.CodeConflict, Message: fmt.Sprintf("the debug session %s runs under %s; debug.stop ends it", used, row.Name)}
		}
	}
	if !d.clear(row, "") {
		return adaptersResult{}, &api.Error{Code: api.CodeNotFound, Message: "Nyte has fetched no build of " + row.Name}
	}
	listed, _ := d.usable(row, nil)
	return adaptersResult{Adapters: []Row{listed}, Answer: code.Answer{State: code.Complete, Provider: row.Name}}, nil
}

// named is the row with a name.
func named(name string) (*Adapter, error) {
	at := slices.IndexFunc(Adapters, func(a Adapter) bool { return a.Name == name })
	if at < 0 {
		return nil, &api.Error{Code: api.CodeBadRequest, Message: fmt.Sprintf("adapter is %q; the rows are %s", name, rows())}
	}
	return &Adapters[at], nil
}
