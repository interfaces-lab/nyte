package workspace

import (
	"context"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/interfaces-lab/nyte/server/api"
)

func benchmarkSource(lines int) string {
	var b strings.Builder
	b.Grow(lines * 50)
	for i := range lines {
		fmt.Fprintf(&b, "func line%05d() int { return value + %05d }\n", i, i)
	}
	return b.String()
}

func benchmarkDir(tb testing.TB, name, body string) string {
	tb.Helper()
	dir, err := filepath.EvalSymlinks(tb.TempDir())
	if err != nil {
		tb.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, name), []byte(body), 0o600); err != nil {
		tb.Fatal(err)
	}
	return dir
}

func BenchmarkDocumentEditToBroadcast(b *testing.B) {
	dir := benchmarkDir(b, "app.go", benchmarkSource(4_000))
	w := New(Options{Dir: b.TempDir()})
	defer func() { _ = w.Close() }()

	ctx, cancel := context.WithCancel(b.Context())
	revs := make(chan Revision, 16)
	done := make(chan error, 1)
	go func() {
		_, err := w.openDocument(ctx, api.Owner{}, pathParams{Folder: dir, Path: "app.go"}, func(r Revision) error {
			revs <- r
			return nil
		})
		done <- err
	}()
	defer func() {
		cancel()
		if err := <-done; err != nil && !errors.Is(err, context.Canceled) {
			b.Errorf("openDocument returned %v", err)
		}
	}()

	ver := (<-revs).Version
	edits := [2][]Edit{
		{{Range: &Span{Start: Position{Line: 3000, Character: 5}, End: Position{Line: 3000, Character: 9}}, Text: "lines"}},
		{{Range: &Span{Start: Position{Line: 3000, Character: 5}, End: Position{Line: 3000, Character: 10}}, Text: "line"}},
	}

	b.ReportAllocs()
	for i := 0; b.Loop(); i++ {
		var p changeParams
		p.Folder, p.Path = dir, "app.go"
		p.Version, p.Changes, p.Origin = ver, edits[i&1], "editor"
		res, err := w.changeDocument(ctx, api.Owner{}, p)
		if err != nil {
			b.Fatal(err)
		}
		got := <-revs
		if got.Version != res.Version {
			b.Fatalf("got version %d, want %d", got.Version, res.Version)
		}
		ver = res.Version
	}
}

func BenchmarkDocumentApply(b *testing.B) {
	dir := benchmarkDir(b, "big.go", benchmarkSource(10_000))
	w := New(Options{Dir: b.TempDir()})
	defer func() { _ = w.Close() }()

	doc, _, done, err := w.document(dir, "big.go")
	if err != nil {
		b.Fatal(err)
	}
	defer done()

	ver := doc.version
	edits := [2][]Edit{
		{{Range: &Span{Start: Position{Line: 5000, Character: 5}, End: Position{Line: 5000, Character: 9}}, Text: "lines"}},
		{{Range: &Span{Start: Position{Line: 5000, Character: 5}, End: Position{Line: 5000, Character: 10}}, Text: "line"}},
	}

	b.ReportAllocs()
	for i := 0; b.Loop(); i++ {
		doc.mu.Lock()
		applyErr := doc.apply(edits[i&1], "editor")
		doc.mu.Unlock()
		if applyErr != nil {
			b.Fatal(applyErr)
		}
		latest, _ := doc.snapshot()
		if latest.Version != ver+1 {
			b.Fatalf("after version %d got version %d", ver, latest.Version)
		}
		ver = latest.Version
	}
}

func TestDocumentTextWakesOnOpenEditAndEvict(t *testing.T) {
	t.Parallel()
	dir := benchmarkDir(t, "w.txt", "hello\n")
	w := New(Options{Dir: t.TempDir()})
	defer func() { _ = w.Close() }()

	text, ver, ch, err := w.Text(dir, "w.txt")
	if err != nil || text != "hello\n" || strings.HasPrefix(ver, "document ") {
		t.Fatalf("initial Text = (%q, %q, %v)", text, ver, err)
	}

	doc, _, done, err := w.document(dir, "w.txt")
	if err != nil {
		t.Fatal(err)
	}
	select {
	case <-ch:
	case <-time.After(time.Second):
		t.Fatal("Text wake channel did not fire when document opened")
	}

	text, ver, ch, err = w.Text(dir, "w.txt")
	if err != nil || text != "hello\n" || ver != "document 1" {
		t.Fatalf("open Text = (%q, %q, %v)", text, ver, err)
	}

	doc.mu.Lock()
	if err = doc.apply([]Edit{{Range: &Span{Start: Position{Line: 0, Character: 5}, End: Position{Line: 0, Character: 5}}, Text: "!"}}, "ed"); err != nil {
		doc.mu.Unlock()
		t.Fatal(err)
	}
	doc.mu.Unlock()
	select {
	case <-ch:
	case <-time.After(time.Second):
		t.Fatal("Text wake channel did not fire on document edit")
	}

	doc.mu.Lock()
	if err = doc.apply([]Edit{{Range: &Span{Start: Position{Line: 0, Character: 5}, End: Position{Line: 0, Character: 6}}, Text: ""}}, "ed"); err != nil {
		doc.mu.Unlock()
		t.Fatal(err)
	}
	doc.mu.Unlock()

	text, ver, ch, err = w.Text(dir, "w.txt")
	if err != nil || text != "hello\n" || ver != "document 3" {
		t.Fatalf("reverted Text = (%q, %q, %v)", text, ver, err)
	}
	done()
	select {
	case <-ch:
	case <-time.After(time.Second):
		t.Fatal("Text wake channel did not fire on document eviction")
	}
}

func TestDocumentLifecycleAndLimits(t *testing.T) {
	t.Parallel()
	dir := benchmarkDir(t, "notes.md", "one\ntwo 😀 smile\nthree\n")
	file := filepath.Join(dir, "notes.md")
	w := New(Options{Dir: t.TempDir()})
	defer func() { _ = w.Close() }()

	ctx, cancel := context.WithCancel(t.Context())
	revs := make(chan Revision, 32)
	done := make(chan error, 1)
	go func() {
		_, err := w.openDocument(ctx, api.Owner{}, pathParams{Folder: dir, Path: "notes.md"}, func(r Revision) error {
			revs <- r
			return nil
		})
		done <- err
	}()
	defer func() {
		cancel()
		if err := <-done; err != nil && !errors.Is(err, context.Canceled) {
			t.Errorf("openDocument returned %v", err)
		}
	}()

	waitFor := func(desc string, match func(Revision) bool) Revision {
		t.Helper()
		deadline := time.After(5 * time.Second)
		for {
			select {
			case r := <-revs:
				if match(r) {
					return r
				}
			case <-deadline:
				t.Fatalf("timed out waiting for %s", desc)
			}
		}
	}

	opened := waitFor("initial snapshot", func(r Revision) bool { return r.Version > 0 })
	if opened.Text != "one\ntwo 😀 smile\nthree\n" || opened.Dirty || opened.Conflict {
		t.Fatalf("opened = %+v", opened)
	}

	var cp changeParams
	cp.Folder, cp.Path = dir, "notes.md"
	cp.Version, cp.Origin = opened.Version, "ed1"
	cp.Changes = []Edit{{Range: &Span{Start: Position{Line: 1, Character: 7}, End: Position{Line: 1, Character: 12}}, Text: "grin"}}
	rev, err := w.changeDocument(ctx, api.Owner{}, cp)
	if err != nil {
		t.Fatal(err)
	}
	got := waitFor("edit broadcast", func(r Revision) bool { return r.Version == rev.Version })
	if !got.Dirty || got.Origin != "ed1" || got.Text != "one\ntwo 😀 grin\nthree\n" {
		t.Fatalf("edit revision = %+v", got)
	}
	const edited = "one\ntwo 😀 grin\nthree\n"
	if txt, readErr := w.ReadText(dir, "notes.md"); readErr != nil || txt != opened.Text {
		t.Fatalf("ReadText = %q (%v), want the text on disk %q", txt, readErr, opened.Text)
	}
	if open := w.Open(dir); len(open) != 1 || open[0] != "notes.md" {
		t.Fatalf("Open = %v", open)
	}

	cp.Version = opened.Version
	if _, err := w.changeDocument(ctx, api.Owner{}, cp); err == nil {
		t.Fatal("stale version change should fail")
	}

	cp.Version = rev.Version
	cp.Changes = []Edit{{Text: strings.Repeat("x", contentLimit+1)}}
	if _, err := w.changeDocument(ctx, api.Owner{}, cp); err == nil {
		t.Fatal("over-limit change should fail")
	}
	var sp saveParams
	sp.Folder, sp.Path = dir, "notes.md"
	if _, err := w.saveDocument(ctx, api.Owner{}, sp); err != nil {
		t.Fatal(err)
	}
	waitFor("clean after save", func(r Revision) bool { return !r.Dirty })
	if saved, _ := os.ReadFile(file); string(saved) != edited {
		t.Fatalf("saved %q after an over-limit change, want %q", saved, edited)
	}

	if err := os.WriteFile(file, []byte("one\ntwo 😀 grin\nthree\nfour\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	diskRev := waitFor("disk change under clean doc", func(r Revision) bool { return r.Origin == "disk" })
	if diskRev.Dirty {
		t.Fatalf("disk change marked dirty: %+v", diskRev)
	}

	cp.Version = diskRev.Version
	cp.Changes = []Edit{{Range: &Span{Start: Position{Line: 0, Character: 0}, End: Position{Line: 0, Character: 3}}, Text: "ONE"}}
	if _, err := w.changeDocument(ctx, api.Owner{}, cp); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(file, []byte("one\ntwo 😀 grin\nthree\nFOUR\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	waitFor("conflict on disk change under dirty doc", func(r Revision) bool { return r.Conflict })

	var rp reloadParams
	rp.Folder, rp.Path, rp.Merge = dir, "notes.md", true
	if _, err := w.reloadDocument(ctx, api.Owner{}, rp); err != nil {
		t.Fatal(err)
	}
	merged := waitFor("merge reload", func(r Revision) bool { return r.Origin == "merge" })
	if merged.Conflict || !merged.Dirty {
		t.Fatalf("merged revision = %+v, want dirty and no conflict", merged)
	}
	if merged.Text != "ONE\ntwo 😀 grin\nthree\nFOUR\n" {
		t.Fatalf("merged text = %q", merged.Text)
	}
}
