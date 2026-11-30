package files

import (
	"context"
	"errors"
	"io/fs"
	"os"
	"path"
	"path/filepath"
	"slices"
	"strings"
	"syscall"
)

const (
	WalkLimit = 50_000
	walkPage  = 500
	readAhead = 32
)

type ScanRequest struct {
	Root      string
	Directory string
	Include   bool
	Prefix    string
}

type entry struct {
	path   string
	kind   string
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

func Scan(ctx context.Context, request ScanRequest, yield func(frame []byte) bool) {
	ctx, cancel := context.WithCancel(ctx)
	defer cancel()
	w := &walker{root: request.Root, include: request.Include}
	start := trimSlashes(request.Directory)
	var layers []layer
	if !request.Include {
		files, err := os.OpenRoot(request.Root)
		if err != nil {
			yield(finished(deniedError(err)))
			return
		}
		defer func() { _ = files.Close() }()
		w.files = files
		layers = layersAbove(files, start)
	}
	queue := []*folder{newFolder(start, layers)}
	started, head, count := 0, 0, 0
	denied := false
	page := make([]entry, 0, walkPage)

	flush := func() bool {
		ok := yield(entriesFrame(page, request.Prefix))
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
			if e.kind == "directory" {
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
	yield(finished(denied))
}

func finished(denied bool) []byte {
	if denied {
		return []byte(`{"kind":"incomplete","reason":"permission"}`)
	}
	return []byte(`{"kind":"complete"}`)
}

func newFolder(path string, layers []layer) *folder {
	return &folder{path: path, layers: layers, done: make(chan struct{})}
}

type walker struct {
	root    string
	include bool
	files   *os.Root
}

func (w *walker) read(ctx context.Context, f *folder) {
	defer close(f.done)
	if ctx.Err() != nil {
		return
	}
	dir, err := os.Open(filepath.Join(w.root, f.path))
	if err != nil {
		f.denied = deniedError(err)
		return
	}
	listed, err := dir.ReadDir(-1)
	_ = dir.Close()
	if err != nil {
		f.denied = deniedError(err)
		return
	}
	type named struct {
		name string
		kind string
	}
	names := make([]named, 0, len(listed))
	ignoreFiles := false
	for _, d := range listed {
		ignoreFiles = ignoreFiles || d.Name() == ".gitignore" || d.Name() == ".git"
		name := decodeUTF8(d.Name())
		var kind string
		switch t := d.Type(); {
		case t&fs.ModeSymlink != 0:
			kind = "symlink"
		case t.IsDir():
			kind = "directory"
		case t.IsRegular():
			kind = "file"
		default:
			continue
		}
		if name == ".git" {
			continue
		}
		names = append(names, named{name, kind})
	}
	slices.SortFunc(names, func(a, b named) int {
		switch {
		case lessUTF16(a.name, b.name):
			return -1
		case lessUTF16(b.name, a.name):
			return 1
		}
		return 0
	})
	layers := f.layers
	if !w.include && ignoreFiles {
		layers = withIgnoreFiles(w.files, layers, f.path)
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
			ignored, below = judge(layers, p, n.kind == "directory")
			if ignored {
				continue
			}
		}
		if n.kind == "directory" {
			entries = append(entries, entry{path: p, kind: n.kind, layers: below})
			continue
		}
		info, err := os.Lstat(filepath.Join(w.root, p))
		if err != nil {
			continue
		}
		entries = append(entries, entry{path: p, kind: n.kind, size: info.Size()})
	}
	f.entries = entries
}

func deniedError(err error) bool {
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
		out = appendString(out, p)
		out = append(out, `,"kind":"`...)
		out = append(out, e.kind...)
		out = append(out, `","size":`...)
		if e.kind == "directory" {
			out = append(out, "null"...)
		} else {
			out = appendInt(out, e.size)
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
