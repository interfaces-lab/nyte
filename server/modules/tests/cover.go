package tests

import (
	"bufio"
	"cmp"
	"io"
	"io/fs"
	"maps"
	"regexp"
	"slices"
	"strconv"
	"strings"
)

var goBlock = regexp.MustCompile(`^(.+):(\d+)\.(\d+),(\d+)\.(\d+) (\d+) (\d+)$`)

// readGoCover reads the profile go test -coverprofile writes: for each block
// of statements, where it is, how many statements it has and whether a test
// ran it. A file is named by its import path, which the module of the folder
// turns into a path, and a file of another module is left out. The lines of a
// block no test ran are those its statements are written on: the space and
// the braces at its ends are not counted.
func readGoCover(in io.Reader, src source) ([]measured, error) {
	module := goModule(src)
	type block struct{ from, fromColumn, to, toColumn int }
	type file struct {
		statements map[block]int
		ran        map[block]bool
	}
	files := map[string]*file{}
	rows := bufio.NewScanner(in)
	for rows.Scan() {
		found := goBlock.FindStringSubmatch(rows.Text())
		if found == nil {
			continue
		}
		name, inside := strings.CutPrefix(found[1], module+"/")
		if !inside {
			continue
		}
		var n [6]int
		for i := range n {
			n[i], _ = strconv.Atoi(found[i+2])
		}
		f := files[name]
		if f == nil {
			f = &file{statements: map[block]int{}, ran: map[block]bool{}}
			files[name] = f
		}
		at := block{n[0], n[1], n[2], n[3]}
		f.statements[at] = n[4]
		f.ran[at] = f.ran[at] || n[5] > 0
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}

	var read []measured
	for name, f := range files {
		m := measured{file: name, unit: "statements"}
		text, _ := fs.ReadFile(src.files, name)
		starts := []int{0}
		for i, b := range text {
			if b == '\n' {
				starts = append(starts, i+1)
			}
		}
		offset := func(line, column int) int {
			if line > len(starts) {
				return len(text)
			}
			return min(starts[line-1]+column-1, len(text))
		}
		for at, statements := range f.statements {
			m.total += statements
			if f.ran[at] {
				m.covered += statements
				continue
			}
			from, to := at.from, at.to
			if text != nil {
				written := string(text[offset(at.from, at.fromColumn):max(offset(at.from, at.fromColumn), offset(at.to, at.toColumn))])
				before := written[:len(written)-len(strings.TrimLeft(written, " \t\r\n{"))]
				after := written[len(strings.TrimRight(written, " \t\r\n}")):]
				from, to = from+strings.Count(before, "\n"), to-strings.Count(after, "\n")
			}
			if from <= to {
				m.missed = append(m.missed, [2]int{from, to})
			}
		}
		// The ranges are put in order, and those that touch are one.
		slices.SortFunc(m.missed, func(a, b [2]int) int { return cmp.Or(cmp.Compare(a[0], b[0]), cmp.Compare(a[1], b[1])) })
		var missed [][2]int
		for _, r := range m.missed {
			if last := len(missed) - 1; last >= 0 && r[0] <= missed[last][1]+1 {
				missed[last][1] = max(missed[last][1], r[1])
				continue
			}
			missed = append(missed, r)
		}
		m.missed = missed
		read = append(read, m)
	}
	return read, nil
}

// readLcov reads an lcov tracefile, which bun, node and vitest write: for
// each file, how often each of its lines ran. The lines no test ran are
// joined into a range across the lines between them that hold no code.
func readLcov(in io.Reader, src source) ([]measured, error) {
	var (
		read []measured
		name string
		hits = map[int]int{}
	)
	rows := bufio.NewScanner(in)
	for rows.Scan() {
		kind, value, _ := strings.Cut(rows.Text(), ":")
		switch kind {
		case "SF":
			name, hits = src.local(value), map[int]int{}
		case "DA":
			fields := strings.Split(value, ",")
			at, _ := strconv.Atoi(fields[0])
			n, _ := strconv.Atoi(fields[min(1, len(fields)-1)])
			hits[at] = max(hits[at], n)
		case "end_of_record":
			m := measured{file: name, unit: "lines", total: len(hits)}
			last := false
			for _, at := range slices.Sorted(maps.Keys(hits)) {
				switch {
				case hits[at] > 0:
					m.covered++
					last = false
				case last:
					m.missed[len(m.missed)-1][1] = at
				default:
					m.missed, last = append(m.missed, [2]int{at, at}), true
				}
			}
			read = append(read, m)
		}
	}
	return read, rows.Err()
}
