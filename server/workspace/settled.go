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

type answer struct {
	ID     string `json:"id"`
	Before string `json:"before"`
	Base   string `json:"base"`
	Made   string `json:"made"`
	After  string `json:"after"`
	Theirs string `json:"theirs"`
	Disk   string `json:"disk"`
}

type answers struct {
	mu   sync.Mutex
	kept []answer
}

func textName(text string) string {
	return textVersion(strings.NewReplacer("\r\n", "\n", "\r", "\n").Replace(text))
}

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

func (a *answers) chosen(id, text string) {
	a.mu.Lock()
	defer a.mu.Unlock()
	a.kept = slices.DeleteFunc(a.kept, func(was answer) bool { return was.ID == id && was.Before == was.named(text) })
}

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
