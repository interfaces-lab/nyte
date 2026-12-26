package tests

import (
	"encoding/json/v2"
	"os"
	"path"
	"path/filepath"
	"regexp"
	"slices"
	"strconv"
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
	// {fresh}, {cover} and {profile} stand for what was asked, written as
	// the fields below say, and a word left empty is dropped. {tmp} is a
	// folder made for the run and removed after it.
	Command string `json:"command" jsonschema:"shell text with the placeholders {paths}, {run}, {fresh}, {cover}, {profile} and {tmp}"`

	All      string `json:"all,omitzero" jsonschema:"what {paths} is for the whole package"`
	Folder   string `json:"folder,omitzero" jsonschema:"what {paths} is for a folder in the package, with {path} relative to the package; the whole package runs when absent"`
	File     string `json:"file,omitzero" jsonschema:"what {paths} is for a file, with {path} and {dir}, its folder; the whole package runs when absent"`
	FileRuns string `json:"file_runs,omitzero" jsonschema:"what file selects, where that is more than the file's tests"`
	Run      string `json:"run,omitzero" jsonschema:"what {run} is for tests selected by name, with {pattern}; the runner can't select by name when absent"`
	Fresh    string `json:"fresh,omitzero" jsonschema:"what {fresh} is when results must not come from a cache; the runner keeps none when absent"`

	Reader string `json:"reader,omitzero" jsonschema:"the format of the results: go-test-json, junit or tap; the run is answered with its exit code and the end of its output when absent"`
	Report string `json:"report,omitzero" jsonschema:"the file the command writes its results to; what it prints when absent"`

	Finds   *Finds   `json:"finds,omitzero" jsonschema:"how the tests of a file are found without running it; when absent, as the built-in row of the same name finds them, and there is no other way"`
	Cover   *Cover   `json:"cover,omitzero" jsonschema:"how coverage is asked for; the runner has none when absent"`
	Profile *Profile `json:"profile,omitzero" jsonschema:"how a profile of the tests is captured; the runner captures none when absent"`
	// Unprofiled says why, for a runner that could be made to write a
	// profile and whose profile would mislead.
	Unprofiled string `json:"unprofiled,omitzero" jsonschema:"why the row captures no profile, where that is a choice"`
}

// Cover is how a runner measures what its tests ran.
type Cover struct {
	Option  string   `json:"option" jsonschema:"what {cover} is when coverage is asked for"`
	Needs   []string `json:"needs,omitzero" jsonschema:"paths one of which must be there, in the package or a folder above it, for the runner to measure coverage"`
	Reader  string   `json:"reader" jsonschema:"the format of the profile: go-cover or lcov"`
	Profile string   `json:"profile" jsonschema:"the file the command writes the profile to"`
}

// Profile is how a runner captures where its tests spend time or memory.
type Profile struct {
	Kinds  []Captures `json:"kinds" jsonschema:"the kinds of profile the runner captures, the one captured when none is asked for first"`
	Out    string     `json:"out" jsonschema:"the file the command writes the profile to, or a folder it writes one into for each of its processes"`
	Reader string     `json:"reader" jsonschema:"the format of the profile: pprof or cpuprofile"`
	Bench  string     `json:"bench,omitzero" jsonschema:"what is added to {profile} for benchmarks selected by name, with {pattern}; the runner has none when absent"`
	Long   string     `json:"long,omitzero" jsonschema:"what is added to {profile} to run each benchmark for longer, with {seconds}"`
	Alone  string     `json:"alone,omitzero" jsonschema:"what {run} is when benchmarks are asked for and no tests"`
	// A runner that profiles one package at a time, as go test does, names
	// the files that make a folder one, and how that folder is written.
	Tests []string `json:"tests,omitzero" jsonschema:"the names of the files that hold tests, as globs: a profile is captured of the one folder that holds some"`
	One   string   `json:"one,omitzero" jsonschema:"what {paths} is for that folder, with {path} relative to the package"`
	Own   string   `json:"own,omitzero" jsonschema:"what {paths} is when that folder is the package's own"`
}

// Captures is one kind of profile and the option that captures it.
type Captures struct {
	Kind   string `json:"kind" jsonschema:"cpu, heap, block or mutex"`
	Option string `json:"option" jsonschema:"what {profile} is for the kind"`
}

// Runners are the built-in rows, in the order they are tried: for a marker,
// the first row that serves a package runs it. The last row for package.json
// takes any test script as it is written, and has no reader.
var Runners = []Runner{
	{
		Name: "go", Marker: "go.mod", Files: []string{"*.go"}, Needs: "go",
		Command: "go test -json {fresh} {cover} {profile} {run} {paths}",
		All:     "./...", Folder: "./{path}/...", File: "./{dir}", FileRuns: "the package in its folder",
		Run: "-run {pattern}", Fresh: "-count=1",
		Reader: "go-test-json",
		Finds: &Finds{
			Files: []string{"*_test.go"}, Spans: goSpans, One: "^{name}$",
			Test: `(?m)^func (?P<name>(?:Test|Fuzz|Example)(?:[_\p{Lu}\p{Lt}\p{Lm}\p{Lo}\p{N}][_\p{L}\p{N}]*)?)\((?:\w+ \*testing\.[TF])?\)`,
		},
		Cover: &Cover{Option: "-coverprofile={tmp}/cover.out", Reader: "go-cover", Profile: "{tmp}/cover.out"},
		// go test keeps the test binary beside a profile, in the folder it
		// runs in unless it is told where.
		Profile: &Profile{
			Kinds: []Captures{
				{Kind: "cpu", Option: "-o {tmp}/test -cpuprofile={tmp}/profile.pprof"},
				{Kind: "heap", Option: "-o {tmp}/test -memprofile={tmp}/profile.pprof"},
				{Kind: "block", Option: "-o {tmp}/test -blockprofile={tmp}/profile.pprof"},
				{Kind: "mutex", Option: "-o {tmp}/test -mutexprofile={tmp}/profile.pprof"},
			},
			Out: "{tmp}/profile.pprof", Reader: "pprof",
			Bench: "-bench {pattern}", Long: "-benchtime={seconds}s", Alone: "-run '^$'",
			Tests: []string{"*_test.go"}, One: "./{path}", Own: ".",
		},
	},
	{
		Name: "vitest", Marker: "package.json", Field: "/scripts/test", Matches: `vitest(?: --run| run)?`,
		Needs: "vitest", Bin: "node_modules/.bin",
		Command: "vitest --run --reporter=junit --outputFile={tmp}/junit.xml {cover} {run} {paths}",
		Folder:  "{path}/", File: "{path}",
		Run: "-t {pattern}",
		Finds: &Finds{
			// vitest had a space between the names until version 5.
			Files: []string{"*.test.*", "*.spec.*"}, Spans: scriptSpans, One: "^{name}$", Between: "(?: > | )",
			Test:  scriptCall("test|it", "only|skip|todo|concurrent|sequential|shuffle|fails|skipIf|runIf"),
			Group: scriptCall("describe|suite", "only|skip|todo|concurrent|sequential|shuffle|fails|skipIf|runIf"),
		},
		Reader: "junit", Report: "{tmp}/junit.xml",
		Cover: &Cover{
			Option:  "--coverage.enabled --coverage.reporter=lcovonly --coverage.reportsDirectory={tmp}/coverage",
			Needs:   []string{"node_modules/@vitest/coverage-v8", "node_modules/@vitest/coverage-istanbul"},
			Reader:  "lcov",
			Profile: "{tmp}/coverage/lcov.info",
		},
		// vitest --execArgv=--cpu-prof writes a .cpuprofile, with the lines
		// of the code vite made of each file.
		Unprofiled: "it runs each file as vite rewrites it, so a profile's lines would not be the file's",
	},
	{
		Name: "bun", Marker: "package.json", Field: "/scripts/test", Matches: `bun test(?P<files>(?: \.{0,2}/[\w./@*-]*)*)`,
		Needs:   "bun",
		Command: "bun test --reporter=junit --reporter-outfile={tmp}/junit.xml {cover} {profile} {run} {paths}",
		All:     "{files}", Folder: "./{path}/", File: "./{path}",
		Run: "-t {pattern}",
		Finds: &Finds{
			Files: []string{"*.test.*", "*_test.*", "*.spec.*", "*_spec.*"}, Spans: scriptSpans, One: "^{name}$",
			Test:  scriptCall("test|it", "only|skip|todo|concurrent|serial|failing|if|skipIf|todoIf"),
			Group: scriptCall("describe", "only|skip|todo|concurrent|serial|failing|if|skipIf|todoIf"),
		},
		Reader: "junit", Report: "{tmp}/junit.xml",
		Cover: &Cover{Option: "--coverage --coverage-reporter=lcov --coverage-dir={tmp}/coverage", Reader: "lcov", Profile: "{tmp}/coverage/lcov.info"},
		Profile: &Profile{
			Kinds: []Captures{{Kind: "cpu", Option: "--cpu-prof --cpu-prof-dir={tmp}/profiles"}},
			Out:   "{tmp}/profiles", Reader: "cpuprofile",
		},
	},
	{
		Name: "node", Marker: "package.json", Field: "/scripts/test", Matches: `node --test(?P<files>(?: (?:[\w./@*-]+|'[\w./@* -]+'))*)`,
		Needs:   "node",
		Command: "node --test --test-reporter=tap --test-reporter-destination={tmp}/report.tap {cover} {profile} {run} {paths}",
		All:     "{files}", File: "{path}",
		Run: "--test-name-pattern={pattern}",
		Finds: &Finds{
			Files: []string{"*.test.*", "*-test.*", "*_test.*", "test-*.*", "test.*"}, Spans: scriptSpans, One: "^{name}$", Own: true,
			Test:  scriptCall("test|it", "only|skip|todo|expectFailure"),
			Group: scriptCall("describe|suite", "only|skip|todo|expectFailure"),
		},
		Reader: "tap", Report: "{tmp}/report.tap",
		Cover: &Cover{Option: "--experimental-test-coverage --test-reporter=lcov --test-reporter-destination={tmp}/lcov.info", Reader: "lcov", Profile: "{tmp}/lcov.info"},
		Profile: &Profile{
			Kinds: []Captures{{Kind: "cpu", Option: "--cpu-prof --cpu-prof-dir={tmp}/profiles"}},
			Out:   "{tmp}/profiles", Reader: "cpuprofile",
		},
	},
	{
		Name: "script", Marker: "package.json", Field: "/scripts/test", Matches: `(?s)(?P<script>.*\S.*)`,
		Bin:     "node_modules/.bin",
		Command: "{script}",
	},
}

// Serves says whether the row serves the package in dir, and what the groups
// of Matches read from its marker, each by its placeholder.
func (r *Runner) Serves(dir string) (read map[string]string, ok bool) {
	texts, unread := r.says(dir)
	if unread != "" || r.Field != "" && texts == nil {
		return nil, false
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

// says is what the marker in dir has for the row's Matches to match: the
// text at Field, none when nothing is there, or each line of a marker that is
// not read as JSON. unread is why it can't be known.
func (r *Runner) says(dir string) (texts []string, unread string) {
	marker, err := os.ReadFile(filepath.Join(dir, r.Marker)) //nolint:gosec // G304: the marker is a file of a folder the caller asked about.
	if err != nil {
		return nil, "its " + r.Marker + " can't be read"
	}
	if r.Field == "" {
		return lines(string(marker)), ""
	}
	var at any
	if json.Unmarshal(marker, &at) != nil {
		return nil, "its " + r.Marker + " can't be read as JSON"
	}
	for name := range strings.SplitSeq(strings.TrimPrefix(r.Field, "/"), "/") {
		inside, _ := at.(map[string]any)
		at = inside[strings.NewReplacer("~1", "/", "~0", "~").Replace(name)]
	}
	switch text, isText := at.(string); {
	case at == nil:
		return nil, ""
	case !isText:
		return nil, "its " + r.Marker + " has tests at " + r.Field + " that are not written as text, and no runner's row reads them"
	default:
		return []string{text}, ""
	}
}

// passes is why a package the row does not serve may have tests all the
// same: its marker can't be read, or has something at Field. It is empty for
// one that declares none there.
func (r *Runner) passes(dir string) string {
	texts, unread := r.says(dir)
	if unread == "" && r.Field != "" && len(texts) > 0 && strings.TrimSpace(texts[0]) != "" {
		return "its " + r.Marker + " has tests at " + r.Field + " that no runner's row matches"
	}
	return unread
}

// takes says whether the row runs the tests of a file with this name.
func (r *Runner) takes(file string) bool {
	return len(r.Files) == 0 || slices.ContainsFunc(r.Files, func(glob string) bool {
		matched, _ := path.Match(glob, filepath.Base(file))
		return matched
	})
}

// fits says how surely a path is this row's among others that would take it:
// a file named as its tests are, a file of a kind it names, or any path.
func (r *Runner) fits(what asked) int {
	switch finds := r.finds(); {
	case !what.file:
		return 0
	case finds != nil && finds.holds(what.path):
		return 2
	case len(r.Files) > 0:
		return 1
	}
	return 0
}

// spoken is the row's name in a sentence. The last row stands for whatever a
// package's own test script runs.
func (r *Runner) spoken() string {
	if r.Name == "script" {
		return "its test script"
	}
	return r.Name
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
	// trusts is set for a row the folder declares, as in Declared.
	trusts func(dir string) bool
}

type asked struct {
	path string
	file bool
}

// wants is what a command is asked for beyond its paths.
type wants struct {
	run   string
	fresh bool
	cover bool
	// profile is the option that captures a profile, when one is asked for,
	// bench the benchmarks it is of, and seconds how long each runs for when
	// that is asked. one is the folder that is profiled, for a row that
	// profiles one at a time.
	profile, bench, one string
	seconds             int
}

// written is a unit's command as the row writes it for what was asked.
type written struct {
	// command keeps {tmp} as it is, so the same run reads the same each time.
	command string
	// paths is what {paths} became.
	paths string
	wider []Wider
	// named says tests were selected by name.
	named bool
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
func (u *unit) write(asks wants, shown func(string) string) written {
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
	if asks.one != "" {
		rel, _ := filepath.Rel(u.dir, asks.one)
		w.paths, w.wider = quote(strings.ReplaceAll(u.row.Profile.One, "{path}", filepath.ToSlash(rel))), nil
		if asks.one == u.dir {
			w.paths = u.row.Profile.Own
		}
	}

	fill := slices.Concat(read, []string{"{paths}", w.paths})
	w.named = asks.run != ""
	if w.named {
		fill = append(fill, "{run}", strings.ReplaceAll(u.row.Run, "{pattern}", quote(asks.run)))
	}
	if asks.fresh {
		fill = append(fill, "{fresh}", u.row.Fresh)
	}
	if asks.cover {
		fill = append(fill, "{cover}", u.row.Cover.Option)
	}
	if asks.bench != "" {
		benched := asks.profile + " " + strings.ReplaceAll(u.row.Profile.Bench, "{pattern}", quote(asks.bench))
		if asks.seconds > 0 {
			benched += " " + strings.ReplaceAll(u.row.Profile.Long, "{seconds}", strconv.Itoa(asks.seconds))
		}
		fill = append(fill, "{profile}", benched, "{run}", u.row.Profile.Alone)
	}
	filled := strings.NewReplacer(append(fill, "{profile}", asks.profile, "{run}", "", "{fresh}", "", "{cover}", "")...)
	var command []string
	for word := range strings.SplitSeq(u.row.Command, " ") {
		// The spaces a row writes stay, since they may be in quotes.
		if written := filled.Replace(word); written != "" || word == "" {
			command = append(command, written)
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
		if info, err := os.Stat(filepath.Join(dir, u.row.Bin)); err == nil && info.IsDir() && (u.trusts == nil || dir == folder || u.trusts(dir)) {
			dirs = append(dirs, filepath.Join(dir, u.row.Bin))
		}
		if dir == folder || dir == filepath.Dir(dir) {
			break
		}
	}
	return strings.Join(append(dirs, base), string(os.PathListSeparator))
}

// adds is the command that adds a package for development with the manager
// whose lockfile is the nearest at or above the unit's folder.
func (u *unit) adds(folder string) string {
	for dir := u.dir; ; dir = filepath.Dir(dir) {
		for _, manager := range [][2]string{{"pnpm-lock.yaml", "pnpm add -D"}, {"yarn.lock", "yarn add -D"}, {"bun.lock", "bun add -d"}, {"bun.lockb", "bun add -d"}} {
			if _, err := os.Stat(filepath.Join(dir, manager[0])); err == nil {
				return manager[1]
			}
		}
		if dir == folder || dir == filepath.Dir(dir) {
			return "npm install -D"
		}
	}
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
