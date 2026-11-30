package files

import (
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"io"
	"os"
	"slices"
	"strings"
	"sync"
	"syscall"
)

const chunk = 256 << 10

type Bytes struct {
	mu   sync.Mutex
	file *os.File
	meta []byte
}

func OpenBytes(path string, size int64, mime string) (*Bytes, error) {
	file, err := os.Open(path) //nolint:gosec // The kernel authorised this path for the caller.
	if err != nil {
		return nil, err
	}
	sum, err := hashFile(file, size)
	if err != nil {
		_ = file.Close()
		return nil, err
	}
	if _, err := file.Seek(0, io.SeekStart); err != nil {
		_ = file.Close()
		return nil, err
	}
	meta := make([]byte, 0, 160)
	meta = append(meta, `{"size":`...)
	meta = appendInt(meta, size)
	meta = append(meta, `,"mime":`...)
	meta = appendString(meta, mime)
	meta = append(meta, `,"headers":{"X-Nyte-Version":"`...)
	meta = hex.AppendEncode(meta, sum)
	meta = append(meta, `"}}`...)
	return &Bytes{file: file, meta: meta}, nil
}

func (b *Bytes) Meta() []byte { return b.meta }

func (b *Bytes) Next() ([]byte, error) {
	b.mu.Lock()
	defer b.mu.Unlock()
	if b.file == nil {
		return nil, os.ErrClosed
	}
	buf := make([]byte, chunk)
	n, err := b.file.Read(buf)
	if n > 0 {
		return buf[:n], nil
	}
	if err == nil {
		err = io.EOF
	}
	return nil, err
}

func (b *Bytes) Close() error {
	b.mu.Lock()
	defer b.mu.Unlock()
	if b.file == nil {
		return nil
	}
	err := b.file.Close()
	b.file = nil
	return err
}

func Stat(path string) ([]byte, error) {
	info, err := os.Lstat(path)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) || errors.Is(err, syscall.ENOTDIR) {
			return []byte("null"), nil
		}
		return nil, err
	}
	out := make([]byte, 0, 160)
	if info.Mode()&os.ModeSymlink != 0 {
		raw, readErr := os.Readlink(path)
		if readErr != nil {
			return nil, readErr
		}
		link := decodeUTF8(raw)
		sum := sha256.Sum256([]byte(link))
		out = append(out, `{"kind":"symlink","size":`...)
		out = appendInt(out, info.Size())
		out = append(out, `,"version":"`...)
		out = hex.AppendEncode(out, sum[:])
		out = append(out, `","target":`...)
		out = appendString(out, link)
		return append(out, '}'), nil
	}
	file, err := os.Open(path) //nolint:gosec // The kernel authorised this path for the caller.
	if err != nil {
		return nil, err
	}
	defer func() { _ = file.Close() }()
	if info.IsDir() {
		names, listErr := file.Readdirnames(-1)
		if listErr != nil {
			return nil, listErr
		}
		for i, name := range names {
			names[i] = decodeUTF8(name)
		}
		slices.SortFunc(names, func(a, b string) int {
			switch {
			case lessUTF16(a, b):
				return -1
			case lessUTF16(b, a):
				return 1
			}
			return 0
		})
		sum := sha256.Sum256([]byte(strings.Join(names, "\n")))
		out = append(out, `{"kind":"directory","size":`...)
		out = appendInt(out, info.Size())
		out = append(out, `,"version":"`...)
		out = hex.AppendEncode(out, sum[:])
		return append(out, `"}`...), nil
	}
	sum, err := hashFile(file, info.Size())
	if err != nil {
		return nil, err
	}
	out = append(out, `{"kind":"file","size":`...)
	out = appendInt(out, info.Size())
	out = append(out, `,"version":"`...)
	out = hex.AppendEncode(out, sum)
	return append(out, `"}`...), nil
}

func hashFile(file *os.File, size int64) ([]byte, error) {
	hash := sha256.New()
	buf := make([]byte, min(max(size, 32<<10), chunk))
	for {
		n, err := file.Read(buf)
		hash.Write(buf[:n])
		if errors.Is(err, io.EOF) {
			return hash.Sum(nil), nil
		}
		if err != nil {
			return nil, err
		}
	}
}
