package workspace

import (
	"context"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"unicode/utf8"

	"github.com/interfaces-lab/nyte/server/api"
)

// Hunk is one hunk of a file's patch as git.patches answered it, and which of
// its changed lines to take.
type Hunk struct {
	ID    string `json:"id" jsonschema:"the file's id that git.patches answered with the patch"`
	Text  string `json:"text" jsonschema:"the hunk as the patch has it, from the start of its @@ line through the newline that ends its last line"`
	Lines []int  `json:"lines,omitzero" jsonschema:"the added and removed lines to take, each by its place in text, where the @@ line is 0; all of them when left out. A line that isn't taken is left as it is."`
}

// hunkTo is what is done with a hunk.
type hunkTo string

const (
	// stageHunk applies a hunk of the unstaged changes to the index.
	stageHunk hunkTo = "stage"
	// unstageHunk takes a hunk of the staged changes back out of the index.
	unstageHunk hunkTo = "unstage"
	// discardHunk takes a hunk of the unstaged changes back out of the work tree.
	discardHunk hunkTo = "discard"
)

// emptyTree is what the staged changes are against before the first commit.
const emptyTree = "4b825dc642cb6eb9a060e54bf8d69288fbee4904"

// applyHunk does what to says to one hunk of a file's changes, or to some lines
// of it, if the file and the index are still as they were when its patch was
// read. A discard that would remove the file moves it to the Trash, as
// git.discard does with a file git doesn't have.
func (w *Workspace) applyHunk(ctx context.Context, folder string, paths []string, h Hunk, to hunkTo) (written, error) {
	if len(paths) != 1 {
		return written{}, &api.Error{Code: api.CodeBadRequest, Message: fmt.Sprintf("a hunk is of one file, and paths names %d", len(paths))}
	}
	path := paths[0]
	return withWrites(ctx, w, folder, func(r *repository, st *status) (written, error) {
		// The patch is applied as it is, whatever the owner's apply.whitespace says.
		c, args := comparison{old: "index", new: "worktree"}, []string{"apply", "--whitespace=nowarn", "--cached"}
		switch to {
		case unstageHunk:
			c = comparison{old: "HEAD", new: "index"}
			if st.repository.Head == "" {
				c.old = emptyTree
			}
			args = append(args, "--reverse")
		case discardHunk:
			args = []string{"apply", "--whitespace=nowarn", "--reverse"}
		}
		listed, err := r.changes(ctx, c)
		if err != nil {
			return written{}, err
		}
		if !slices.ContainsFunc(listed, func(f Changed) bool { return f.Path == path && f.ID == h.ID }) {
			return written{}, &api.Error{Code: api.CodeConflict, Message: path + " changed since its patch was read, so nothing was changed. Read its patch again."}
		}
		patched, err := r.patches(ctx, c, paths)
		if err != nil {
			return written{}, err
		}
		patch, removes, err := cut(patched[slices.IndexFunc(patched, func(f Changed) bool { return f.Path == path })].Patch, h, to != stageHunk)
		if err != nil {
			return written{}, err
		}
		if to == discardHunk && removes {
			if err := w.trashNew(ctx, []string{joinRoot(r.root, path)}); err != nil {
				return written{}, err
			}
		} else {
			file, err := os.CreateTemp(filepath.Dir(r.index), "hunk-")
			if err != nil {
				return written{}, err
			}
			defer os.Remove(file.Name())
			_, err = file.WriteString(patch)
			if err := errors.Join(err, file.Close()); err != nil {
				return written{}, err
			}
			if _, err := r.run(ctx, append(args, file.Name())...); err != nil {
				return written{}, err
			}
		}
		cursor, err := r.settle(ctx)
		return written{Cursor: cursor}, err
	})
}

// cut is the patch of one hunk of a file's patch, or of the lines of it that h
// takes, to be applied as it is or in reverse, and whether applying it removes
// the file. Of the lines not taken, those that are on the side the patch is
// applied to stay as context and the others are left out. The lines taken from
// the other side go right after the last line taken of a run of changes, so
// that taking one of two changed lines puts it in its place.
func cut(patch string, h Hunk, reverse bool) (string, bool, error) {
	if strings.ContainsRune(h.Text, utf8.RuneError) {
		return "", false, &api.Error{Code: api.CodeBadRequest, Message: "the hunk has text that isn't UTF-8, which its patch can't carry; stage, unstage or discard the whole file"}
	}
	at := strings.Index(patch, "\n"+h.Text) + 1
	end := at + len(h.Text)
	if at == 0 || !strings.HasPrefix(h.Text, "@@ ") || !strings.HasSuffix(h.Text, "\n") || end < len(patch) && !strings.HasPrefix(patch[end:], "@@ ") && !strings.HasPrefix(patch[end:], "diff ") {
		return "", false, &api.Error{Code: api.CodeBadRequest, Message: "hunk.text isn't a hunk of the file's patch: give it from its @@ line through the newline of its last line"}
	}
	var minus, plus, mode string
	for line := range strings.Lines(patch[strings.LastIndex("\n"+patch[:at], "\ndiff "):at]) {
		line = strings.TrimSuffix(line, "\n")
		if strings.HasPrefix(line, "@@ ") {
			break
		}
		switch {
		case strings.HasPrefix(line, "--- "):
			minus = line[4:]
		case strings.HasPrefix(line, "+++ "):
			plus = line[4:]
		case strings.HasPrefix(line, "new file mode "), strings.HasPrefix(line, "deleted file mode "):
			mode = line[strings.LastIndexByte(line, ' ')+1:]
		}
	}

	lines := strings.SplitAfter(h.Text, "\n")
	lines = lines[:len(lines)-1]
	take := map[int]bool{}
	for _, n := range h.Lines {
		if n < 1 || n >= len(lines) || lines[n][0] != '+' && lines[n][0] != '-' {
			return "", false, &api.Error{Code: api.CodeBadRequest, Message: fmt.Sprintf("hunk.lines has %d, which isn't an added or removed line of the hunk", n)}
		}
		take[n] = true
	}
	kept, other := byte('-'), byte('+')
	if reverse {
		kept, other = '+', '-'
	}
	var body, waiting []string
	after := -1
	flush := func() {
		if after < 0 {
			after = len(body)
		}
		body, waiting, after = slices.Insert(body, after, waiting...), nil, -1
	}
	for i := 1; i < len(lines); i++ {
		line, taken := lines[i], len(h.Lines) == 0 || take[i]
		if i+1 < len(lines) && lines[i+1][0] == '\\' {
			i++
			line += lines[i]
		}
		switch line[0] {
		case kept:
			if !taken {
				line = " " + line[1:]
			}
			body = append(body, line)
			if taken {
				after = len(body)
			}
		case other:
			if taken {
				waiting = append(waiting, line)
			}
		default:
			flush()
			body = append(body, line)
		}
	}
	flush()
	// A line that ends without a line break must stay the last of its side.
	for i, line := range body {
		if strings.Contains(line, "\n\\") && slices.ContainsFunc(body[i+1:], func(next string) bool { return line[0] == ' ' || next[0] == ' ' || next[0] == line[0] }) {
			return "", false, &api.Error{Code: api.CodeBadRequest, Message: "hunk.lines would put a line after the last line of the file, which has no line break; take the change to the last line too"}
		}
	}

	ranges, heading, _ := strings.Cut(lines[0][3:], " @@")
	from, to, _ := strings.Cut(ranges, " ")
	oldStart, oldCount := span(from[1:])
	newStart, newCount := span(to[1:])
	oldLines, newLines := 0, 0
	for _, line := range body {
		switch line[0] {
		case ' ':
			oldLines, newLines = oldLines+1, newLines+1
		case '-':
			oldLines++
		case '+':
			newLines++
		}
	}
	if reverse {
		oldStart = startOf(oldStart, oldCount, oldLines)
	} else {
		newStart = startOf(newStart, newCount, newLines)
	}

	creates, deletes := minus == "/dev/null" && oldLines == 0, plus == "/dev/null" && newLines == 0
	name := plus
	if plus == "/dev/null" {
		name = minus
	}
	name, tab := strings.CutSuffix(name, "\t")
	quote := ""
	if strings.HasPrefix(name, `"`) {
		quote, name = `"`, name[1:]
	}
	a, b := quote+"a/"+name[2:], quote+"b/"+name[2:]
	var text strings.Builder
	fmt.Fprintf(&text, "diff --git %s %s\n", a, b)
	if tab {
		a, b = a+"\t", b+"\t"
	}
	switch {
	case creates:
		fmt.Fprintf(&text, "new file mode %s\n", mode)
		a = "/dev/null"
	case deletes:
		fmt.Fprintf(&text, "deleted file mode %s\n", mode)
		b = "/dev/null"
	}
	fmt.Fprintf(&text, "--- %s\n+++ %s\n@@ -%d,%d +%d,%d @@%s%s", a, b, oldStart, oldLines, newStart, newLines, heading, strings.Join(body, ""))
	return text.String(), reverse && creates || !reverse && deletes, nil
}

// span reads one side of a hunk's @@ line: where its lines start, and how many
// there are.
func span(side string) (start, count int) {
	first, length, ok := strings.Cut(side, ",")
	if !ok {
		length = "1"
	}
	start, _ = strconv.Atoi(first)
	count, _ = strconv.Atoi(length)
	return start, count
}

// startOf is where a side of a hunk that had was lines and now has now starts:
// a side with no lines starts at the line before them.
func startOf(start, was, now int) int {
	switch {
	case was == 0 && now > 0:
		return start + 1
	case was > 0 && now == 0:
		return start - 1
	}
	return start
}
