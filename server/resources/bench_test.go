package resources

import (
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/store"
)

func TestSkillCacheInvalidatesOnDiskChanges(t *testing.T) {
	t.Parallel()

	home := t.TempDir()
	put := func(rel, content string) string {
		t.Helper()
		p := filepath.Join(home, rel)
		if err := os.MkdirAll(filepath.Dir(p), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(p, []byte(content), 0o600); err != nil {
			t.Fatal(err)
		}
		// Backdate past racyWindow so the cache actually populates.
		old := time.Now().Add(-time.Second)
		if err := os.Chtimes(p, old, old); err != nil {
			t.Fatal(err)
		}
		if err := os.Chtimes(filepath.Dir(p), old, old); err != nil {
			t.Fatal(err)
		}
		return p
	}

	p := put(".nyte/skills/alpha/SKILL.md", "---\r\nname: 'alpha''s'\r\ndescription: |\r\n  line one\r\n  line two\r\n---\r\nbody\r\n")
	if err := os.Chtimes(filepath.Join(home, ".nyte", "skills"), time.Now().Add(-time.Second), time.Now().Add(-time.Second)); err != nil {
		t.Fatal(err)
	}

	s, err := store.Open(t.Context(), filepath.Join(t.TempDir(), "nyte.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = s.Close() })
	r := New(s, home)

	got, err := r.read(t.Context(), api.Owner{}, folderParams{})
	if err != nil {
		t.Fatal(err)
	}
	if len(got.Skills) != 1 || got.Skills[0].Name != "alpha's" || got.Skills[0].Description != "line one\nline two" {
		t.Fatalf("initial skills = %+v", got.Skills)
	}

	// Same-size overwrite must invalidate and reflect updated frontmatter.
	if writeErr := os.WriteFile(p, []byte("---\r\nname: 'alpha''s'\r\ndescription: |\r\n  line ONE\r\n  line TWO\r\n---\r\nbody\r\n"), 0o600); writeErr != nil {
		t.Fatal(writeErr)
	}
	got, err = r.read(t.Context(), api.Owner{}, folderParams{})
	if err != nil {
		t.Fatal(err)
	}
	if len(got.Skills) != 1 || got.Skills[0].Description != "line ONE\nline TWO" {
		t.Fatalf("after overwrite skills = %+v", got.Skills)
	}

	// Creating a previously missing skill root (.gemini/skills) must invalidate.
	put(".gemini/skills/beta/a/b/c/d/e/SKILL.md", "---\ndescription: deep\n---\n")
	got, err = r.read(t.Context(), api.Owner{}, folderParams{})
	if err != nil {
		t.Fatal(err)
	}
	if len(got.Skills) != 2 || got.Skills[1].Name != "beta/a/b/c/d/e" || got.Skills[1].Description != "deep" {
		t.Fatalf("after adding deep skill = %+v", got.Skills)
	}

	// Removing a skill directory must invalidate.
	if removeErr := os.RemoveAll(filepath.Join(home, ".gemini", "skills", "beta")); removeErr != nil {
		t.Fatal(removeErr)
	}
	got, err = r.read(t.Context(), api.Owner{}, folderParams{})
	if err != nil {
		t.Fatal(err)
	}
	if len(got.Skills) != 1 {
		t.Fatalf("after removal skills = %+v, want 1", got.Skills)
	}
}

func seedBenchTree(b *testing.B) (home, project string) {
	b.Helper()

	home = b.TempDir()
	work := b.TempDir()
	project = filepath.Join(work, "org", "repo")

	write := func(path, content string) {
		b.Helper()
		if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
			b.Fatal(err)
		}
		if err := os.WriteFile(path, []byte(content), 0o600); err != nil {
			b.Fatal(err)
		}
	}

	body := strings.Repeat("Detailed instructions and examples for the agent to follow when working on tasks.\n", 60)
	write(filepath.Join(home, ".nyte", "AGENTS.md"), "# User instructions\n\n"+body)
	write(filepath.Join(home, ".nyte", "SYSTEM.md"), "# System prompt\n\n"+body)
	write(filepath.Join(home, ".nyte", "APPEND_SYSTEM.md"), "# Append prompt\n\n"+body)
	write(filepath.Join(work, "AGENTS.md"), "# Workspace instructions\n\n"+body)
	write(filepath.Join(project, "AGENTS.md"), "# Project instructions\n\n"+body)
	write(filepath.Join(project, ".nyte", "APPEND_SYSTEM.md"), "# Project append\n\n"+body)

	// 45 user skills across all three skill roots, with realistic bodies and nested subdirectories.
	for i := range 45 {
		root := skillFolders[i%len(skillFolders)]
		name := fmt.Sprintf("skill-%02d", i)
		dir := filepath.Join(home, root, name)
		fm := fmt.Sprintf("---\nname: %s\ndescription: >-\n  Helps with workflow %d\n  across the workspace.\nmetadata:\n  version: 1\n---\n\n%s", name, i, body)
		write(filepath.Join(dir, "SKILL.md"), fm)
		write(filepath.Join(dir, "scripts", "helper.sh"), "#!/bin/sh\necho ok\n")
		write(filepath.Join(dir, "references", "guide.md"), body)
		if i%5 == 0 {
			write(filepath.Join(dir, "references", "deep", "SKILL.md"), fmt.Sprintf("---\ndescription: Sub-skill %d.\n---\n\n%s", i, body))
		}
	}

	// 12 project skills.
	for i := range 12 {
		root := skillFolders[i%len(skillFolders)]
		name := fmt.Sprintf("proj-skill-%02d", i)
		dir := filepath.Join(project, root, name)
		fm := fmt.Sprintf("---\nname: %s\ndescription: \"Project helper %d.\"\n---\n\n%s", name, i, body)
		write(filepath.Join(dir, "SKILL.md"), fm)
		write(filepath.Join(dir, "docs", "notes.md"), "notes\n")
	}

	return home, project
}

func openBenchResources(b *testing.B, home, project string) *Resources {
	b.Helper()
	s, err := store.Open(b.Context(), filepath.Join(b.TempDir(), "nyte.db"))
	if err != nil {
		b.Fatal(err)
	}
	b.Cleanup(func() { _ = s.Close() })
	r := New(s, home)
	if _, err := r.trust(b.Context(), api.Owner{}, trustParams{Folder: project, Trusted: true}); err != nil {
		b.Fatal(err)
	}
	return r
}

func BenchmarkCatalogRead(b *testing.B) {
	home, project := seedBenchTree(b)
	r := openBenchResources(b, home, project)
	ctx := b.Context()
	p := folderParams{Folder: project}

	b.ReportAllocs()
	for b.Loop() {
		if _, err := r.read(ctx, api.Owner{}, p); err != nil {
			b.Fatal(err)
		}
	}
}

func BenchmarkInstructions(b *testing.B) {
	home, project := seedBenchTree(b)
	r := openBenchResources(b, home, project)
	ctx := b.Context()

	b.ReportAllocs()
	for b.Loop() {
		if _, err := r.Instructions(ctx, project); err != nil {
			b.Fatal(err)
		}
	}
}
