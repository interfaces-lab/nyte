package tests

import (
	"io"
	"io/fs"
	"path"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
)

var (
	readers = map[string]func(io.Reader, source) (report, error){
		"go-test-json": readGoTest,
		"junit":        readJUnit,
		"tap":          readTAP,
	}
	covers = map[string]func(io.Reader, source) ([]measured, error){
		"go-cover": readGoCover,
		"lcov":     readLcov,
	}
)

type source struct {
	dir   string
	files fs.FS
	whole bool
	tell  func(suite, name string, outcome Outcome)
}

var tells = []string{"go-test-json"}

type report struct {
	tests      []tested
	failures   []failure
	cached     []string
	unmeasured []string
	running    []string
	benchmarks []benched
}

type benched struct {
	suite, name string
	runs        int64
	each        string
}

type tested struct {
	suite, name string
	outcome     Outcome
	file        bool
}

type failure struct {
	kind        Kind
	suite, name string
	file        string
	line        int
	column      int
	message     []string
	says        string
	left        int
}

type measured struct {
	file           string
	covered, total int
	unit           string
	missed         [][2]int
}

func (s source) local(file string) string {
	file = strings.TrimPrefix(file, "file://")
	if !filepath.IsAbs(file) {
		return path.Clean(filepath.ToSlash(file))
	}
	return relative(s.dir, file)
}

func relative(folder, file string) string {
	if !filepath.IsAbs(file) {
		return file
	}
	if rel, err := filepath.Rel(folder, file); err == nil && filepath.IsLocal(rel) {
		return filepath.ToSlash(rel)
	}
	if resolved, err := filepath.EvalSymlinks(folder); err == nil && resolved != folder {
		if rel, err := filepath.Rel(resolved, file); err == nil && filepath.IsLocal(rel) {
			return filepath.ToSlash(rel)
		}
	}
	return file
}

func (s source) has(file string) bool {
	if !fs.ValidPath(file) {
		return false
	}
	info, err := fs.Stat(s.files, file)
	return err == nil && info.Mode().IsRegular()
}

var placed = regexp.MustCompile(`(?:file://)?([^\s()'"]+?):(\d+)(?::(\d+))?`)

func (s source) place(text string) (file string, line, column int, ok bool) {
	for _, found := range placed.FindAllStringSubmatch(text, -1) {
		file = s.local(found[1])
		if !s.has(file) {
			continue
		}
		line, _ = strconv.Atoi(found[2])
		column, _ = strconv.Atoi(found[3])
		return file, line, column, true
	}
	return "", 0, 0, false
}

func lines(text string) []string {
	all := strings.Split(strings.ReplaceAll(text, "\r\n", "\n"), "\n")
	for len(all) > 0 && strings.TrimSpace(all[0]) == "" {
		all = all[1:]
	}
	for len(all) > 0 && strings.TrimSpace(all[len(all)-1]) == "" {
		all = all[:len(all)-1]
	}
	return all
}
