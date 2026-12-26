package tests

import (
	"bufio"
	"encoding/json/v2"
	"io"
	"io/fs"
	"path"
	"regexp"
	"slices"
	"strconv"
	"strings"
)

// goEvent is a line of go test -json: an event of a package or of one of its
// tests, or a line the compiler wrote for a package that didn't build.
type goEvent struct {
	Action      string
	Package     string
	ImportPath  string
	Test        string
	Output      string
	OutputType  string
	FailedBuild string
}

// goSteps are the events a test begins and ends with.
var goSteps = map[string]Outcome{"run": "", "pass": Passed, "skip": Skipped, "fail": Failed}

type goSaid struct{ text, kind string }

type goTest struct {
	name string
	said []goSaid
	// ended is pass, fail or skip, and empty while the test runs.
	ended string
	// groups says the test has subtests, and broke that one of them failed.
	groups, broke bool
}

type goPackage struct {
	name  string
	tests []*goTest
	said  []goSaid
	ended string
	// unbuilt says the package's tests were not built.
	unbuilt bool
}

var (
	goFrame   = regexp.MustCompile(`^\s*(?:=== |--- |PASS\b|FAIL\b|ok  \t|\?   \t|coverage: )`)
	goLogged  = regexp.MustCompile(`^\s*([^\s:]+\.go):(\d+): `)
	goBuilt   = regexp.MustCompile(`^([^\s:][^:]*):(\d+)(?::(\d+))?: (.*)$`)
	goTrace   = regexp.MustCompile(`^goroutine \d+ \[`)
	goCalled  = regexp.MustCompile(`^\t(.+):(\d+)(?: \+0x[0-9a-f]+)?$`)
	goBenched = regexp.MustCompile(`^Benchmark\S*\s+(\d+)\s+(\d.*/op.*)$`)
)

// readGoTest reads the events of go test -json. A test's message is what it
// logged, without the lines go frames a test with. Its place is where it
// first reported an error, else the first call of a panic's trace that is in
// the folder, else the first line it logged from. Of a trace it keeps the
// panic and the calls in the folder, since the rest is the runtime's and has
// addresses that differ from run to run.
func readGoTest(in io.Reader, src source) (report, error) {
	module := goModule(src)
	var (
		packages = map[string]*goPackage{}
		order    []*goPackage
		built    = map[string][]string{}
		builds   []string
		stray    []string
	)
	events := bufio.NewReader(in)
	for {
		line, err := events.ReadBytes('\n')
		var e goEvent
		switch {
		case len(line) == 0:
		case json.Unmarshal(line, &e) != nil:
			stray = append(stray, string(line))
		case e.Action == "build-output":
			if _, seen := built[e.ImportPath]; !seen {
				builds = append(builds, e.ImportPath)
			}
			built[e.ImportPath] = append(built[e.ImportPath], e.Output)
		case e.Package != "":
			p := packages[e.Package]
			if p == nil {
				p = &goPackage{name: e.Package}
				packages[e.Package], order = p, append(order, p)
			}
			p.take(e)
			if outcome, told := goSteps[e.Action]; told && e.Test != "" && src.tell != nil {
				src.tell(goFolder(module, e.Package), e.Test, outcome)
			}
		}
		if err != nil {
			break
		}
	}

	var r report
	for _, p := range order {
		suite := goFolder(module, p.name)
		failed := 0
		for _, t := range p.tests {
			if outer, _, nested := strings.CutLast(t.name, "/"); nested && t.ended == "" {
				p.named(outer).broke = true
			}
		}
		for _, t := range p.tests {
			// own is what the test wrote itself, without go's frames around it.
			own := slices.DeleteFunc(joined(t.said), func(s goSaid) bool { return s.kind == "frame" || goFrame.MatchString(s.text) })
			outcome := map[string]Outcome{"pass": Passed, "skip": Skipped, "fail": Failed, "": Failed}[t.ended]
			// go test ends a benchmark with a line of its result, and with
			// no event.
			var result []string
			for _, said := range own {
				if found := goBenched.FindStringSubmatch(strings.TrimSpace(said.text)); found != nil && t.ended == "" {
					result = found
				}
			}
			switch {
			case t.ended == "" && p.ended == "":
				if !t.groups {
					r.running = append(r.running, t.name)
				}
				continue
			case result != nil:
				runs, _ := strconv.ParseInt(result[1], 10, 64)
				r.benchmarks = append(r.benchmarks, benched{suite: suite, name: t.name, runs: runs, each: strings.Join(strings.Fields(result[2]), " ")})
				continue
			case t.ended == "" && p.ended != "fail":
				continue
			case t.groups && (outcome != Failed || t.broke && len(own) == 0):
				continue
			}
			r.tests = append(r.tests, tested{suite: suite, name: t.name, outcome: outcome})
			if outcome == Failed {
				failed++
				f := goFailed(src, suite, t.name, own)
				if t.ended == "" && len(f.message) == 0 {
					// go test says nothing of a test whose code ends the process.
					f.message = []string{"the process ended while the test ran, as os.Exit ends it"}
				}
				r.failures = append(r.failures, f)
			}
		}
		said := slices.DeleteFunc(joined(p.said), func(s goSaid) bool { return s.kind == "frame" || goFrame.MatchString(s.text) })
		switch {
		case p.unbuilt, p.ended != "fail", failed > 0:
		case len(said) == 0:
			r.failures = append(r.failures, failure{kind: Ran, suite: suite, file: suite, message: []string{"the package failed, and no test in it did"}})
		default:
			r.failures = append(r.failures, goFailed(src, suite, "", said))
			r.failures[len(r.failures)-1].kind = Ran
		}
		if slices.ContainsFunc(p.said, func(s goSaid) bool { return strings.Contains(s.text, "\t(cached)") }) {
			r.cached = append(r.cached, suite)
		}
		// A test binary writes its coverage as it exits, which one that a
		// panic or a timeout ends does not get to.
		if p.ended == "fail" && !slices.ContainsFunc(p.said, func(s goSaid) bool { return strings.HasPrefix(s.text, "coverage: ") }) {
			r.unmeasured = append(r.unmeasured, suite)
		}
	}

	// A package that didn't build is written once for itself and once for its
	// tests, with the same lines. A go that writes the compiler's lines as
	// they are, outside the events, has them in stray.
	builds, built[""] = append(builds, ""), stray
	seen := map[string]bool{}
	for _, name := range builds {
		pkg, _, _ := strings.Cut(name, " [")
		suite := goFolder(module, pkg)
		var rows []failure
		for _, line := range lines(strings.Join(built[name], "")) {
			at := goBuilt.FindStringSubmatch(line)
			last := len(rows) - 1
			switch {
			case strings.HasPrefix(line, "#"), at == nil && name == "":
			case at != nil:
				row := failure{kind: Build, suite: suite, file: src.local(at[1]), message: []string{at[4]}}
				row.line, _ = strconv.Atoi(at[2])
				row.column, _ = strconv.Atoi(at[3])
				rows = append(rows, row)
			case last >= 0 && (rows[last].line == 0 || strings.TrimLeft(line, " \t") != line):
				rows[last].message = append(rows[last].message, line)
			case suite == "":
				// What the compiler wrote without a place is one row, and
				// names the package when that is outside the module.
				rows = append(rows, failure{kind: Build, message: []string{pkg + ": " + line}})
			default:
				rows = append(rows, failure{kind: Build, suite: suite, file: suite, message: []string{line}})
			}
		}
		for _, row := range rows {
			if key := row.file + ":" + strconv.Itoa(row.line) + ":" + strconv.Itoa(row.column) + ":" + strings.Join(row.message, "\n"); !seen[key] {
				seen[key] = true
				r.failures = append(r.failures, row)
			}
		}
	}
	return r, nil
}

// joined is what was said with a line that came in pieces as one. go test
// sends a line longer than 4096 bytes in pieces, and a benchmark's in two when
// it read the name before the result was written, which a busy machine makes
// likely. A piece has no kind, and what go frames a test with is none.
func joined(said []goSaid) []goSaid {
	whole := make([]goSaid, 0, len(said))
	for i := 0; i < len(said); {
		end := i + 1
		for end < len(said) && !strings.HasSuffix(said[end-1].text, "\n") && said[end].kind == "" && !goFrame.MatchString(said[end].text) {
			end++
		}
		var text strings.Builder
		for _, piece := range said[i:end] {
			_, _ = text.WriteString(piece.text)
		}
		whole = append(whole, goSaid{text.String(), said[i].kind})
		i = end
	}
	return whole
}

func (p *goPackage) take(e goEvent) {
	if e.Test == "" {
		switch e.Action {
		case "output":
			p.said = append(p.said, goSaid{e.Output, e.OutputType})
			p.unbuilt = p.unbuilt || strings.Contains(e.Output, "[build failed]")
		case "pass", "fail", "skip":
			p.ended, p.unbuilt = e.Action, p.unbuilt || e.FailedBuild != ""
		}
		return
	}
	t := p.named(e.Test)
	outer, _, nested := strings.CutLast(e.Test, "/")
	switch e.Action {
	case "run":
		if nested {
			p.named(outer).groups = true
		}
	case "output":
		t.said = append(t.said, goSaid{e.Output, e.OutputType})
	case "pass", "skip":
		t.ended = e.Action
	case "fail":
		t.ended = e.Action
		if nested {
			p.named(outer).broke = true
		}
	}
}

func (p *goPackage) named(name string) *goTest {
	for _, t := range p.tests {
		if t.name == name {
			return t
		}
	}
	p.tests = append(p.tests, &goTest{name: name})
	return p.tests[len(p.tests)-1]
}

// goFailed is the row of a test that failed, or of a package that did
// outside its tests, from what it wrote.
func goFailed(src source, suite, name string, said []goSaid) failure {
	f := failure{kind: Test, suite: suite, name: name, file: suite}
	at := -1
	for _, s := range said {
		for line := range strings.SplitSeq(strings.TrimSuffix(s.text, "\n"), "\n") {
			line = strings.TrimPrefix(line, "    ")
			if at < 0 && s.kind == "error" && goLogged.MatchString(line) {
				at = len(f.message)
			}
			f.message = append(f.message, line)
		}
	}

	place := func(at int) {
		logged := goLogged.FindStringSubmatch(f.message[at])
		f.file = path.Join(suite, logged[1])
		f.line, _ = strconv.Atoi(logged[2])
		f.message[at] = f.message[at][len(logged[0]):]
	}
	if at >= 0 {
		place(at)
		f.says = f.message[at]
	}

	var calls []string
	trace := slices.IndexFunc(f.message, goTrace.MatchString)
	panicked := slices.IndexFunc(f.message, func(line string) bool {
		return strings.HasPrefix(line, "panic: ") || strings.HasPrefix(line, "fatal error: ")
	})
	if panicked >= 0 {
		f.says = f.message[panicked]
	}
	if panicked >= 0 && trace >= 0 {
		for i, line := range f.message[trace:] {
			called := goCalled.FindStringSubmatch(line)
			if len(called) == 0 || !src.has(src.local(called[1])) {
				continue
			}
			function, _, _ := strings.CutLast(f.message[trace+i-1], "(")
			calls = append(calls, src.local(called[1])+":"+called[2]+" "+function)
		}
	}
	if len(calls) > 0 && !src.whole {
		kept := slices.DeleteFunc(slices.Clone(f.message[:trace]), func(line string) bool {
			return strings.TrimSpace(line) == "" || strings.HasPrefix(line, "[signal ")
		})
		f.left = len(f.message) - len(kept) - len(calls)
		f.message = slices.Concat(kept, calls)
	}

	switch first := slices.IndexFunc(f.message, goLogged.MatchString); {
	case at >= 0:
	case len(calls) > 0:
		f.file, f.line, f.column, _ = src.place(calls[0])
	case first >= 0:
		place(first)
	case name != "" && suite != "":
		f.declared(src)
	}
	return f
}

// declared places a failure that wrote no place where its test is declared.
func (f *failure) declared(src source) {
	name, _, _ := strings.Cut(f.name, "/")
	files, _ := fs.Glob(src.files, path.Join(f.suite, "*_test.go"))
	for _, file := range files {
		text, _ := fs.ReadFile(src.files, file)
		for _, test := range (&Runner{Name: "go"}).finds().find(string(text)) {
			if len(test.names) == 1 && test.names[0] == name {
				f.file, f.line = file, test.line
				return
			}
		}
	}
}

// goModule reads the module's path from the go.mod of the source's folder.
func goModule(src source) string {
	mod, _ := fs.ReadFile(src.files, "go.mod")
	for _, line := range lines(string(mod)) {
		if fields := strings.Fields(line); len(fields) > 1 && fields[0] == "module" {
			return strings.Trim(fields[1], `"`)
		}
	}
	return ""
}

// goFolder is the folder of a package, relative to its module's, and empty
// for a package outside the module.
func goFolder(module, pkg string) string {
	rel, _ := strings.CutPrefix(pkg, module+"/")
	switch {
	case module == "", rel == pkg && pkg != module:
		return ""
	case pkg == module:
		return "."
	}
	return rel
}
