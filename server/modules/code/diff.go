package code

import (
	"bytes"
	"fmt"
	"slices"
	"strings"

	"github.com/interfaces-lab/nyte/server/modules/language"
)

const (
	around = 3
	// Past reach differing lines, replace everything between matching prefix and suffix.
	reach = 2000
)

func unified(path string, file language.Planned) string {
	var out strings.Builder
	fmt.Fprintf(&out, "diff --git a/%s b/%s\n", path, path)
	from, to := "a/"+path, "b/"+path
	switch {
	case file.Made:
		out.WriteString("new file mode 100644\n")
		from = "/dev/null"
	case file.Gone:
		out.WriteString("deleted file mode 100644\n")
		to = "/dev/null"
	}
	a, b := slices.Collect(strings.Lines(file.Before)), slices.Collect(strings.Lines(file.After))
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
