package files

import (
	"context"
	"errors"
	"io/fs"
	"os"
	"path"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"syscall"
)

const (
	WalkLimit = 50_000
	walkPage  = 500
	readAhead = 32
)

type entryKind string

const (
	kindFile      entryKind = "file"
	kindDirectory entryKind = "directory"
	kindSymlink   entryKind = "symlink"
)

type ScanRequest struct {
	Root      string
	Directory string
	Include   bool
	Prefix    string
}

type entry struct {
	path   string
	kind   entryKind
	size   int64
	layers []layer
}

type folder struct {
	path    string
	layers  []layer
	done    chan struct{}
	entries []entry
	denied  bool
}

func Scan(ctx context.Context, req ScanRequest, yield func(frame []byte) bool) {
	ctx, cancel := context.WithCancel(ctx)
	defer cancel()

	w := &walker{rootDir: req.Root, include: req.Include}
	start := trimSlashes(req.Directory)

	var layers []layer

	if !req.Include {
		rootFS, err := os.OpenRoot(req.Root)
		if err != nil {
			yield(finishFrame(isDenied(err)))

			return
		}
		defer func() { _ = rootFS.Close() }()

		w.rootFS = rootFS
		layers = layersAbove(rootFS, start)
	}

	queue := []*folder{newFolder(start, layers)}
	started, head, count := 0, 0, 0
	denied := false
	page := make([]entry, 0, walkPage)

	flush := func() bool {
		ok := yield(entriesFrame(page, req.Prefix))
		page = page[:0]

		return ok
	}

	for head < len(queue) {
		for started < len(queue) && started-head < readAhead {
			go w.read(ctx, queue[started])
			started++
		}

		current := queue[head]
		queue[head] = nil
		head++

		select {
		case <-current.done:
		case <-ctx.Done():
			return
		}

		denied = denied || current.denied

		for _, e := range current.entries {
			page = append(page, e)
			count++

			if e.kind == kindDirectory {
				queue = append(queue, newFolder(e.path, e.layers))
			}

			if count >= WalkLimit {
				if flush() {
					yield([]byte(`{"kind":"incomplete","reason":"limit"}`))
				}

				return
			}

			if len(page) >= walkPage && !flush() {
				return
			}
		}
	}

	if len(page) > 0 && !flush() {
		return
	}

	yield(finishFrame(denied))
}

func finishFrame(denied bool) []byte {
	if denied {
		return []byte(`{"kind":"incomplete","reason":"permission"}`)
	}

	return []byte(`{"kind":"complete"}`)
}

func newFolder(dir string, layers []layer) *folder {
	return &folder{path: dir, layers: layers, done: make(chan struct{})}
}

type walker struct {
	rootDir string
	include bool
	rootFS  *os.Root
}

func (w *walker) read(ctx context.Context, f *folder) {
	defer close(f.done)

	if ctx.Err() != nil {
		return
	}

	dir, err := os.Open(filepath.Join(w.rootDir, f.path))
	if err != nil {
		f.denied = isDenied(err)

		return
	}

	listed, err := dir.ReadDir(-1)
	_ = dir.Close()
	if err != nil {
		f.denied = isDenied(err)

		return
	}

	type named struct {
		name string
		kind entryKind
	}

	names := make([]named, 0, len(listed))
	ignoreFiles := false

	for _, d := range listed {
		ignoreFiles = ignoreFiles || d.Name() == ".gitignore" || d.Name() == ".git"
		name := decodeUTF8(d.Name())

		var kind entryKind

		switch t := d.Type(); {
		case t&fs.ModeSymlink != 0:
			kind = kindSymlink
		case t.IsDir():
			kind = kindDirectory
		case t.IsRegular():
			kind = kindFile
		default:
			continue
		}

		if name == ".git" {
			continue
		}

		names = append(names, named{name: name, kind: kind})
	}

	slices.SortFunc(names, func(a, b named) int {
		return compareUTF16(a.name, b.name)
	})

	layers := f.layers
	if !w.include && ignoreFiles {
		layers = withIgnoreFiles(w.rootFS, layers, f.path)
	}

	entries := make([]entry, 0, len(names))

	for _, n := range names {
		if ctx.Err() != nil {
			return
		}

		p := n.name
		if f.path != "" {
			p = f.path + "/" + n.name
		}

		var below []layer

		if !w.include {
			var ignored bool
			ignored, below = judge(layers, p, n.kind == kindDirectory)
			if ignored {
				continue
			}
		}

		if n.kind == kindDirectory {
			entries = append(entries, entry{path: p, kind: n.kind, layers: below})

			continue
		}

		info, err := os.Lstat(filepath.Join(w.rootDir, p))
		if err != nil {
			continue
		}

		entries = append(entries, entry{path: p, kind: n.kind, size: info.Size()})
	}

	f.entries = entries
}

func isDenied(err error) bool {
	return errors.Is(err, syscall.EACCES) || errors.Is(err, syscall.EPERM)
}

func entriesFrame(page []entry, prefix string) []byte {
	out := make([]byte, 0, 32+len(page)*72)
	out = append(out, `{"kind":"entries","entries":[`...)

	for i, e := range page {
		if i > 0 {
			out = append(out, ',')
		}

		p := e.path
		if prefix != "" {
			p = path.Join(prefix, p)
		}

		out = append(out, `{"path":`...)
		out = appendJSONString(out, p)
		out = append(out, `,"kind":"`...)
		out = append(out, e.kind...)
		out = append(out, `","size":`...)

		if e.kind == kindDirectory {
			out = append(out, "null"...)
		} else {
			out = strconv.AppendInt(out, e.size, 10)
		}

		out = append(out, `,"version":null}`...)
	}

	return append(out, "]}"...)
}

func trimSlashes(p string) string {
	p = strings.ReplaceAll(p, `\`, "/")
	lead := 0

	if strings.HasPrefix(p, "./") {
		lead = 1
	}

	if lead < len(p) && p[lead] == '/' {
		for lead < len(p) && p[lead] == '/' {
			lead++
		}

		p = p[lead:]
	}

	p = strings.TrimRight(p, "/")
	if p == "." {
		return ""
	}

	return p
}
