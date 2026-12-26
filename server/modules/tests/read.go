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

// A reader reads one format of results, whatever runner wrote it. readers
// are the formats a row's reader can name, and covers those its coverage
// can.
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

// source is where what a reader reads came from.
type source struct {
	// dir is the folder the command ran in, and files what is in it. A path
	// a reader finds is relative to dir, or absolute.
	dir   string
	files fs.FS
	// whole says to keep all a runner wrote about a failure, where a reader
	// would leave out what it takes for noise.
	whole bool
	// tell is told of each test as it begins and as it ends, by a reader of
	// results that are written as the tests run. A reader of a report that
	// is written at the end has nothing to tell. outcome is empty for one
	// that begins.
	tell func(suite, name string, outcome Outcome)
}

// tells are the formats that say how the tests go while they run.
var tells = []string{"go-test-json"}

// report is what a reader read.
type report struct {
	// tests has each test once, with how it ended. A test that only groups
	// others is left out, unless it failed and none of them did.
	tests    []tested
	failures []failure
	// cached names the suites whose results the runner took from its cache.
	cached []string
	// unmeasured names the suites that failed and wrote nothing of their
	// coverage, which a run that measures it has from every other.
	unmeasured []string
	// running names the tests that began and had not ended where the results
	// stop.
	running []string
	// benchmarks has each benchmark that ran to its end.
	benchmarks []benched
}

type benched struct {
	suite, name string
	// runs is how many times its body ran, and each what one run cost, as
	// the runner writes it.
	runs int64
	each string
}

type tested struct {
	// suite is what the runner groups tests by, as a path where it has one:
	// a Go package's folder, a test file.
	suite, name string
	outcome     Outcome
	// file says the test is a file of the folder that ran to its end, which
	// a runner reports as a test when none in the file ran.
	file bool
}

type failure struct {
	kind        Kind
	suite, name string
	file        string
	line        int
	column      int
	message     []string
	// says is the line of message that says what failed, when the reader
	// knows it.
	says string
	// left counts the lines of what the runner wrote that the reader left
	// out of message.
	left int
}

// measured is the coverage of one file.
type measured struct {
	file           string
	covered, total int
	unit           string
	// missed has the lines no test ran, as ranges in order.
	missed [][2]int
}

// local writes a path a runner named as one relative to the source's folder.
// It stays absolute when it is outside.
func (s source) local(file string) string {
	file = strings.TrimPrefix(file, "file://")
	if !filepath.IsAbs(file) {
		return path.Clean(filepath.ToSlash(file))
	}
	return relative(s.dir, file)
}

// relative writes the path of a file in a folder as one relative to it, with
// slashes. A runner may name the file by where the folder's links lead. A
// path stays as it is when it is outside.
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

// has says whether the source's folder has a file at a path relative to it.
func (s source) has(file string) bool {
	if !fs.ValidPath(file) {
		return false
	}
	info, err := fs.Stat(s.files, file)
	return err == nil && info.Mode().IsRegular()
}

var placed = regexp.MustCompile(`(?:file://)?([^\s()'"]+?):(\d+)(?::(\d+))?`)

// place finds the first place a text names in a file of the source's folder:
// path:line, with a column or without. A trace names the files of the runner
// and of the language too, and those are passed over.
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

// lines splits what a runner wrote into its lines, without the empty ones at
// its ends.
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
