package tests

import (
	"encoding/json/v2"
	"os"
	"path"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
)

// Runner is a row of data that says how one test runner is started and read.
// The engine has no code for any one of them: it finds the packages a row
// serves, writes the row's command for what was asked, runs it, and hands
// what it wrote to the row's reader. A row a repository declares is this
// type too.
type Runner struct {
	Name string `json:"name" jsonschema:"how answers name the runner"`

	// A package is a folder that holds the marker, and the row serves it when
	// the marker says what the row asks of it.
	Marker  string   `json:"marker" jsonschema:"the file whose folder is a package, such as go.mod or package.json"`
	Field   string   `json:"field,omitzero" jsonschema:"a JSON pointer into the marker, such as /scripts/test, to the text that must match"`
	Matches string   `json:"matches,omitzero" jsonschema:"a regular expression that the text at field matches in full, or without field a line of the marker, such as the module line of one go.mod; a named group is a placeholder of that name in command and all, written as it was read. The marker alone marks a package when both are absent"`
	Files   []string `json:"files,omitzero" jsonschema:"the names of the files the row runs the tests of, as globs; any file in the package when absent"`

	Needs string `json:"needs,omitzero" jsonschema:"the program the command starts, looked for on the PATH the command gets"`
	Bin   string `json:"bin,omitzero" jsonschema:"a folder of programs, such as node_modules/.bin, put on the PATH from the package and from each folder above it"`

	// Command is run by /bin/sh in the package's folder. {paths}, {run},
	// {fresh} and {cover} stand for what was asked, written as the fields
	// below say, and a word left empty is dropped. {tmp} is a folder made
	// for the run and removed after it.
	Command string `json:"command" jsonschema:"shell text with the placeholders {paths}, {run}, {fresh}, {cover} and {tmp}"`

	All      string `json:"all,omitzero" jsonschema:"what {paths} is for the whole package"`
	Folder   string `json:"folder,omitzero" jsonschema:"what {paths} is for a folder in the package, with {path} relative to the package; the whole package runs when absent"`
	File     string `json:"file,omitzero" jsonschema:"what {paths} is for a file, with {path} and {dir}, its folder; the whole package runs when absent"`
	FileRuns string `json:"file_runs,omitzero" jsonschema:"what file selects, where that is more than the file's tests"`
	Run      string `json:"run,omitzero" jsonschema:"what {run} is for tests selected by name, with {pattern}; the runner can't select by name when absent"`
	Fresh    string `json:"fresh,omitzero" jsonschema:"what {fresh} is when results must not come from a cache; the runner keeps none when absent"`

	Reader string `json:"reader,omitzero" jsonschema:"the format of the results: go-test-json, junit or tap; the run is answered with its exit code and the end of its output when absent"`
	Report string `json:"report,omitzero" jsonschema:"the file the command writes its results to; what it prints when absent"`

	Cover *Cover `json:"cover,omitzero" jsonschema:"how coverage is asked for; the runner has none when absent"`
}

// Cover is how a runner measures what its tests ran.
type Cover struct {
	Option  string   `json:"option" jsonschema:"what {cover} is when coverage is asked for"`
	Needs   []string `json:"needs,omitzero" jsonschema:"paths one of which must be there, in the package or a folder above it, for the runner to measure coverage"`
	Reader  string   `json:"reader" jsonschema:"the format of the profile: go-cover or lcov"`
	Profile string   `json:"profile" jsonschema:"the file the command writes the profile to"`
}

// Runners are the built-in rows, in the order they are tried: for a marker,
// the first row that serves a package runs it. The last row for package.json
// takes any test script as it is written, and has no reader.
var Runners = []Runner{
	{
		Name: "go", Marker: "go.mod", Files: []string{"*.go"}, Needs: "go",
		Command: "go test -json {fresh} {cover} {run} {paths}",
		All:     "./...", Folder: "./{path}/...", File: "./{dir}", FileRuns: "the package in its folder",
		Run: "-run {pattern}", Fresh: "-count=1",
		Reader: "go-test-json",
		Cover:  &Cover{Option: "-coverprofile={tmp}/cover.out", Reader: "go-cover", Profile: "{tmp}/cover.out"},
	},
	{
		Name: "vitest", Marker: "package.json", Field: "/scripts/test", Matches: `vitest(?: --run| run)?`,
		Needs: "vitest", Bin: "node_modules/.bin",
		Command: "vitest --run --reporter=junit --outputFile={tmp}/junit.xml {cover} {run} {paths}",
		Folder:  "{path}/", File: "{path}",
		Run:    "-t {pattern}",
		Reader: "junit", Report: "{tmp}/junit.xml",
		Cover: &Cover{
			Option:  "--coverage.enabled --coverage.reporter=lcovonly --coverage.reportsDirectory={tmp}/coverage",
			Needs:   []string{"node_modules/@vitest/coverage-v8", "node_modules/@vitest/coverage-istanbul"},
			Reader:  "lcov",
			Profile: "{tmp}/coverage/lcov.info",
		},
	},
	{
		Name: "bun", Marker: "package.json", Field: "/scripts/test", Matches: `bun test(?P<files>(?: \.{0,2}/[\w./@*-]*)*)`,
		Needs:   "bun",
		Command: "bun test --reporter=junit --reporter-outfile={tmp}/junit.xml {cover} {run} {paths}",
		All:     "{files}", Folder: "./{path}/", File: "./{path}",
		Run:    "-t {pattern}",
		Reader: "junit", Report: "{tmp}/junit.xml",
		Cover: &Cover{Option: "--coverage --coverage-reporter=lcov --coverage-dir={tmp}/coverage", Reader: "lcov", Profile: "{tmp}/coverage/lcov.info"},
	},
	{
		Name: "node", Marker: "package.json", Field: "/scripts/test", Matches: `node --test(?P<files>(?: (?:[\w./@*-]+|'[\w./@* -]+'))*)`,
		Needs:   "node",
		Command: "node --test --test-reporter=tap --test-reporter-destination={tmp}/report.tap {cover} {run} {paths}",
		All:     "{files}", File: "{path}",
		Run:    "--test-name-pattern={pattern}",
		Reader: "tap", Report: "{tmp}/report.tap",
		Cover: &Cover{Option: "--experimental-test-coverage --test-reporter=lcov --test-reporter-destination={tmp}/lcov.info", Reader: "lcov", Profile: "{tmp}/lcov.info"},
	},
	{
		Name: "script", Marker: "package.json", Field: "/scripts/test", Matches: `(?s)(?P<script>.*\S.*)`,
		Bin:     "node_modules/.bin",
		Command: "{script}",
	},
}

// serves says whether the row serves the package in dir, and what the groups
// of Matches read from its marker.
func (r *Runner) serves(dir string) (read map[string]string, ok bool) {
	marker, err := os.ReadFile(filepath.Join(dir, r.Marker)) //nolint:gosec // G304: the marker is a file of a folder the caller asked about.
	if err != nil {
		return nil, false
	}
	// What must match is the text at Field, or any line of a marker that is
	// not read as JSON.
	texts := lines(string(marker))
	if r.Field != "" {
		var at any
		if json.Unmarshal(marker, &at) != nil {
			return nil, false
		}
		for name := range strings.SplitSeq(strings.TrimPrefix(r.Field, "/"), "/") {
			inside, _ := at.(map[string]any)
			at = inside[strings.NewReplacer("~1", "/", "~0", "~").Replace(name)]
		}
		text, isText := at.(string)
		if !isText {
			return nil, false
		}
		texts = []string{text}
	}
	matches := regexp.MustCompile(`^(?:` + r.Matches + `)$`)
	for _, text := range texts {
		found := matches.FindStringSubmatch(text)
		if found == nil {
			continue
		}
		read = map[string]string{}
		for i, name := range matches.SubexpNames() {
			if name != "" {
				read["{"+name+"}"] = strings.TrimSpace(found[i])
			}
		}
		return read, true
	}
	return nil, r.Field == "" && r.Matches == ""
}

// takes says whether the row runs the tests of a file with this name.
func (r *Runner) takes(file string) bool {
	return len(r.Files) == 0 || slices.ContainsFunc(r.Files, func(glob string) bool {
		matched, _ := path.Match(glob, filepath.Base(file))
		return matched
	})
}

// unit is one run: a row, the package it serves, and what of it was asked.
type unit struct {
	row  *Runner
	dir  string
	read map[string]string
	// whole says the package was asked for. Otherwise asked has the files and
	// folders in it that were.
	whole bool
	asked []asked
}

type asked struct {
	path string
	file bool
}

// written is a unit's command as the row writes it for what was asked.
type written struct {
	// command keeps {tmp} as it is, so the same run reads the same each time.
	command string
	// paths is what {paths} became.
	paths string
	wider []Wider
}

var plain = regexp.MustCompile(`^[\w@%+=:,./-]+$`)

// quote writes text as one word of shell text.
func quote(text string) string {
	if plain.MatchString(text) {
		return text
	}
	return "'" + strings.ReplaceAll(text, "'", `'\''`) + "'"
}

// write writes the unit's command. shown names a path as the answer does.
func (u *unit) write(p runParams, shown func(string) string) written {
	var (
		w     written
		words []string
		whole = u.whole
	)
	for _, a := range u.asked {
		if u.whole {
			break
		}
		rel, _ := filepath.Rel(u.dir, a.path)
		rel = filepath.ToSlash(rel)
		form, ran := u.row.Folder, ""
		if a.file {
			form, ran = u.row.File, u.row.FileRuns
		}
		if form == "" {
			whole = true
			w.wider = append(w.wider, Wider{Path: shown(a.path), Ran: "the whole package"})
			continue
		}
		if ran != "" {
			w.wider = append(w.wider, Wider{Path: shown(a.path), Ran: ran})
		}
		word := quote(strings.NewReplacer("{path}", rel, "{dir}", path.Dir(rel)).Replace(form))
		if !slices.Contains(words, word) {
			words = append(words, word)
		}
	}
	var read []string
	for name, text := range u.read {
		read = append(read, name, text)
	}
	w.paths = strings.Join(words, " ")
	if whole {
		w.paths = strings.NewReplacer(read...).Replace(u.row.All)
	}

	fill := slices.Concat(read, []string{"{paths}", w.paths})
	if p.Run != "" {
		fill = append(fill, "{run}", strings.ReplaceAll(u.row.Run, "{pattern}", quote(p.Run)))
	}
	if p.Fresh {
		fill = append(fill, "{fresh}", u.row.Fresh)
	}
	if p.Cover {
		fill = append(fill, "{cover}", u.row.Cover.Option)
	}
	filled := strings.NewReplacer(append(fill, "{run}", "", "{fresh}", "", "{cover}", "")...)
	var command []string
	for word := range strings.SplitSeq(u.row.Command, " ") {
		if word = filled.Replace(word); word != "" {
			command = append(command, word)
		}
	}
	w.command = strings.Join(command, " ")
	return w
}

// path is the PATH the unit's command gets: the row's folder of programs in
// the package and in each folder above it up to the answer's, then base.
func (u *unit) path(folder, base string) string {
	var dirs []string
	for dir := u.dir; u.row.Bin != ""; dir = filepath.Dir(dir) {
		if info, err := os.Stat(filepath.Join(dir, u.row.Bin)); err == nil && info.IsDir() {
			dirs = append(dirs, filepath.Join(dir, u.row.Bin))
		}
		if dir == folder || dir == filepath.Dir(dir) {
			break
		}
	}
	return strings.Join(append(dirs, base), string(os.PathListSeparator))
}

// measures says whether one of what the row's coverage needs is there, in
// the package or a folder above it.
func (u *unit) measures(folder string) bool {
	if len(u.row.Cover.Needs) == 0 {
		return true
	}
	for dir := u.dir; ; dir = filepath.Dir(dir) {
		for _, need := range u.row.Cover.Needs {
			if _, err := os.Stat(filepath.Join(dir, need)); err == nil {
				return true
			}
		}
		if dir == folder || dir == filepath.Dir(dir) {
			return false
		}
	}
}
