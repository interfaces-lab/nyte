package workspace

import (
	"slices"
	"strings"
	"testing"
)

// FuzzMergeListing holds the incremental listing merge to the plain one: drop
// every held path that a changed path names or holds, add the paths found,
// sort, and drop repeats.
func FuzzMergeListing(f *testing.F) {
	f.Add("a\na/\na/b\na/b/c\na-b\na.c\na0\nb", "a", "a/d\nc")
	f.Add("a/\na/x\nb/\nb/y", "a\nb/y", "")
	f.Add("x\ny\nz", "q", "y\nw\nw")
	f.Add("dir/\ndir/file\ndir-file\ndir0", "dir", "dir/new\ndir")
	f.Add("", "", "a\nb")

	lines := func(raw string) []string {
		return slices.DeleteFunc(strings.Split(raw, "\n"), func(s string) bool { return s == "" })
	}
	f.Fuzz(func(t *testing.T, heldRaw, pathsRaw, addedRaw string) {
		held := lines(heldRaw)
		slices.Sort(held)
		held = slices.Compact(held)
		paths := map[string]struct{}{}
		for _, p := range lines(pathsRaw) {
			paths[p] = struct{}{}
		}
		added := lines(addedRaw)

		want := slices.DeleteFunc(slices.Clone(held), func(s string) bool {
			for p := range paths {
				if s == p || strings.HasPrefix(s, p+"/") {
					return true
				}
			}
			return false
		})
		want = append(want, added...)
		slices.Sort(want)
		want = slices.Compact(want)

		got, changed := mergeListing(slices.Clone(held), paths, slices.Clone(added))
		if !slices.Equal(got, want) {
			t.Fatalf("mergeListing(%q, %q, %q) = %q, want %q", held, lines(pathsRaw), added, got, want)
		}
		if changed != !slices.Equal(held, want) {
			t.Fatalf("mergeListing(%q, %q, %q) says changed=%t, but the listing went from %q to %q", held, lines(pathsRaw), added, changed, held, want)
		}
	})
}
