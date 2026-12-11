package workspace

import (
	"context"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"github.com/interfaces-lab/nyte/server/workspace/internal/fsevents"
)

func benchListing(n int) *listing {
	files := make([]string, 0, n+n/50)
	for d := range n / 50 {
		dir := fmt.Sprintf("src/pkg%03d/", d)
		files = append(files, dir)
		for f := range 50 {
			files = append(files, fmt.Sprintf("%sfile%02d.go", dir, f))
		}
	}
	slices.Sort(files)
	ignored := []string{".next/", "build/", "coverage/", "dist/", "node_modules/", "vendor/"}
	return &listing{files: files, ignored: ignored}
}

func BenchmarkTreeChangedEvent(b *testing.B) {
	root := "/workspace/project"
	base := benchListing(10_000)

	mixed := make([]fsevents.Event, 0, 64)
	ignoredOnly := make([]fsevents.Event, 0, 64)
	for i := range 32 {
		ev := fsevents.Event{Path: fmt.Sprintf("%s/node_modules/scope/pkg%02d/lib/index.js", root, i)}
		mixed = append(mixed, ev)
		ignoredOnly = append(ignoredOnly, ev)
	}
	for i := range 16 {
		ev := fsevents.Event{Path: fmt.Sprintf("%s/.git/objects/%02x/abcdef0123456789", root, i)}
		mixed = append(mixed, ev)
		ignoredOnly = append(ignoredOnly, ev)
	}
	for i := range 16 {
		mixed = append(mixed, fsevents.Event{Path: fmt.Sprintf("%s/src/pkg%03d/file00.go", root, i)})
		ignoredOnly = append(ignoredOnly, fsevents.Event{Path: fmt.Sprintf("%s/dist/assets/chunk-%02d.js", root, i)})
	}

	b.Run("Mixed", func(b *testing.B) {
		t := &tree{root: root, listing: base, woken: make(chan struct{}), pending: map[string]struct{}{}}
		b.ReportAllocs()
		b.ResetTimer()
		for b.Loop() {
			clear(t.pending)
			t.full = false
			t.changed(mixed)
		}
	})

	b.Run("IgnoredOnly", func(b *testing.B) {
		t := &tree{root: root, listing: base, woken: make(chan struct{}), pending: map[string]struct{}{}}
		b.ReportAllocs()
		b.ResetTimer()
		for b.Loop() {
			clear(t.pending)
			t.full = false
			t.changed(ignoredOnly)
		}
	})
}

func BenchmarkTreeIncrementalUpdate(b *testing.B) {
	dir := b.TempDir()
	base := benchListing(10_000)

	existingRel := "src/pkg050/file25.go"
	existingAbs := filepath.Join(dir, existingRel)
	if err := os.MkdirAll(filepath.Dir(existingAbs), 0o755); err != nil {
		b.Fatal(err)
	}
	if err := os.WriteFile(existingAbs, []byte("package pkg050\n"), 0o644); err != nil {
		b.Fatal(err)
	}
	removedRel := "src/pkg050/file26.go"

	b.Run("RemoveOne", func(b *testing.B) {
		ctx := context.Background()
		t := &tree{root: dir, listing: base, cursor: 1, woken: make(chan struct{}), pending: map[string]struct{}{}}
		b.ReportAllocs()
		b.ResetTimer()
		for b.Loop() {
			t.listing = base
			t.full = false
			t.pending[removedRel] = struct{}{}
			now, _, err := t.current(ctx)
			if err != nil {
				b.Fatal(err)
			}
			if len(now.files) != len(base.files)-1 || hasSorted(now.files, removedRel) {
				b.Fatal("the listing did not lose just the removed file")
			}
		}
	})

	b.Run("WriteExisting", func(b *testing.B) {
		ctx := context.Background()
		t := &tree{root: dir, listing: base, cursor: 1, woken: make(chan struct{}), pending: map[string]struct{}{}}
		b.ReportAllocs()
		b.ResetTimer()
		for b.Loop() {
			t.listing = base
			t.full = false
			t.pending[existingRel] = struct{}{}
			if _, _, err := t.current(ctx); err != nil {
				b.Fatal(err)
			}
		}
	})
}

func benchPorcelainStatus(b *testing.B, dir string) string {
	b.Helper()
	var sb strings.Builder
	sb.WriteString("# branch.oid 0123456789abcdef0123456789abcdef01234567\x00")
	sb.WriteString("# branch.head main\x00")
	sb.WriteString("# branch.upstream origin/main\x00")
	sb.WriteString("# branch.ab +3 -1\x00")

	mkfile := func(rel string) {
		full := filepath.Join(dir, rel)
		if err := os.MkdirAll(filepath.Dir(full), 0o755); err != nil {
			b.Fatal(err)
		}
		if err := os.WriteFile(full, []byte("content\n"), 0o644); err != nil {
			b.Fatal(err)
		}
	}

	hashA := "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
	hashB := "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"
	for i := range 60 {
		rel := fmt.Sprintf("pkg/mod%02d/staged_%03d.go", i%10, i)
		fmt.Fprintf(&sb, "1 M. N... 100644 100644 100644 %s %s %s\x00", hashA, hashB, rel)
	}
	for i := range 50 {
		rel := fmt.Sprintf("pkg/mod%02d/modified_%03d.go", i%10, i)
		mkfile(rel)
		fmt.Fprintf(&sb, "1 .M N... 100644 100644 100644 %s %s %s\x00", hashA, hashA, rel)
	}
	for i := range 20 {
		rel := fmt.Sprintf("pkg/mod%02d/renamed_%03d.go", i%10, i)
		orig := fmt.Sprintf("pkg/mod%02d/old_%03d.go", i%10, i)
		fmt.Fprintf(&sb, "2 R. N... 100644 100644 100644 %s %s R100 %s\x00%s\x00", hashA, hashB, rel, orig)
	}
	for i := range 10 {
		rel := fmt.Sprintf("pkg/conflict_%02d.go", i)
		mkfile(rel)
		fmt.Fprintf(&sb, "u UU N... 100644 100644 100644 100644 %s %s %s %s\x00", hashA, hashB, hashA, rel)
	}
	for i := range 60 {
		rel := fmt.Sprintf("pkg/untracked/file_%03d.go", i)
		mkfile(rel)
		fmt.Fprintf(&sb, "? %s\x00", rel)
	}
	return sb.String()
}

func BenchmarkRepoChangedAndParseStatus(b *testing.B) {
	dir := b.TempDir()
	gitDir := filepath.Join(dir, ".git")
	r := &repository{
		root:      dir,
		gitDir:    gitDir,
		commonDir: gitDir,
		inside:    []string{gitDir},
		woken:     make(chan struct{}),
		pending:   map[string]struct{}{},
		touched:   map[string]struct{}{},
		compared:  map[comparison][]Changed{},
	}

	events := make([]fsevents.Event, 0, 64)
	for i := range 16 {
		events = append(events, fsevents.Event{Path: filepath.Join(gitDir, fmt.Sprintf("index.%d.lock", i))})
	}
	for _, name := range []string{"ORIG_HEAD", "FETCH_HEAD", "COMMIT_EDITMSG", "gc.pid", "fsmonitor--daemon", "hooks/pre-commit", "lfs/tmp", "refs/prefetch/remotes/origin/main"} {
		events = append(events, fsevents.Event{Path: filepath.Join(gitDir, name)})
	}
	for i := range 8 {
		events = append(events, fsevents.Event{Path: filepath.Join(gitDir, fmt.Sprintf("refs/heads/feat-%d", i))})
	}
	for i := range 32 {
		events = append(events, fsevents.Event{Path: filepath.Join(dir, fmt.Sprintf("pkg/mod%02d/file_%02d.go", i%4, i))})
	}

	b.Run("Changed", func(b *testing.B) {
		b.ReportAllocs()
		b.ResetTimer()
		for b.Loop() {
			clear(r.pending)
			clear(r.touched)
			r.full, r.touchedAll = false, false
			r.changed(events)
		}
	})

	porcelain := benchPorcelainStatus(b, dir)
	b.Run("ParseStatus", func(b *testing.B) {
		b.ReportAllocs()
		b.ResetTimer()
		for b.Loop() {
			var desc Repository
			files := r.parseStatus(porcelain, &desc)
			if len(files) != 200 {
				b.Fatalf("got %d files, want 200", len(files))
			}
		}
	})

	var desc Repository
	baseFiles := r.parseStatus(porcelain, &desc)
	nextFiles := slices.Clone(baseFiles)
	nextFiles[100].stamp.modified++

	prevStatus := &status{repository: desc, files: baseFiles}
	nextStatus := &status{repository: desc, files: nextFiles}

	b.Run("WatchSnapshot", func(b *testing.B) {
		w := New(Options{Dir: b.TempDir()})
		repo := &repository{
			root:      dir,
			gitDir:    gitDir,
			commonDir: gitDir,
			inside:    []string{gitDir},
			status:    nextStatus,
			cursor:    2,
			woken:     make(chan struct{}),
			pending:   map[string]struct{}{},
			touched:   map[string]struct{}{},
			compared:  map[comparison][]Changed{},
		}
		repo.users = 1
		w.repos[dir] = repo
		w.folders[dir] = repo

		ctx := context.Background()
		b.ReportAllocs()
		b.ResetTimer()
		for b.Loop() {
			f := &follower{folder: dir, limit: 500, sent: prevStatus}
			change, moved, _, err := w.next(ctx, f)
			f.hold(nil)
			if err != nil || !moved || len(change.Files) != len(nextFiles) {
				b.Fatalf("unexpected snapshot: moved=%v files=%d err=%v", moved, len(change.Files), err)
			}
		}
	})
}
