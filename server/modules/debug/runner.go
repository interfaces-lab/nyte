package debug

import (
	"encoding/json/v2"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"

	"github.com/interfaces-lab/nyte/server/modules/tests"
)

// ran is how a package's own test runner runs a target: the folder it runs
// in, its command, the files the package's script names when the whole
// package runs or else the path in it, the words that select tests by name,
// and the folders of programs its command is looked for in.
type ran struct {
	dir, command, files string
	paths, run, bins    []string
}

// runner finds the runner of the package a file or a folder is in, and how
// it runs it, or says why the row can't debug its tests. What marks a
// package, which runner is its own, and how a path and a name are written
// are the runner's row's to say, in tests.Runners. The row here adds only
// how the runner's command goes under a debugger.
func (a *Adapter) runner(folder, at, pattern string) (r ran, why string) {
	info, err := os.Stat(at)
	isDir := err == nil && info.IsDir()
	r.dir = at
	if !isDir {
		r.dir = filepath.Dir(at)
	}
	var own *tests.Runner
	for own == nil {
		for i := range tests.Runners {
			row := &tests.Runners[i]
			if !slices.ContainsFunc(tests.Runners, func(other tests.Runner) bool {
				return other.Marker == row.Marker && slices.ContainsFunc(a.Runners, func(r Runner) bool { return r.Name == other.Name })
			}) {
				continue
			}
			if _, err := os.Lstat(filepath.Join(r.dir, row.Marker)); err != nil {
				continue
			}
			if read, ok := serves(row, r.dir); ok {
				own, r.files = row, strings.NewReplacer(read...).Replace(row.All)
				break
			}
			why = fmt.Sprintf("the %s of its package has no tests at %s", row.Marker, row.Field)
		}
		if own != nil || why != "" {
			break
		}
		if r.dir == folder || r.dir == filepath.Dir(r.dir) {
			return r, "no package of a test runner is at or above it in the folder"
		}
		r.dir = filepath.Dir(r.dir)
	}
	if own == nil {
		return r, why
	}
	known := slices.IndexFunc(a.Runners, func(r Runner) bool { return r.Name == own.Name })
	if known < 0 {
		names := []string{}
		for _, r := range a.Runners {
			if r.Without == "" {
				names = append(names, r.Name)
			}
		}
		return r, fmt.Sprintf("the test script of its package is not one of a runner %s debugs: %s", a.Name, strings.Join(names, ", "))
	}
	if a.Runners[known].Without != "" {
		return r, a.Runners[known].Without
	}
	r.command = a.Runners[known].Command

	if rel, _ := filepath.Rel(r.dir, at); rel != "." {
		form := own.File
		if isDir {
			form = own.Folder
		}
		if form == "" {
			return r, own.Name + " can't run the tests of a folder alone: name a file in it, or the folder of its package"
		}
		r.files, r.paths = "", []string{strings.ReplaceAll(form, "{path}", filepath.ToSlash(rel))}
	}
	if pattern != "" {
		// The pattern is one word, whatever is in it.
		for word := range strings.SplitSeq(own.Run, " ") {
			r.run = append(r.run, strings.ReplaceAll(word, "{pattern}", pattern))
		}
	}
	for dir := r.dir; own.Bin != ""; dir = filepath.Dir(dir) {
		r.bins = append(r.bins, filepath.Join(dir, own.Bin))
		if dir == folder || dir == filepath.Dir(dir) {
			break
		}
	}
	return r, ""
}

// serves says whether a runner's row serves the package in dir, and what the
// groups of its Matches read, as a replacer takes them. It is what
// modules/tests does with its own rows, and goes there once that is
// exported.
func serves(row *tests.Runner, dir string) (read []string, ok bool) {
	text, err := os.ReadFile(filepath.Join(dir, row.Marker)) //nolint:gosec // G304: the marker is a file of a folder the caller asked about.
	if err != nil {
		return nil, false
	}
	var at any
	if json.Unmarshal(text, &at) != nil {
		return nil, false
	}
	for name := range strings.SplitSeq(strings.TrimPrefix(row.Field, "/"), "/") {
		inside, _ := at.(map[string]any)
		at = inside[name]
	}
	script, _ := at.(string)
	matches := regexp.MustCompile(`^(?:` + row.Matches + `)$`)
	found := matches.FindStringSubmatch(script)
	for i, name := range matches.SubexpNames() {
		if found != nil && name != "" {
			read = append(read, "{"+name+"}", strings.TrimSpace(found[i]))
		}
	}
	return read, found != nil
}
