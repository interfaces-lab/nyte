package code

import (
	"bytes"
	"cmp"
	"fmt"
	"slices"
	"strings"

	"github.com/interfaces-lab/nyte/server/internal/lines"
	"github.com/interfaces-lab/nyte/server/modules/language"
)

const around = 3

func unified(change Change, file language.Planned) string {
	var out strings.Builder
	was := cmp.Or(change.From, change.Path)
	fmt.Fprintf(&out, "diff --git a/%s b/%s\n", was, change.Path)
	from, to := "a/"+was, "b/"+change.Path
	switch {
	case change.From != "":
		fmt.Fprintf(&out, "rename from %s\nrename to %s\n", change.From, change.Path)
	case file.Made:
		out.WriteString("new file mode 100644\n")
		from = "/dev/null"
	case file.Gone:
		out.WriteString("deleted file mode 100644\n")
		to = "/dev/null"
	}
	a, b := slices.Collect(strings.Lines(file.Before)), slices.Collect(strings.Lines(file.After))
	steps := lines.Diff(a, b)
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
