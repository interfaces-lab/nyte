package tests

import (
	"cmp"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json/v2"
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"time"

	"github.com/interfaces-lab/nyte/server/api"
)

// kept bounds the profiles a server keeps: how many, how many bytes in all,
// and for how long. A capture that puts them over a bound evicts the oldest
// first, and never itself.
type kept struct {
	count int
	bytes int64
	age   time.Duration
}

// Capture is a saved profile: the run that made it, and where it is kept.
type Capture struct {
	ID        string    `json:"id" jsonschema:"names the capture: the first bytes of a hash of the profile and of when it was captured"`
	Kind      string    `json:"kind" jsonschema:"cpu, heap, block or mutex"`
	Runner    string    `json:"runner" jsonschema:"the name of the row that ran"`
	Folder    string    `json:"folder" jsonschema:"the package it ran in, relative to folder, or absolute when outside it"`
	Command   string    `json:"command" jsonschema:"the shell text that ran there; {tmp} stands for a folder made for the run and removed after it"`
	Paths     string    `json:"paths,omitzero" jsonschema:"what of the package the command names"`
	Run       string    `json:"run,omitzero" jsonschema:"the tests that were selected by name"`
	Bench     string    `json:"bench,omitzero" jsonschema:"the benchmarks that were selected by name"`
	Benchtime int       `json:"benchtime,omitzero" jsonschema:"the seconds each benchmark was run for, when that was asked"`
	Tree      string    `json:"tree,omitzero" jsonschema:"the commit the folder was at, with -dirty after it when a file git tracks had changes; absent outside a git repository"`
	At        time.Time `json:"captured_at"`
	File      string    `json:"file,omitzero" jsonschema:"where the profile is kept, as its runner wrote it: an absolute path to a file, or to a folder when the runner wrote several"`
	Bytes     int64     `json:"bytes"`
	Reader    string    `json:"reader" jsonschema:"the format the profile is read as: pprof or cpuprofile"`
	Ran       Ended     `json:"ran"`
}

// Ended is what the run a profile is of came to.
type Ended struct {
	Counts     Counts      `json:"counts"`
	Benchmarks []Benchmark `json:"benchmarks,omitzero"`
	Failed     int         `json:"failed,omitzero" jsonschema:"how many rows tests.run has for the run: tests that failed, build errors, suites that failed"`
	Exit       int         `json:"exit"`
	Elapsed    int         `json:"elapsed_ms"`
}

type Benchmark struct {
	Name string `json:"name"`
	Runs int64  `json:"runs" jsonschema:"how many times its body ran"`
	Each string `json:"each" jsonschema:"what one run cost, as the runner writes it"`
}

// held are the files of a saved profile, in order, and where the one file,
// or their folder when there are several.
func (t *Tests) held(id string) (files []string, where string) {
	dir := filepath.Join(t.profiles, id)
	files, _ = filepath.Glob(filepath.Join(dir, "*"))
	files = slices.DeleteFunc(files, func(file string) bool { return filepath.Base(file) == "capture.json" })
	if len(files) == 1 {
		return files, files[0]
	}
	return files, dir
}

// captures lists the saved profiles, the oldest first.
func (t *Tests) captures() ([]Capture, error) {
	entries, err := os.ReadDir(t.profiles)
	if err != nil && !errors.Is(err, fs.ErrNotExist) {
		return nil, err
	}
	var saved []Capture
	for _, entry := range entries {
		written, err := os.ReadFile(filepath.Join(t.profiles, entry.Name(), "capture.json"))
		var c Capture
		// A folder with no capture in it is one a save did not finish.
		if err != nil || json.Unmarshal(written, &c) != nil {
			continue
		}
		_, c.File = t.held(c.ID)
		saved = append(saved, c)
	}
	slices.SortFunc(saved, func(a, b Capture) int { return cmp.Or(a.At.Compare(b.At), cmp.Compare(a.ID, b.ID)) })
	return saved, nil
}

// evict removes the profiles past the bounds, the oldest first, and says
// which. keep names one that stays.
func (t *Tests) evict(keep string) ([]string, error) {
	saved, err := t.captures()
	if err != nil {
		return nil, err
	}
	var bytes int64
	whole := map[string]bool{}
	for _, c := range saved {
		bytes += c.Bytes
		whole[c.ID] = true
	}
	// A folder with no capture in it is what a save that was cut off left.
	entries, _ := os.ReadDir(t.profiles)
	for _, entry := range entries {
		if !whole[entry.Name()] {
			_ = os.RemoveAll(filepath.Join(t.profiles, entry.Name()))
		}
	}
	var evicted []string
	for i, c := range saved {
		over := len(saved)-i > t.kept.count || bytes > t.kept.bytes || time.Since(c.At) > t.kept.age
		if !over || c.ID == keep {
			continue
		}
		if err := os.RemoveAll(filepath.Join(t.profiles, c.ID)); err != nil {
			return evicted, err
		}
		bytes -= c.Bytes
		evicted = append(evicted, c.ID)
	}
	return evicted, nil
}

// save keeps the files of a profile, names the capture after them and after
// when it was made, and evicts what the bounds no longer hold.
func (t *Tests) save(c *Capture, files []string) (evicted []string, err error) {
	t.saving.Lock()
	defer t.saving.Unlock()

	hash := sha256.New()
	hash.Write([]byte(strconv.FormatInt(c.At.UnixNano(), 10)))
	held := make([][]byte, len(files))
	for i, file := range files {
		if held[i], err = os.ReadFile(file); err != nil { //nolint:gosec // G304: a file the command wrote where the row said.
			return nil, err
		}
		hash.Write(held[i])
		c.Bytes += int64(len(held[i]))
	}
	c.ID = hex.EncodeToString(hash.Sum(nil))[:8]
	dir := filepath.Join(t.profiles, c.ID)
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return nil, err
	}
	for i, file := range files {
		if err := os.WriteFile(filepath.Join(dir, filepath.Base(file)), held[i], 0o600); err != nil {
			return nil, err
		}
	}
	// The capture is written last: a folder without one is not a profile.
	written, err := json.Marshal(c)
	if err != nil {
		return nil, err
	}
	if err := os.WriteFile(filepath.Join(dir, "capture.json"), written, 0o600); err != nil {
		return nil, err
	}
	_, c.File = t.held(c.ID)
	return t.evict(c.ID)
}

// load reads a saved profile.
func (t *Tests) load(id string) (Capture, sampled, error) {
	t.saving.Lock()
	defer t.saving.Unlock()

	missing := &api.Error{Code: api.CodeNotFound, Message: "no profile " + strconv.Quote(id) + " is saved: it was never captured, or was evicted or removed; profile.saved lists the ones there are"}
	if id == "" || id != filepath.Base(id) {
		return Capture{}, sampled{}, missing
	}
	written, err := os.ReadFile(filepath.Join(t.profiles, id, "capture.json")) //nolint:gosec // G304: id is one name, not a path, checked above.
	if err != nil {
		return Capture{}, sampled{}, missing
	}
	var c Capture
	if err := json.Unmarshal(written, &c); err != nil {
		return Capture{}, sampled{}, err
	}
	var s sampled
	files, where := t.held(id)
	if len(files) == 0 {
		return Capture{}, sampled{}, missing
	}
	c.File = where
	for _, file := range files {
		from, err := os.Open(file) //nolint:gosec // G304: a file of the profile's own folder.
		if err != nil {
			return Capture{}, sampled{}, err
		}
		read, err := profilers[c.Reader](from)
		_ = from.Close()
		if err == nil {
			err = s.add(read)
		}
		if err != nil {
			return Capture{}, sampled{}, err
		}
	}
	return c, s, nil
}
