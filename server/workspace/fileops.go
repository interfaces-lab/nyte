package workspace

import (
	"bytes"
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json/v2"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"syscall"
	"time"
	"unicode/utf8"

	"github.com/interfaces-lab/nyte/server/api"
)

// contentLimit is the most bytes files.read answers with and files.write
// takes. It is the size past which a snapshot leaves an untracked file out,
// so what a client can write, an undo can bring back.
const contentLimit = snapshotFileLimit

const (
	// putLimit is the most bytes a file sent over HTTP may hold.
	putLimit = 100 << 20

	// putIdle is how long a file sent over HTTP may go without a byte of
	// it arriving before it is given up on, however long the whole takes.
	putIdle = 30 * time.Second
)

// absent is the version of a file that isn't there: what files.write
// expects of one that must not be there yet, and what files.follow says of
// one that is gone.
const absent = "absent"

type readParams struct {
	api.Object

	Folder string `json:"folder"`
	Path   string `json:"path"`
	Base64 bool   `json:"base64,omitzero"`
}

// Content is a file as it is on disk. A file read as text has Text, or
// says Binary when it isn't UTF-8; one read as bytes has Base64. A file over
// the limit has neither, and no version, and Limit says how large that is.
// Only a follower is told a file is Absent, with absent as its version.
type Content struct {
	api.Object

	Absent  bool   `json:"absent,omitzero"`
	Text    string `json:"text,omitzero"`
	Base64  string `json:"base64,omitzero"`
	Binary  bool   `json:"binary,omitzero"`
	Size    int64  `json:"size"`
	Version string `json:"version,omitzero"`
	Limit   int    `json:"limit,omitzero"`
}

type followParams struct {
	api.Object

	Folder  string `json:"folder"`
	Path    string `json:"path"`
	Base64  bool   `json:"base64,omitzero"`
	Version string `json:"version,omitzero"`
}

type writeParams struct {
	api.Object

	Folder string `json:"folder"`
	Path   string `json:"path"`
	Text   string `json:"text,omitzero"`
	Base64 string `json:"base64,omitzero"`
	Expect string `json:"expect,omitzero"`
}

type wrote struct {
	api.Object

	Cursor  Cursor `json:"cursor"`
	Version string `json:"version"`
}

type moveParams struct {
	api.Object

	Folder string `json:"folder"`
	From   string `json:"from"`
	To     string `json:"to"`
}

type removed struct {
	api.Object

	Cursor Cursor `json:"cursor"`
	Before string `json:"before,omitzero"`
}

type readMode uint8

const (
	readText readMode = iota
	readBase64
)

func (w *Workspace) read(_ context.Context, _ api.Owner, p readParams) (Content, error) {
	root, err := rooted(p.Folder)
	if err != nil {
		return Content{}, err
	}

	defer root.Close()

	mode := readText
	if p.Base64 {
		mode = readBase64
	}

	return readContent(root, p.Path, mode)
}

// follow is read that stays open: it answers what read answers, and again
// whenever the file holds something else. A file that isn't there is an
// answer too, so a follower sees a file go and come back.
func (w *Workspace) follow(ctx context.Context, _ api.Owner, p followParams, emit func(Content) error) (api.None, error) {
	t, root, err := w.opened(p.Folder)
	if err != nil {
		return api.None{}, err
	}

	defer root.Close()

	// held is the version the caller holds: the one it came with, then the
	// last one sent. A file too large to have a version is told apart by
	// its size. last is the file as it was last read, so an event for some
	// other file in the folder costs one stat here.
	held, size := p.Version, int64(-1)

	var last fs.FileInfo

	for {
		wake := t.wait()

		info, err := root.Stat(p.Path)

		now := Content{Absent: true, Version: absent}

		switch {
		case errors.Is(err, fs.ErrNotExist):
		case err != nil:
			return api.None{}, refusal(err, p.Path)
		case last != nil && info.Size() == last.Size() && info.ModTime().Equal(last.ModTime()):
			now.Version, now.Size = held, size
		default:
			mode := readText
			if p.Base64 {
				mode = readBase64
			}

			if now, err = readContent(root, p.Path, mode); err != nil {
				return api.None{}, err
			}
		}

		if now.Version != held || now.Version == "" && now.Size != size {
			if err := emit(now); err != nil {
				return api.None{}, err
			}
		}

		held, size, last = now.Version, now.Size, info

		select {
		case <-wake:
		case <-ctx.Done():
			return api.None{}, ctx.Err()
		}

		select {
		case <-time.After(settleFor):
		case <-ctx.Done():
			return api.None{}, ctx.Err()
		}
	}
}

// rooted opens a folder so that no path given with it leads out of it.
func rooted(folder string) (*os.Root, error) {
	if !filepath.IsAbs(folder) {
		return nil, &api.Error{Code: api.CodeBadRequest, Message: fmt.Sprintf("folder is %q; give an absolute path", folder)}
	}

	root, err := os.OpenRoot(folder)
	if err != nil {
		return nil, refusal(err, folder)
	}

	return root, nil
}

// readContent reads a file as files.read answers it.
func readContent(root *os.Root, path string, mode readMode) (Content, error) {
	info, err := root.Stat(path)
	if err != nil {
		return Content{}, refusal(err, path)
	}

	if info.Size() > contentLimit {
		return Content{Size: info.Size(), Limit: contentLimit}, nil
	}

	data, err := root.ReadFile(path)
	if err != nil {
		return Content{}, refusal(err, path)
	}

	sum := sha256.Sum256(data)
	read := Content{Size: int64(len(data)), Version: version(sum[:])}

	switch {
	case mode == readBase64:
		read.Base64 = base64.StdEncoding.EncodeToString(data)
	case binary(data) || !utf8.Valid(data):
		read.Binary = true
	default:
		read.Text = string(data)
	}

	return read, nil
}

// version names a file's content from its SHA-256, so two reads of the same
// bytes agree whatever happened to the file's times in between.
func version(sum []byte) string {
	return hex.EncodeToString(sum[:16])
}

func (w *Workspace) write(ctx context.Context, _ api.Owner, p writeParams) (wrote, error) {
	data := []byte(p.Text)

	if p.Base64 != "" {
		var err error

		if data, err = base64.StdEncoding.DecodeString(p.Base64); err != nil || p.Text != "" {
			return wrote{}, &api.Error{Code: api.CodeBadRequest, Message: "give text, or base64 in the standard encoding, and not both"}
		}
	}

	if len(data) > contentLimit {
		return wrote{}, &api.Error{Code: api.CodeBadRequest, Message: fmt.Sprintf("%s would be %d bytes, over the limit of %d", p.Path, len(data), contentLimit)}
	}

	return w.put(ctx, p.Folder, p.Path, p.Expect, bytes.NewReader(data))
}

// put writes a file from a stream, which is how a body of any size arrives
// over HTTP. expect is the version the file must still have, absent for a
// file that must not be there, or nothing to replace whatever is there.
func (w *Workspace) put(ctx context.Context, folder, path, expect string, body io.Reader) (wrote, error) {
	t, root, err := w.opened(folder)
	if err != nil {
		return wrote{}, err
	}

	defer root.Close()

	return w.store(ctx, t, root, path, expect, body)
}

// store is put in a folder that is already open. The body goes to a file
// beside path first, outside the lock every write takes, so one that is
// slow to arrive holds up no other write, and one that never arrives whole
// leaves the file as it was. The new file then takes the old one's place
// and its mode in one rename, unless the old one is reached through a
// symlink or by other names: those keep pointing at it, so it takes the
// new content in place.
func (w *Workspace) store(ctx context.Context, t *tree, root *os.Root, path, expect string, body io.Reader) (wrote, error) {
	err := root.MkdirAll(filepath.Dir(path), 0o755)
	if err != nil {
		return wrote{}, refusal(err, path)
	}

	spool := filepath.Join(filepath.Dir(path), "."+filepath.Base(path)+"."+rand.Text()+".nyte")

	file, err := root.OpenFile(spool, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0o644)
	if err != nil {
		return wrote{}, refusal(err, path)
	}

	// Once the file has taken its place, there is nothing here to remove.
	defer func() { _ = root.Remove(spool) }()

	sum := sha256.New()
	_, err = io.Copy(io.MultiWriter(file, sum), body)

	err = errors.Join(err, file.Close())
	if err != nil {
		return wrote{}, err
	}

	// One write at a time, so nothing lands between the check and the write.
	w.writing.Lock()
	defer w.writing.Unlock()

	info, err := root.Stat(path)

	switch {
	case err == nil:
		err = root.Chmod(spool, info.Mode().Perm())
	case errors.Is(err, fs.ErrNotExist):
		err = nil
	}

	if err != nil {
		return wrote{}, refusal(err, path)
	}

	switch expect {
	case "":
	case absent:
		if info != nil {
			return wrote{}, &api.Error{Code: api.CodeConflict, Message: path + " is already there"}
		}
	default:
		held, failed := root.Open(path)
		if errors.Is(failed, fs.ErrNotExist) {
			return wrote{}, &api.Error{Code: api.CodeConflict, Message: path + " is gone since it was read"}
		}

		if failed != nil {
			return wrote{}, refusal(failed, path)
		}

		had := sha256.New()
		_, failed = io.Copy(had, held)

		failed = errors.Join(failed, held.Close())
		if failed != nil {
			return wrote{}, failed
		}

		if version(had.Sum(nil)) != expect {
			return wrote{}, &api.Error{Code: api.CodeConflict, Message: path + " changed since it was read"}
		}
	}

	if linked(root, path) {
		err = copyOver(root, spool, path)
	} else {
		err = root.Rename(spool, path)
	}

	if err != nil {
		return wrote{}, refusal(err, path)
	}

	cursor, err := t.settle(ctx)

	return wrote{Cursor: cursor, Version: version(sum.Sum(nil))}, err
}

// linked says whether path is a symlink or a file with other names.
func linked(root *os.Root, path string) bool {
	info, err := root.Lstat(path)
	if err != nil {
		return false
	}

	held, ok := info.Sys().(*syscall.Stat_t)

	return info.Mode()&fs.ModeSymlink != 0 || ok && held.Nlink > 1
}

// copyOver writes the whole of from over what to holds, through any link.
func copyOver(root *os.Root, from, to string) error {
	source, err := root.Open(from)
	if err != nil {
		return err
	}

	defer func() { _ = source.Close() }()

	target, err := root.OpenFile(to, os.O_WRONLY|os.O_TRUNC, 0)
	if err != nil {
		return err
	}

	_, err = io.Copy(target, source)

	return errors.Join(err, target.Close())
}

func (w *Workspace) mkdir(ctx context.Context, _ api.Owner, p pathParams) (written, error) {
	t, root, err := w.opened(p.Folder)
	if err != nil {
		return written{}, err
	}

	defer root.Close()

	err = root.MkdirAll(p.Path, 0o755)
	if err != nil {
		return written{}, refusal(err, p.Path)
	}

	cursor, err := t.settle(ctx)

	return written{Cursor: cursor}, err
}

func (w *Workspace) move(ctx context.Context, _ api.Owner, p moveParams) (written, error) {
	t, root, err := w.opened(p.Folder)
	if err != nil {
		return written{}, err
	}

	defer root.Close()

	w.writing.Lock()
	defer w.writing.Unlock()

	from, err := root.Lstat(p.From)
	if err != nil {
		return written{}, refusal(err, p.From)
	}

	// On a disk that ignores case, a file's own name in another case is
	// already there, and it is still the file to move.
	if to, taken := root.Lstat(p.To); taken == nil && !os.SameFile(from, to) {
		return written{}, &api.Error{Code: api.CodeConflict, Message: p.To + " is already there"}
	}

	err = root.MkdirAll(filepath.Dir(p.To), 0o755)
	if err != nil {
		return written{}, refusal(err, p.To)
	}

	err = root.Rename(p.From, p.To)
	if err != nil {
		return written{}, refusal(err, p.To)
	}

	cursor, err := t.settle(ctx)

	return written{Cursor: cursor}, err
}

func (w *Workspace) remove(ctx context.Context, _ api.Owner, p pathsParams) (removed, error) {
	t, root, err := w.opened(p.Folder)
	if err != nil {
		return removed{}, err
	}

	defer root.Close()

	trash, err := exec.LookPath("trash")
	if err != nil {
		return removed{}, &api.Error{Code: api.CodeConflict, Message: "this system has no trash command to remove files with"}
	}

	gone := make([]string, 0, len(p.Paths))

	for _, path := range p.Paths {
		_, err = root.Lstat(path)
		if err != nil {
			return removed{}, refusal(err, path)
		}

		gone = append(gone, filepath.Join(t.root, path))
	}

	before := w.Snapshot(ctx, t.root)

	// The system's own command moves them, so they are in the user's Trash
	// as if Finder had put them there.
	out, failed := exec.CommandContext(ctx, trash, gone...).CombinedOutput() //nolint:gosec // G204: the paths were each found inside the folder.
	if failed != nil {
		return removed{}, &api.Error{Code: api.CodeConflict, Message: strings.TrimSpace(string(out))}
	}

	cursor, err := t.settle(ctx)

	return removed{Cursor: cursor, Before: before}, err
}

// opened finds a folder's tree and opens the folder so that no path given
// with it leads out of it.
func (w *Workspace) opened(folder string) (*tree, *os.Root, error) {
	t, err := w.tree(folder)
	if err != nil {
		return nil, nil, err
	}

	root, err := os.OpenRoot(t.root)
	if err != nil {
		return nil, nil, refusal(err, folder)
	}

	return t, root, nil
}

// refusal turns what the system said about a path into the caller's
// mistake: a path that isn't there, or one that leads out of its folder.
func refusal(err error, path string) error {
	switch failed, _ := errors.AsType[*fs.PathError](err); {
	case errors.Is(err, fs.ErrNotExist):
		return &api.Error{Code: api.CodeNotFound, Message: path + " is not there"}
	case failed != nil:
		return &api.Error{Code: api.CodeBadRequest, Message: fmt.Sprintf("%s: %v", path, failed.Err)}
	}

	return err
}

// ServeFile serves a file's bytes over HTTP, for what a JSON frame is the
// wrong size or shape for: a video a player seeks in, a large paste. The
// folder and the path come as query parameters, and mean what they mean to
// files.read.
//
// GET answers the bytes, with ranges and Last-Modified as net/http serves
// any file. PUT writes the body as files.write does, with expect as a query
// parameter, and answers what files.write answers. A body past putLimit is
// refused with 413, and one that stops arriving for putIdle is given up on;
// either way the file stays as it was.
func (w *Workspace) ServeFile(rw http.ResponseWriter, r *http.Request) {
	query := r.URL.Query()
	folder, path := query.Get("folder"), query.Get("path")

	if r.Method == http.MethodPut {
		if r.ContentLength > putLimit {
			refuseHTTP(rw, &http.MaxBytesError{Limit: putLimit})

			return
		}

		body := http.MaxBytesReader(rw, arriving{ReadCloser: r.Body, conn: http.NewResponseController(rw)}, putLimit)

		saved, err := w.put(r.Context(), folder, path, query.Get("expect"), body)
		if err != nil {
			refuseHTTP(rw, err)

			return
		}

		_ = json.MarshalWrite(rw, saved)

		return
	}

	root, err := rooted(folder)
	if err != nil {
		refuseHTTP(rw, err)

		return
	}

	defer root.Close()

	file, err := root.Open(path)
	if err != nil {
		refuseHTTP(rw, refusal(err, path))

		return
	}

	defer file.Close()

	info, err := file.Stat()
	if err != nil {
		refuseHTTP(rw, err)

		return
	}

	http.ServeContent(rw, r, path, info.ModTime(), file)
}

// arriving is a request body that is given up on once putIdle passes
// without a byte of it.
type arriving struct {
	io.ReadCloser

	conn *http.ResponseController
}

func (a arriving) Read(p []byte) (int, error) {
	if err := a.conn.SetReadDeadline(time.Now().Add(putIdle)); err != nil {
		return 0, err
	}

	n, err := a.ReadCloser.Read(p)

	// The connection reads on while the request is answered, and a write
	// that settles slowly mustn't take it for one that stalled.
	if errors.Is(err, io.EOF) {
		_ = a.conn.SetReadDeadline(time.Time{})
	}

	return n, err
}

func refuseHTTP(rw http.ResponseWriter, err error) {
	if tooLarge, ok := errors.AsType[*http.MaxBytesError](err); ok {
		rw.WriteHeader(http.StatusRequestEntityTooLarge)

		_ = json.MarshalWrite(rw, &api.Error{Code: api.CodeBadRequest, Message: fmt.Sprintf("a file sent over HTTP may be up to %d MB, and this one is larger; the file is as it was", tooLarge.Limit>>20)})

		return
	}

	refused, ok := errors.AsType[*api.Error](err)
	if !ok {
		refused = &api.Error{Code: api.CodeInternal, Message: err.Error()}
	}

	status := map[api.Code]int{api.CodeBadRequest: http.StatusBadRequest, api.CodeNotFound: http.StatusNotFound, api.CodeConflict: http.StatusConflict}[refused.Code]
	if status == 0 {
		status = http.StatusInternalServerError
	}

	rw.WriteHeader(status)

	_ = json.MarshalWrite(rw, refused)
}
