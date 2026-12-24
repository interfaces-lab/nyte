package code

import (
	"bytes"
	"fmt"
	"slices"
	"strings"
)

const (
	// around is how many unchanged lines a diff shows on each side of a change.
	around = 3
	// reach is how many lines may differ between two texts for their diff to
	// be the shortest one. Past it, the diff replaces all that is between
	// the lines the texts start and end with alike.
	reach = 2000
)

// unified writes what turns one text of a file into another as git writes a
// diff, which git apply takes in the folder the path is relative to. A file
// that is made has no text before, and one that is removed none after. The
// same texts give the same diff.
func unified(path, before, after string, made, gone bool) string {
	var out strings.Builder
	fmt.Fprintf(&out, "diff --git a/%s b/%s\n", path, path)
	from, to := "a/"+path, "b/"+path
	switch {
	case made:
		out.WriteString("new file mode 100644\n")
		from = "/dev/null"
	case gone:
		out.WriteString("deleted file mode 100644\n")
		to = "/dev/null"
	}
	a, b := strings.SplitAfter(before, "\n"), strings.SplitAfter(after, "\n")
	a, b = a[:len(a)-1+min(len(a[len(a)-1]), 1)], b[:len(b)-1+min(len(b[len(b)-1]), 1)]
	steps := script(a, b)
	if !bytes.ContainsAny(steps, "+-") {
		return out.String()
	}
	fmt.Fprintf(&out, "--- %s\n+++ %s\n", from, to)

	// i and j count the lines of each text written or passed so far.
	i, j := 0, 0
	for at := 0; at < len(steps); {
		if steps[at] == ' ' {
			at, i, j = at+1, i+1, j+1
			continue
		}
		// A hunk runs from a few lines before a change to a few after the
		// last change that has another within reach of its lines around.
		start, end := max(at-around, 0), at
		for next := at; next < len(steps) && next-end <= 2*around; next++ {
			if steps[next] != ' ' {
				end = next + 1
			}
		}
		end = min(end+around, len(steps))
		fromLine, toLine := i-(at-start), j-(at-start)
		var body strings.Builder
		i, j = fromLine, toLine
		for _, step := range steps[start:end] {
			line := ""
			switch step {
			case ' ':
				line, i, j = a[i], i+1, j+1
			case '-':
				line, i = a[i], i+1
			case '+':
				line, j = b[j], j+1
			}
			body.WriteByte(step)
			body.WriteString(line)
			if !strings.HasSuffix(line, "\n") {
				body.WriteString("\n\\ No newline at end of file\n")
			}
		}
		// A side with no lines is named by the line before it.
		span := func(first, count int) string {
			if count == 0 {
				return fmt.Sprintf("%d,0", first)
			}
			return fmt.Sprintf("%d,%d", first+1, count)
		}
		fmt.Fprintf(&out, "@@ -%s +%s @@\n%s", span(fromLine, i-fromLine), span(toLine, j-toLine), body.String())
		at = end
	}
	return out.String()
}

// script is the shortest way from one list of lines to another: a space for
// a line both have, a minus for one only the first has, a plus for one only
// the second has. It is found as Myers finds it, between the lines the lists
// start and end with alike.
func script(a, b []string) []byte {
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
	for d := 0; d <= min(most, reach); d++ {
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
