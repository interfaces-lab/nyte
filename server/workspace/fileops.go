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

const contentLimit = snapshotFileLimit

const (
	putLimit = 100 << 20

	putIdle = 30 * time.Second
)

const absent = "absent"

type readParams struct {
	api.Object

	Folder string `json:"folder"`
	Path   string `json:"path"`
	Base64 bool   `json:"base64,omitzero"`
}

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

func (w *Workspace) follow(ctx context.Context, _ api.Owner, p followParams, emit func(Content) error) (api.None, error) {
	t, root, err := w.opened(p.Folder)
	if err != nil {
		return api.None{}, err
	}

	defer root.Close()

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

func (w *Workspace) put(ctx context.Context, folder, path, expect string, body io.Reader) (wrote, error) {
	t, root, err := w.opened(folder)
	if err != nil {
		return wrote{}, err
	}

	defer root.Close()

	return w.store(ctx, t, root, path, expect, body)
}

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

	defer func() { _ = root.Remove(spool) }()

	sum := sha256.New()
	_, err = io.Copy(io.MultiWriter(file, sum), body)

	err = errors.Join(err, file.Close())
	if err != nil {
		return wrote{}, err
	}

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

func linked(root *os.Root, path string) bool {
	info, err := root.Lstat(path)
	if err != nil {
		return false
	}

	held, ok := info.Sys().(*syscall.Stat_t)

	return info.Mode()&fs.ModeSymlink != 0 || ok && held.Nlink > 1
}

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

	out, failed := exec.CommandContext(ctx, trash, gone...).CombinedOutput() //nolint:gosec // G204: the paths were each found inside the folder.
	if failed != nil {
		return removed{}, &api.Error{Code: api.CodeConflict, Message: strings.TrimSpace(string(out))}
	}

	cursor, err := t.settle(ctx)

	return removed{Cursor: cursor, Before: before}, err
}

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

func refusal(err error, path string) error {
	switch failed, _ := errors.AsType[*fs.PathError](err); {
	case errors.Is(err, fs.ErrNotExist):
		return &api.Error{Code: api.CodeNotFound, Message: path + " is not there"}
	case failed != nil:
		return &api.Error{Code: api.CodeBadRequest, Message: fmt.Sprintf("%s: %v", path, failed.Err)}
	}

	return err
}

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

type arriving struct {
	io.ReadCloser

	conn *http.ResponseController
}

func (a arriving) Read(p []byte) (int, error) {
	if err := a.conn.SetReadDeadline(time.Now().Add(putIdle)); err != nil {
		return 0, err
	}

	n, err := a.ReadCloser.Read(p)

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
