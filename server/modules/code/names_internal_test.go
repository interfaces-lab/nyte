package code

import "testing"

func TestANameIsFoundAsAWholeWordWhateverItsLetters(t *testing.T) {
	t.Parallel()
	for name, want := range map[string]int{"café": 2, "$store": 1, "$": 1, "store": 1} {
		if got := occurrences([]string{"café cafés xcafé (café) $store store $ $$"}, name); len(got) != want {
			t.Errorf("%s is written at %v, want %d places", name, got, want)
		}
	}
}
