package workspace

import (
	"slices"
	"strings"
	"sync"
)

const (
	settledKept  = 16
	settledBytes = 8 << 20
)

// answer is how a conflict was settled in the text that ID names: the unsaved text
// before and after, and the file's text that each was made from. An undo takes
// the answer back out of the text, and nothing else tells that it did.
type answer struct {
	ID     string `json:"id"`
	Before string `json:"before"`
	Base   string `json:"base"`
	Made   string `json:"made"`
	After  string `json:"after"`
	Theirs string `json:"theirs"`
	Disk   string `json:"disk"`
}

// answers are the latest, oldest first. Its lock is taken last, and nothing is
// waited for with it held.
type answers struct {
	mu   sync.Mutex
	kept []answer
}

// textName names a text whatever its line breaks are, since an editor can
// write them all alike.
func textName(text string) string {
	return textVersion(strings.NewReplacer("\r\n", "\n", "\r", "\n").Replace(text))
}

// named is text's name as the answer has it: a text can differ from the file's
// in its line breaks alone, and then only the exact one tells them apart.
func (a answer) named(text string) string {
	if exact := textVersion(text); exact == a.Before || exact == a.After {
		return exact
	}
	return textName(text)
}

func (a *answers) add(next answer) {
	if next.Before == next.After {
		return
	}
	a.mu.Lock()
	defer a.mu.Unlock()
	a.kept = append(slices.DeleteFunc(a.kept, func(was answer) bool {
		return was.ID == next.ID && was.Before == next.Before
	}), next)
	size := 0
	for i, was := range slices.Backward(a.kept) {
		size += len(was.Base) + len(was.Theirs)
		if i < len(a.kept)-1 && (size > settledBytes || len(a.kept)-i > settledKept) {
			a.kept = slices.Delete(a.kept, 0, i+1)
			return
		}
	}
}

// follow puts the document back in the conflict that its text was in before an
// answer, or out of it when the answer is in the text again. It looks at the
// text after each of the changes made to was, since an undo and what is typed
// after it can come together. The caller holds d.mu.
func (a *answers) follow(d *document, was string, changes []Edit) (followed bool) {
	a.mu.Lock()
	defer a.mu.Unlock()
	if !slices.ContainsFunc(a.kept, func(kept answer) bool { return kept.ID == d.name }) {
		return false
	}
	text := was
	for _, change := range changes {
		text, _, _ = splice("", text, []Edit{change})
		for _, kept := range slices.Backward(a.kept) {
			if kept.ID != d.name {
				continue
			}
			switch name := kept.named(text); {
			case name == kept.Before && d.made != kept.Made && d.Disk != textVersion(text):
				d.base, d.made = kept.Base, kept.Made
			case name == kept.After && d.made == kept.Made && d.Disk == kept.Disk:
				d.base, d.made = kept.Theirs, kept.Disk
			default:
				continue
			}
			followed = true
			break
		}
	}
	if followed {
		d.Dirty = d.text != d.base
		d.Conflict = d.Dirty && d.Disk != absent && d.Disk != d.made
	}
	return followed
}

// chosen forgets the conflicts of a text that was then written to its file.
func (a *answers) chosen(id, text string) {
	a.mu.Lock()
	defer a.mu.Unlock()
	a.kept = slices.DeleteFunc(a.kept, func(was answer) bool { return was.ID == id && was.Before == was.named(text) })
}

// saved notes that the file holds a text made from the one that made names, so
// that an undo and a redo past the save know the file again.
func (a *answers) saved(id, made, text, disk string) {
	a.mu.Lock()
	defer a.mu.Unlock()
	for i, was := range a.kept {
		if was.ID == id && was.Disk == made {
			a.kept[i].Theirs, a.kept[i].Disk = text, disk
		}
	}
}

func (a *answers) all() []answer {
	a.mu.Lock()
	defer a.mu.Unlock()
	return slices.Clone(a.kept)
}
