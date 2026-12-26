// Package lines compares texts line by line.
package lines

import (
	"bytes"
	"cmp"
	"slices"
	"strings"
)

// Reach is how many differing lines are told apart. Past it, everything between
// the lines that match at both ends is replaced.
const Reach = 2000

// Edit puts New in place of the lines from Start to End.
type Edit struct {
	Start, End int
	New        []string
}

// Touches says whether two edits of one text can't both be made: they take some
// of the same lines out, or put lines at the same place.
func (e Edit) Touches(other Edit) bool {
	return e.Start < other.End && other.Start < e.End || e.Start == other.Start && e.End == other.End
}

// Edits are the runs of lines that turn a into b, by their place in a.
func Edits(a, b []string) []Edit {
	var found []Edit
	x, y, same := 0, 0, true
	for _, step := range Diff(a, b) {
		if step != ' ' && same {
			found = append(found, Edit{Start: x, End: x})
		}
		same = step == ' '
		if step != '+' {
			x++
		}
		if step != '-' {
			y++
		}
		if same {
			continue
		}
		last := &found[len(found)-1]
		last.End = x
		if step == '+' {
			last.New = append(last.New, b[y-1])
		}
	}
	return found
}

// Apply makes edits of a that don't overlap.
func Apply(a []string, edits []Edit) string {
	edits = slices.SortedStableFunc(slices.Values(edits), func(one, two Edit) int {
		return cmp.Or(one.Start-two.Start, one.End-two.End)
	})
	var out strings.Builder
	at := 0
	for _, edit := range append(edits, Edit{Start: len(a), End: len(a)}) {
		for _, line := range slices.Concat(a[at:edit.Start], edit.New) {
			out.WriteString(line)
		}
		at = edit.End
	}
	return out.String()
}

// Diff is the way from a to b: a line of both, one of a alone, or of b alone.
func Diff(a, b []string) []byte {
	head := 0
	for head < len(a) && head < len(b) && a[head] == b[head] {
		head++
	}
	tail := 0
	for tail < len(a)-head && tail < len(b)-head && a[len(a)-1-tail] == b[len(b)-1-tail] {
		tail++
	}
	a, b = a[head:len(a)-tail], b[head:len(b)-tail]
	n, m := len(a), len(b)

	// furthest[k+most] is how far into a the furthest path on diagonal k has
	// come, where k is lines of a passed less lines of b. reached keeps the
	// part of it each round started from.
	most := n + m
	furthest := make([]int, 2*most+2)
	var (
		reached [][]int
		rounds  = -1
	)
search:
	for d := 0; d <= min(most, Reach); d++ {
		reached = append(reached, slices.Clone(furthest[most-d:most+d+1]))
		for k := -d; k <= d; k += 2 {
			x := furthest[most+k+1]
			if k != -d && (k == d || furthest[most+k-1] >= x) {
				x = furthest[most+k-1] + 1
			}
			for x < n && x-k < m && a[x] == b[x-k] {
				x++
			}
			furthest[most+k] = x
			if x >= n && x-k >= m {
				rounds = d
				break search
			}
		}
	}
	var middle []byte
	if rounds < 0 {
		middle = slices.Concat(bytes.Repeat([]byte{'+'}, m), bytes.Repeat([]byte{'-'}, n))
	} else {
		// The path is walked back from the end, so middle is written last
		// step first.
		x, y := n, m
		for d := rounds; d > 0; d-- {
			was, k := reached[d], x-y
			from := k + 1
			if k != -d && (k == d || was[k-1+d] >= was[k+1+d]) {
				from = k - 1
			}
			fromX := was[from+d]
			for x > max(fromX, fromX+k-from) {
				middle, x, y = append(middle, ' '), x-1, y-1
			}
			if from < k {
				middle, x = append(middle, '-'), x-1
			} else {
				middle, y = append(middle, '+'), y-1
			}
		}
		middle = append(middle, bytes.Repeat([]byte{' '}, x)...)
	}
	slices.Reverse(middle)
	return slices.Concat(bytes.Repeat([]byte{' '}, head), middle, bytes.Repeat([]byte{' '}, tail))
}
