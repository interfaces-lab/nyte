package workspace

import (
	"bytes"
	"cmp"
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
	"maps"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strings"
	"syscall"
	"time"
	"unicode/utf8"

	"golang.org/x/sys/unix"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/internal/abs"
	"github.com/interfaces-lab/nyte/server/internal/programs"
)

const (
	contentLimit = snapshotFileLimit
	putLimit     = 100 << 20
	putIdle      = 30 * time.Second
	absent       = "absent"
)

type readParams struct {
	api.Object
	Folder abs.Path `json:"folder"`
	Path   string   `json:"path"`
	Base64 bool     `json:"base64,omitzero"`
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
	encoded bool
}

type followParams struct {
	api.Object
	Folder  abs.Path `json:"folder"`
	Path    string   `json:"path"`
	Base64  bool     `json:"base64,omitzero"`
	Version string   `json:"version,omitzero"`
}

type writeParams struct {
	api.Object
	Folder abs.Path `json:"folder"`
	Path   string   `json:"path"`
	Text   string   `json:"text,omitzero"`
	Base64 string   `json:"base64,omitzero"`
	Expect string   `json:"expect,omitzero"`
}

type wrote struct {
	api.Object
	Cursor  Cursor `json:"cursor"`
	Version string `json:"version"`
}

type moveParams struct {
	api.Object
	Folder abs.Path `json:"folder"`
	From   string   `json:"from"`
	To     string   `json:"to"`
}

var httpStatuses = map[api.Code]int{api.CodeBadRequest: http.StatusBadRequest, api.CodeNotFound: http.StatusNotFound, api.CodeConflict: http.StatusConflict}

func (w *Workspace) read(_ context.Context, _ api.Owner, p readParams) (Content, error) {
	root, err := rooted(string(p.Folder))
	if err != nil {
		return Content{}, err
	}
	defer root.Close()
	read, _, err := p.read(root)
	return read, err
}

func (w *Workspace) follow(ctx context.Context, _ api.Owner, p followParams, emit func(Content) error) (api.None, error) {
	t, root, done, err := w.opened(string(p.Folder))
	if err != nil {
		return api.None{}, err
	}
	defer done()
	reading := readParams{Folder: p.Folder, Path: p.Path, Base64: p.Base64}
	ver, size := p.Version, int64(-1)
	var last fs.FileInfo
	for {
		wake := t.wait()
		info, statErr := root.Stat(p.Path)
		now := Content{Absent: true, Version: absent}
		switch {
		case errors.Is(statErr, fs.ErrNotExist):
		case statErr != nil:
			return api.None{}, refusal(statErr, p.Path)
		case sameStat(info, last):
			now.Version, now.Size = ver, size
		default:
			if now, _, err = reading.read(root); err != nil {
				return api.None{}, err
			}
		}
		if now.Version != ver || now.Version == "" && now.Size != size {
			if err := emit(now); err != nil {
				return api.None{}, err
			}
		}
		ver, size, last = now.Version, now.Size, info
		if err := waitSettled(ctx, wake); err != nil {
			return api.None{}, err
		}
	}
}

func sameStat(a, b fs.FileInfo) bool {
	return a != nil && b != nil && a.Size() == b.Size() && a.ModTime().Equal(b.ModTime())
}

func rooted(folder string) (*os.Root, error) {
	folder, err := absFolder(folder)
	if err != nil {
		return nil, err
	}
	root, err := os.OpenRoot(folder)
	if err != nil {
		return nil, refusal(err, folder)
	}
	return root, nil
}

func (p readParams) read(root *os.Root) (Content, fs.FileInfo, error) {
	info, err := root.Stat(p.Path)
	if err != nil {
		return Content{}, nil, refusal(err, p.Path)
	}
	if !info.Mode().IsRegular() && !info.IsDir() {
		return Content{}, nil, &api.Error{Code: api.CodeBadRequest, Message: p.Path + " is not a file"}
	}
	if info.Size() > contentLimit {
		return Content{Size: info.Size(), Limit: contentLimit}, info, nil
	}
	data, err := root.ReadFile(p.Path)
	if err != nil {
		return Content{}, nil, refusal(err, p.Path)
	}
	sum := sha256.Sum256(data)
	read := Content{Size: int64(len(data)), Version: version(sum[:])}
	switch {
	case p.Base64:
		read.Base64 = base64.StdEncoding.EncodeToString(data)
	case binary(data):
		read.Binary = true
	case !utf8.Valid(data):
		read.Binary, read.encoded = true, true
	default:
		read.Text = string(data)
	}
	return read, info, nil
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
	return w.put(ctx, string(p.Folder), p.Path, p.Expect, bytes.NewReader(data))
}

func (w *Workspace) put(ctx context.Context, folder, path, expect string, body io.Reader) (wrote, error) {
	t, root, done, err := w.opened(folder)
	if err != nil {
		return wrote{}, err
	}
	defer done()
	return w.store(ctx, t, root, path, expect, body)
}

func (w *Workspace) store(ctx context.Context, t *tree, root *os.Root, path, expect string, body io.Reader) (wrote, error) {
	spool, sum, err := spooled(root, path, body)
	if err != nil {
		return wrote{}, err
	}
	defer func() { _ = root.Remove(spool) }()
	w.writing.Lock()
	defer w.writing.Unlock()
	return w.replace(ctx, t, root, path, expect, spool, sum)
}

// spooled writes body beside path, for replace to put in its place, and
// makes the folders on the way to path.
func spooled(root *os.Root, path string, body io.Reader) (string, string, error) {
	if strings.HasSuffix(path, "/") {
		return "", "", &api.Error{Code: api.CodeBadRequest, Message: path + " names a folder, and a file was to be written"}
	}
	if err := root.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		return "", "", refusal(err, path)
	}
	return writeBeside(root, path, body)
}

// writeBeside writes body to a new file beside path, in the folder path is in.
func writeBeside(root *os.Root, path string, body io.Reader) (spool, sum string, err error) {
	spool = filepath.Join(filepath.Dir(path), "."+filepath.Base(path)+"."+rand.Text()+".nyte")
	file, err := root.OpenFile(spool, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0o644)
	if err != nil {
		return "", "", refusal(err, path)
	}
	written := sha256.New()
	_, copyErr := io.Copy(io.MultiWriter(file, written), body)
	if err := errors.Join(copyErr, file.Close()); err != nil {
		_ = root.Remove(spool)
		return "", "", err
	}
	return spool, version(written.Sum(nil)), nil
}

// replace puts a spooled file, whose version is sum, where path is. The
// caller holds w.writing.
func (w *Workspace) replace(ctx context.Context, t *tree, root *os.Root, path, expect, spool, sum string) (wrote, error) {
	info, err := root.Stat(path)
	if err == nil {
		err = root.Chmod(spool, info.Mode().Perm())
	} else if errors.Is(err, fs.ErrNotExist) {
		err = nil
	}
	if err != nil {
		return wrote{}, refusal(err, path)
	}
	switch {
	case expect == absent:
		if info != nil {
			return wrote{}, &api.Error{Code: api.CodeConflict, Message: path + " is already there"}
		}
	case info != nil && !info.Mode().IsRegular():
		return wrote{}, &api.Error{Code: api.CodeBadRequest, Message: path + " is not a file"}
	case expect != "":
		f, err := root.Open(path)
		if err != nil {
			if errors.Is(err, fs.ErrNotExist) {
				return wrote{}, &api.Error{Code: api.CodeConflict, Message: path + " is gone since it was read"}
			}
			return wrote{}, refusal(err, path)
		}
		had := sha256.New()
		_, readErr := io.Copy(had, f)
		if err := errors.Join(readErr, f.Close()); err != nil {
			return wrote{}, err
		}
		if version(had.Sum(nil)) != expect {
			return wrote{}, &api.Error{Code: api.CodeConflict, Message: path + " changed since it was read"}
		}
	}
	reviewed := filepath.Join(t.root, path)
	var prev []byte
	folding := false
	if w.review.Reviewing(reviewed) {
		prev, folding = readWithin(root, path)
	}
	linfo, lerr := root.Lstat(path)
	stat, ok := (*syscall.Stat_t)(nil), false
	if lerr == nil {
		stat, ok = linfo.Sys().(*syscall.Stat_t)
	}
	if lerr == nil && (linfo.Mode()&fs.ModeSymlink != 0 || ok && stat.Nlink > 1) {
		var src, dst *os.File
		if src, err = root.Open(spool); err == nil {
			defer src.Close()
			if dst, err = root.OpenFile(path, os.O_WRONLY|os.O_TRUNC, 0); err == nil {
				_, err = io.Copy(dst, src)
				err = errors.Join(err, dst.Close())
			}
		}
	} else {
		err = root.Rename(spool, path)
	}
	if err != nil {
		return wrote{}, refusal(err, path)
	}
	if folding {
		if next, read := readWithin(root, path); read {
			w.review.Saved(ctx, reviewed, prev, next)
		}
	}
	if ctx.Value(unsettled{}) != nil {
		t.unsettled.Store(true)
		return wrote{Version: sum}, nil
	}
	cursor, err := t.settle(ctx)
	return wrote{Cursor: cursor, Version: sum}, err
}

type unsettled struct{}

// Unsettled is a context whose writes of files answer before the folder's
// watch has seen them. A write otherwise waits for that, so that what
// follows the folder has the write when the call answers, which takes
// longer than the write. A caller with many writes makes them so and then
// calls Settle, which waits once for them all.
func Unsettled(ctx context.Context) context.Context {
	return context.WithValue(ctx, unsettled{}, true)
}

// Settle waits for the folder's watch to have seen the writes made in it
// with Unsettled, when there are any.
func (w *Workspace) Settle(ctx context.Context, folder string) error {
	t, _, done, err := w.opened(folder)
	if err != nil {
		return err
	}
	defer done()
	if !t.unsettled.Swap(false) {
		return nil
	}
	_, err = t.settle(ctx)
	return err
}

func (w *Workspace) mutate(ctx context.Context, folder string, fn func(root *os.Root, dir string) error) (written, error) {
	t, root, done, err := w.opened(folder)
	if err != nil {
		return written{}, err
	}
	defer done()
	if err := fn(root, t.root); err != nil {
		return written{}, err
	}
	if ctx.Value(unsettled{}) != nil {
		t.unsettled.Store(true)
		return written{}, nil
	}
	cursor, err := t.settle(ctx)
	return written{Cursor: cursor}, err
}

func (w *Workspace) mkdir(ctx context.Context, _ api.Owner, p pathParams) (written, error) {
	return w.mutate(ctx, string(p.Folder), func(root *os.Root, _ string) error {
		return refusal(root.MkdirAll(p.Path, 0o755), p.Path)
	})
}

func (w *Workspace) move(ctx context.Context, _ api.Owner, p moveParams) (written, error) {
	changed, err := w.startChange()
	if err != nil {
		return written{}, err
	}
	defer changed()
	return w.mutate(ctx, string(p.Folder), func(root *os.Root, dir string) error {
		w.writing.Lock()
		defer w.writing.Unlock()
		if _, err := movable(root, p.From, p.To); err != nil || filepath.Join(dir, p.From) == filepath.Join(dir, p.To) {
			return err
		}
		if err := root.MkdirAll(filepath.Dir(p.To), 0o755); err != nil {
			return refusal(err, p.To)
		}
		if err := root.Rename(p.From, p.To); err != nil {
			return refusal(err, p.To)
		}
		w.moved(filepath.Join(dir, p.From), filepath.Join(dir, p.To))
		w.keptMoved(filepath.Join(dir, p.To))
		w.review.Moved(ctx, filepath.Join(dir, p.From), filepath.Join(dir, p.To))
		return nil
	})
}

// Movable says why files.move would refuse to move what is at from in folder
// to to, and answers with what is at from when it would not.
func (w *Workspace) Movable(folder, from, to string) (fs.FileInfo, error) {
	root, err := rooted(folder)
	if err != nil {
		return nil, err
	}
	defer root.Close()
	return movable(root, from, to)
}

func movable(root *os.Root, from, to string) (fs.FileInfo, error) {
	info, err := root.Lstat(from)
	if err != nil {
		return nil, refusal(err, from)
	}
	if !filepath.IsLocal(to) {
		return nil, &api.Error{Code: api.CodeBadRequest, Message: to + " is outside the folder"}
	}
	if there, err := root.Lstat(to); err == nil && (!os.SameFile(info, there) || hardLinks(info, from, to)) {
		return nil, &api.Error{Code: api.CodeConflict, Message: to + " is already there"}
	}
	return info, nil
}

// hardLinks says whether two names of one file are links to it, which a
// rename would leave both of. Names that differ by case alone can be one name.
func hardLinks(file fs.FileInfo, from, to string) bool {
	stat, ok := file.Sys().(*syscall.Stat_t)
	return ok && !file.IsDir() && stat.Nlink > 1 && !strings.EqualFold(filepath.Clean(from), filepath.Clean(to))
}

func (w *Workspace) copy(ctx context.Context, _ api.Owner, p moveParams) (written, error) {
	return w.mutate(ctx, string(p.Folder), func(root *os.Root, _ string) error {
		w.writing.Lock()
		defer w.writing.Unlock()
		if from, err := root.Lstat(p.From); err != nil {
			return refusal(err, p.From)
		} else if !ordinary(from.Mode()) {
			return &api.Error{Code: api.CodeBadRequest, Message: p.From + " is not a file or a folder"}
		}
		if _, err := root.Lstat(p.To); err == nil {
			return &api.Error{Code: api.CodeConflict, Message: p.To + " is already there"}
		}
		if rel, err := filepath.Rel(filepath.Clean(p.From), filepath.Clean(p.To)); err == nil && filepath.IsLocal(rel) {
			return &api.Error{Code: api.CodeConflict, Message: p.To + " is inside " + p.From + ", which can't be copied into itself"}
		}
		if err := root.MkdirAll(filepath.Dir(p.To), 0o755); err != nil {
			return refusal(err, p.To)
		}
		locked := map[string]fs.FileMode{}
		if err := copyEntry(root, p.From, p.To, locked); err != nil {
			_ = root.RemoveAll(p.To)
			return refusal(err, p.To)
		}
		for _, folder := range slices.Backward(slices.Sorted(maps.Keys(locked))) {
			if err := root.Chmod(folder, locked[folder]); err != nil {
				return refusal(err, folder)
			}
		}
		return nil
	})
}

// ordinary says whether a file of this mode is a file, a folder or a link. A
// named pipe, a socket or a device is not listed and has nothing to copy, and
// opening a pipe waits for a writer.
func ordinary(mode fs.FileMode) bool {
	return mode.IsRegular() || mode.IsDir() || mode&fs.ModeSymlink != 0
}

// copyEntry copies what is at from, and leaves out what is not ordinary. It
// notes in locked the folders whose owner may not write in them: they are made
// writable, to be given their mode once all is copied.
func copyEntry(root *os.Root, from, to string, locked map[string]fs.FileMode) error {
	info, err := root.Lstat(from)
	if err != nil {
		return err
	}
	switch {
	case info.Mode()&fs.ModeSymlink != 0:
		target, err := root.Readlink(from)
		if err != nil {
			return err
		}
		return root.Symlink(target, to)
	case info.IsDir():
		mode := info.Mode().Perm()
		if err := root.Mkdir(to, mode|0o700); err != nil {
			return err
		}
		if mode&0o700 != 0o700 {
			locked[to] = mode
		}
		dir, err := root.Open(from)
		if err != nil {
			return err
		}
		entries, readErr := dir.ReadDir(-1)
		if closed := errors.Join(readErr, dir.Close()); closed != nil {
			return closed
		}
		for _, entry := range entries {
			if !ordinary(entry.Type()) {
				continue
			}
			if err := copyEntry(root, filepath.Join(from, entry.Name()), filepath.Join(to, entry.Name()), locked); err != nil {
				return err
			}
		}
		return nil
	}
	src, err := root.Open(from)
	if err != nil {
		return err
	}
	defer src.Close()
	dst, err := root.OpenFile(to, os.O_WRONLY|os.O_CREATE|os.O_EXCL, info.Mode().Perm())
	if err != nil {
		return err
	}
	_, err = io.Copy(dst, src)
	return errors.Join(err, dst.Close())
}

func (w *Workspace) remove(ctx context.Context, _ api.Owner, p pathsParams) (written, error) {
	return w.mutate(ctx, string(p.Folder), func(root *os.Root, dir string) error {
		gone := make([]string, 0, len(p.Paths))
		for _, path := range p.Paths {
			if _, err := root.Lstat(path); err != nil {
				return refusal(err, path)
			}
			gone = append(gone, filepath.Join(dir, path))
		}
		trashed := moveToTrash(ctx, gone)
		for _, path := range gone {
			if _, err := os.Lstat(path); errors.Is(err, fs.ErrNotExist) {
				w.review.Removed(ctx, path)
			}
		}
		return trashed
	})
}

// trashScript moves files to the Trash through the system's own call, for a
// macOS before 15, which has no trash command.
const trashScript = `ObjC.import("Foundation");
function run(paths) {
  const files = $.NSFileManager.defaultManager;
  const kept = paths.filter((path) => !files.trashItemAtURLResultingItemURLError($.NSURL.fileURLWithPath(path), null, null));
  if (kept.length > 0) throw new Error("not moved: " + kept.join(", "));
}`

func trashTool() ([]string, error) {
	ctx := context.Background()
	if tool, err := programs.Find(ctx, "trash"); err == nil {
		return []string{tool}, nil
	}
	if tool, err := programs.Find(ctx, "osascript"); err == nil {
		return []string{tool, "-l", "JavaScript", "-e", trashScript}, nil
	}
	return nil, &api.Error{Code: api.CodeConflict, Message: "this system has no Trash that Nyte can move files to"}
}

func moveToTrash(ctx context.Context, paths []string) error {
	tool, err := trashTool()
	if err != nil {
		return err
	}
	move := exec.CommandContext(ctx, tool[0], append(tool[1:], paths...)...) //nolint:gosec // G204: each path was found inside its folder.
	move.Dir = programs.Neutral
	if err := move.Run(); err == nil {
		return nil
	}
	var kept []string
	for _, path := range paths {
		if _, err := os.Lstat(path); err != nil {
			continue
		}
		if dir := filepath.Dir(path); unix.Access(dir, unix.W_OK) != nil {
			return &api.Error{Code: api.CodeConflict, Message: fmt.Sprintf("you don't have permission to change the folder %s, which holds %s", filepath.Base(dir), filepath.Base(path))}
		}
		kept = append(kept, filepath.Base(path))
	}
	if len(kept) == 0 {
		return nil
	}
	return &api.Error{Code: api.CodeConflict, Message: "the system didn't move " + strings.Join(kept, ", ") + " to the Trash"}
}

func (w *Workspace) opened(folder string) (*tree, *os.Root, func(), error) {
	t, release, err := w.tree(folder)
	if err != nil {
		return nil, nil, nil, err
	}
	root, err := os.OpenRoot(t.root)
	if err != nil {
		release()
		return nil, nil, nil, refusal(err, folder)
	}
	return t, root, func() { _ = root.Close(); release() }, nil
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
	q := r.URL.Query()
	folder, path := q.Get("folder"), q.Get("path")
	if r.Method == http.MethodPut {
		if r.ContentLength > putLimit {
			refuseHTTP(rw, &http.MaxBytesError{Limit: putLimit})
			return
		}
		body := http.MaxBytesReader(rw, arriving{r.Body, http.NewResponseController(rw)}, putLimit)
		if saved, err := w.put(r.Context(), folder, path, q.Get("expect"), body); err != nil {
			refuseHTTP(rw, err)
		} else {
			_ = json.MarshalWrite(rw, saved)
		}
		return
	}
	root, err := rooted(folder)
	if err != nil {
		refuseHTTP(rw, err)
		return
	}
	defer root.Close()
	info, err := root.Stat(path)
	if err != nil {
		refuseHTTP(rw, refusal(err, path))
		return
	}
	// Opening a named pipe waits for a writer.
	if !info.Mode().IsRegular() {
		refuseHTTP(rw, &api.Error{Code: api.CodeBadRequest, Message: path + " is not a file"})
		return
	}
	file, err := root.Open(path)
	if err != nil {
		refuseHTTP(rw, refusal(err, path))
		return
	}
	defer file.Close()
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
	rw.WriteHeader(cmp.Or(httpStatuses[refused.Code], http.StatusInternalServerError))
	_ = json.MarshalWrite(rw, refused)
}
