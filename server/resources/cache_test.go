package resources

import (
	"os"
	"path/filepath"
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
