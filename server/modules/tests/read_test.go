package tests

import (
	"fmt"
	"os"
	"slices"
	"strings"
	"testing"
	"testing/fstest"
)

// captured reads a file a runner really wrote, kept in testdata with the
// folder it ran in renamed /scratch.
func captured(t *testing.T, name string) *os.File {
	t.Helper()
	file, err := os.Open("testdata/" + name)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = file.Close() })
	return file
}

func in(dir string, files ...string) source {
	held := fstest.MapFS{}
	for _, file := range files {
		name, text, _ := strings.Cut(file, "=")
		held[name] = &fstest.MapFile{Data: []byte(text)}
	}
	return source{dir: dir, files: held}
}

func (r report) rows() []string {
	var rows []string
	for _, f := range r.failures {
		rows = append(rows, fmt.Sprintf("%s %s:%d:%d [%s] %s | %s | +%d", f.kind, f.file, f.line, f.column, f.suite, f.name, strings.Join(f.message, "\n"), f.left))
	}
	return rows
}

func (r report) ended(outcome Outcome) []string {
	var names []string
	for _, t := range r.tests {
		if t.outcome == outcome {
			names = append(names, t.suite+" "+t.name)
		}
	}
	slices.Sort(names)
	return names
}

func differ(t *testing.T, what string, got, want []string) {
	t.Helper()
	if !slices.Equal(got, want) {
		t.Errorf("%s:\n%s\nwant\n%s", what, strings.Join(got, "\n"), strings.Join(want, "\n"))
	}
}

func TestGoTestEventsAreReadAsFailuresWithWhereTheyWereReported(t *testing.T) {
	t.Parallel()
	src := in("/scratch/fail", "go.mod=module example.com/fail\n", "a.go=", "a_test.go=", "sub/s_test.go=")
	r, err := readGoTest(captured(t, "go-fail.jsonl"), src)
	if err != nil {
		t.Fatal(err)
	}

	differ(t, "the failures", r.rows(), []string{
		"test a_test.go:7:0 [.] TestAdd | Add(1, 2) = -1, want 3\na_test.go:9: a line logged after | +0",
		"test a_test.go:21:0 [.] TestTable/two | Add(1, 1) = 0\n    want 2 | +0",
		"test a.go:5:0 [.] TestPanics | panic: runtime error: invalid memory address or nil pointer dereference [recovered, repanicked]\na.go:5 example.com/fail.Deref\na_test.go:28 example.com/fail.TestPanics | +15",
	})
	// TestTable only groups its two cases, so it is neither a pass nor a
	// failure of its own.
	differ(t, "the tests that passed", r.ended(Passed), []string{". TestOK", ". TestTable/zero", "sub TestOne"})
	differ(t, "the tests that failed", r.ended(Failed), []string{". TestAdd", ". TestPanics", ". TestTable/two"})

	src.whole = true
	whole, err := readGoTest(captured(t, "go-fail.jsonl"), src)
	if err != nil {
		t.Fatal(err)
	}
	if said := whole.failures[2].message; len(said) != 18 || whole.failures[2].left != 0 || whole.failures[2].file != "a.go" {
		t.Errorf("all of what the panic wrote is %d lines with %d left out, at %s; want its 18 lines, placed as before", len(said), whole.failures[2].left, whole.failures[2].file)
	}
}

func TestGoTestEventsOfPackagesThatDidNotBuildAreReadAsOneRowForEachError(t *testing.T) {
	t.Parallel()
	src := in("/scratch/nobuild", "go.mod=module example.com/nobuild\n")
	r, err := readGoTest(captured(t, "go-nobuild.jsonl"), src)
	if err != nil {
		t.Fatal(err)
	}

	// The package deep/er is written for itself and for its tests, and the
	// package uses fails for it: its one error is one row.
	differ(t, "the failures", r.rows(), []string{
		`build deep/er/e.go:3:23 [deep/er]  | cannot use "s" (untyped string constant) as int value in return statement | +0`,
		"build a.go:3:37 [.]  | undefined: missing | +0",
		"build a_test.go:6:17 [.]  | cannot use Add(1, 2) (value of type int) as string value in variable declaration | +0",
		`build vet/v_test.go:8:40 [vet]  | fmt.Printf format %d has arg "x" of wrong type string | +0`,
	})
	differ(t, "the tests that passed", r.ended(Passed), []string{"ok TestFine"})
	differ(t, "the suites from the cache", r.cached, []string{"ok"})
}

func TestGoTestEventsOfATimeoutAndOfAPackageThatExitsAreRead(t *testing.T) {
	t.Parallel()
	src := in("/scratch/odd", "go.mod=module example.com/odd\n", "hang/h_test.go=")
	r, err := readGoTest(captured(t, "go-odd.jsonl"), src)
	if err != nil {
		t.Fatal(err)
	}

	differ(t, "the failures", r.rows(), []string{
		"run exits:0:0 [exits]  | setup failed: no database | +0",
		"test hang/h_test.go:12:0 [hang] TestHang | h_test.go:11: about to wait\npanic: test timed out after 1s\n\trunning tests:\n\t\tTestHang (1s)\nhang/h_test.go:12 example.com/odd/hang.TestHang | +29",
	})
	differ(t, "the tests that passed", r.ended(Passed), []string{"hang TestQuick"})
}

func TestGoTestEventsThatStopMidwayNameTheTestsThatWereRunning(t *testing.T) {
	t.Parallel()
	whole, err := os.ReadFile("testdata/go-odd.jsonl")
	if err != nil {
		t.Fatal(err)
	}
	until := strings.Index(string(whole), `"Output":"panic: test timed out`)
	r, err := readGoTest(strings.NewReader(string(whole[:until])), in("/scratch/odd", "go.mod=module example.com/odd\n"))
	if err != nil {
		t.Fatal(err)
	}
	differ(t, "the tests running where the events stop", r.running, []string{"TestHang"})
	differ(t, "the tests that passed", r.ended(Passed), []string{"hang TestQuick"})
}

func TestGoTestEventsSayWhichPackagesCameFromTheCache(t *testing.T) {
	t.Parallel()
	r, err := readGoTest(captured(t, "go-cached.jsonl"), in("/scratch/pass", "go.mod=module example.com/pass\n"))
	if err != nil {
		t.Fatal(err)
	}
	differ(t, "the suites from the cache", r.cached, []string{"."})
	differ(t, "the tests that passed", r.ended(Passed), []string{". TestAdd", ". TestSub/one", ". TestSub/two"})
	differ(t, "the tests skipped", r.ended(Skipped), []string{". TestSkipped"})
	differ(t, "the failures", r.rows(), nil)
}

func TestGoTestEventsOfABenchmarkAreReadAsHowOftenItRanAndNotAsATest(t *testing.T) {
	t.Parallel()
	r, err := readGoTest(captured(t, "go-bench.jsonl"), in("/scratch/hot", "go.mod=module example.com/hot\n"))
	if err != nil {
		t.Fatal(err)
	}
	// go test ends a benchmark with a line of its result and no event, so in
	// a package that passed it is neither running nor failed.
	differ(t, "the tests that passed", r.ended(Passed), []string{". TestSum"})
	differ(t, "the failures", r.rows(), nil)
	if len(r.benchmarks) != 1 || r.benchmarks[0].name != "BenchmarkSum" || r.benchmarks[0].suite != "." || r.benchmarks[0].runs < 1 || !strings.HasSuffix(r.benchmarks[0].each, " ns/op") {
		t.Errorf("the benchmarks are %+v, want BenchmarkSum with how often it ran and what a run cost", r.benchmarks)
	}
}

// go test sends a line in pieces when it is longer than 4096 bytes, and a
// benchmark's when the name was read before the result was written.
func TestGoTestEventsThatHoldPiecesOfALineAreReadAsTheLine(t *testing.T) {
	t.Parallel()
	whole, err := os.ReadFile("testdata/go-bench.jsonl")
	if err != nil {
		t.Fatal(err)
	}
	const written = `"Test":"BenchmarkSum","Output":"BenchmarkSum-12    \t   10000\t    101758 ns/op\n"}`
	if !strings.Contains(string(whole), written) {
		t.Fatal("the captured run has no line of a result")
	}
	event := `{"Action":"output","Package":"example.com/hot",`
	split := strings.Replace(string(whole), written, `"Test":"BenchmarkSum","Output":"BenchmarkSum-12    \t"}`+"\n"+
		event+`"Test":"BenchmarkSum","Output":"   10000\t    101758 ns/op\n"}`, 1)
	r, err := readGoTest(strings.NewReader(split), in("/scratch/hot", "go.mod=module example.com/hot\n"))
	if err != nil {
		t.Fatal(err)
	}
	if len(r.benchmarks) != 1 || r.benchmarks[0] != (benched{suite: ".", name: "BenchmarkSum", runs: 10000, each: "101758 ns/op"}) {
		t.Errorf("the benchmarks are %+v, want the one that ran", r.benchmarks)
	}

	// What a test prints without ending the line is not part of what go
	// writes next.
	failed := strings.Join([]string{
		`{"Action":"run","Package":"example.com/hot","Test":"TestLong"}`,
		event + `"Test":"TestLong","Output":"    a_test.go:5: got xxx"}`,
		event + `"Test":"TestLong","Output":"yyy"}`,
		event + `"Test":"TestLong","Output":"zzz\n"}`,
		event + `"Test":"TestLong","Output":"half"}`,
		event + `"Test":"TestLong","Output":"    a_test.go:6: wrong\n","OutputType":"error"}`,
		event + `"Test":"TestLong","Output":"more"}`,
		event + `"Test":"TestLong","Output":"--- FAIL: TestLong (0.00s)\n"}`,
		`{"Action":"fail","Package":"example.com/hot","Test":"TestLong"}`,
		`{"Action":"fail","Package":"example.com/hot"}`,
	}, "\n")
	r, err = readGoTest(strings.NewReader(failed), in("/scratch/hot", "go.mod=module example.com/hot\n"))
	if err != nil {
		t.Fatal(err)
	}
	differ(t, "the failure", r.rows(), []string{"test a_test.go:6:0 [.] TestLong | a_test.go:5: got xxxyyyzzz\nhalf\nwrong\nmore | +0"})
}

func TestJUnitIsReadAsEachRunnerNestsIt(t *testing.T) {
	t.Parallel()
	for _, tc := range []struct {
		name, file string
		src        source
		failures   []string
		passed     []string
		skipped    []string
	}{
		{
			name: "vitest has a testsuite for each file", file: "vitest-junit.xml",
			src: in("/scratch/vit", "test/calc.test.ts=", "test/ok.test.ts="),
			failures: []string{
				"test test/calc.test.ts:8:33 [test/calc.test.ts] calc > subtracts wrongly | AssertionError: expected { a: 1, b: [ 1, 2 ] } to deeply equal { a: 2, b: [ 1, 2 ] }\n\n- Expected\n+ Received\n\n  {\n-   \"a\": 2,\n+   \"a\": 1,\n    \"b\": [\n      1,\n      2,\n    ],\n  }\n\n ❯ test/calc.test.ts:8:33 | +0",
				"test test/calc.test.ts:13:13 [test/calc.test.ts] calc > nested <deep> > throws & fails | Error: boom \"quoted\"\n ❯ test/calc.test.ts:13:13 | +0",
			},
			passed:  []string{"test/calc.test.ts calc > adds", "test/calc.test.ts top level passes", "test/ok.test.ts fine"},
			skipped: []string{"test/calc.test.ts calc > is skipped"},
		},
		{
			name: "vitest names a file that failed outside its tests as a test", file: "vitest-junit-load.xml",
			src: in("/scratch/vit", "test/broken.test.ts=", "test/ok.test.ts="),
			failures: []string{
				"run test/broken.test.ts:2:1 [test/broken.test.ts]  | Error: Cannot find module './does-not-exist' imported from /scratch/vit/test/broken.test.ts\n ❯ test/broken.test.ts:2:1\n\n⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯\nSerialized Error: { code: 'ERR_MODULE_NOT_FOUND' } | +0",
			},
			passed: []string{"test/ok.test.ts fine"},
		},
		{
			name: "bun nests a testsuite for each describe block in the file's", file: "bun-junit.xml",
			src: in("/scratch/bunp", "test/calc.test.ts=", "test/ok.test.ts="),
			failures: []string{
				"test test/calc.test.ts:9:33 [test/calc.test.ts] calc > compares wrongly | AssertionError: expect(received).toEqual(expected)\n\n  {\n-   \"a\": 2,\n+   \"a\": 1,\n    \"b\": [\n      1,\n      2,\n    ],\n  }\n\n- Expected  - 1\n+ Received  + 1\n\n      at test/calc.test.ts:9:33 | +0",
				"test test/calc.test.ts:14:38 [test/calc.test.ts] calc > nested <deep> > throws & fails | Error: boom \"quoted\"\n      at test/calc.test.ts:14:38 | +0",
			},
			passed:  []string{"test/calc.test.ts calc > adds", "test/calc.test.ts top level passes", "test/ok.test.ts fine"},
			skipped: []string{"test/calc.test.ts calc > is skipped"},
		},
		{
			name: "bun has the test's line where the failure names no place", file: "bun-junit-load.xml",
			src: in("/scratch/bunp", "test/broken.test.ts=", "test/ok.test.ts="),
			failures: []string{
				"test test/broken.test.ts:0:0 [test/broken.test.ts] (unhandled error) | error: Cannot find module './does-not-exist' from '/scratch/bunp/test/broken.test.ts' | +0",
			},
			passed: []string{"test/ok.test.ts fine"},
		},
		{
			name: "node puts a file's tests outside any testsuite, each with its file", file: "node-junit.xml",
			src: in("/scratch/nod", "scripts/calc.test.mjs=", "scripts/ok.test.mjs="),
			failures: []string{
				"scripts/calc.test.mjs:10:12 calc > compares wrongly",
				"scripts/calc.test.mjs:14:11 calc > throws <&> fails",
			},
			passed:  []string{"scripts/calc.test.mjs calc > adds", "scripts/calc.test.mjs top level passes", "scripts/ok.test.mjs fine"},
			skipped: []string{"scripts/calc.test.mjs calc > is skipped"},
		},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			r, err := readJUnit(captured(t, tc.file), tc.src)
			if err != nil {
				t.Fatal(err)
			}
			got := r.rows()
			if tc.file == "node-junit.xml" {
				// node's text for a failure is long: the place and the name are what is read from it.
				for i, f := range r.failures {
					got[i] = fmt.Sprintf("%s:%d:%d %s", f.file, f.line, f.column, f.name)
				}
			}
			differ(t, "the failures", got, tc.failures)
			differ(t, "the tests that passed", r.ended(Passed), tc.passed)
			differ(t, "the tests skipped", r.ended(Skipped), tc.skipped)
		})
	}
}

func TestAJUnitFailureWithoutTextHasItsMessageAndAnotherDocumentIsNoReport(t *testing.T) {
	t.Parallel()
	r, err := readJUnit(strings.NewReader(`<testsuite><testcase name="adds"><failure message="want 2"/></testcase></testsuite>`), in("/scratch"))
	if err != nil {
		t.Fatal(err)
	}
	differ(t, "the failures", r.rows(), []string{"test :0:0 [] adds | want 2 | +0"})
	if _, err := readJUnit(strings.NewReader("<html/>"), in("/scratch")); err == nil {
		t.Error("a page of HTML was read as a report without a test")
	}
}

func TestAMatchOfARowsPatternThatNamesNoTestIsATestThatCantBeSelected(t *testing.T) {
	t.Parallel()
	for pattern, want := range map[string][]string{
		`(?P<name>TestA)|TestB`: {"1 TestA", "2  " + unnamed},
		`^`:                     {"1  " + unnamed},
	} {
		var got []string
		for _, f := range (&Finds{Test: pattern}).find("TestA {}\nTestB {}\n") {
			got = append(got, strings.TrimSpace(fmt.Sprintf("%d %s %s", f.line, strings.Join(f.names, " "), f.unknown)))
		}
		differ(t, "the tests "+pattern+" finds", got, want)
	}
	// Of two patterns that can't be used, the same is named each time.
	for range 20 {
		if err := (&Finds{Test: "(", Between: "("}).valid(); !strings.HasPrefix(err.Error(), "finds.test ") {
			t.Fatalf("two patterns that can't be used are refused with %q, want the first", err)
		}
	}
}

func TestTAPIsReadWithItsSubtestsAndTheirDiagnostics(t *testing.T) {
	t.Parallel()
	src := in("/scratch/nod", "scripts/calc.test.mjs=", "scripts/ok.test.mjs=", "scripts/broken.test.mjs=")
	r, err := readTAP(captured(t, "node.tap"), src)
	if err != nil {
		t.Fatal(err)
	}

	loaded := "node:internal/modules/esm/resolve:989\n    throw error;\n    ^\nError [ERR_MODULE_NOT_FOUND]: Cannot find module '/scratch/nod/scripts/does-not-exist.mjs' imported from /scratch/nod/scripts/broken.test.mjs"
	rows := r.rows()
	if len(rows) != 3 || !strings.HasPrefix(rows[0], "run scripts/broken.test.mjs:1:1 [scripts/broken.test.mjs]  | test failed\n"+loaded) {
		t.Errorf("the file that did not load is read as\n%s\nwant a row for the file at its first line with what node printed for it", strings.Join(rows, "\n"))
	}
	if said := r.failures[0].says; !strings.HasPrefix(said, "Error [ERR_MODULE_NOT_FOUND]: ") {
		t.Errorf("why the file did not load is %q, want what node says of the module", said)
	}
	differ(t, "the tests that failed", rows[min(1, len(rows)):], []string{
		"test scripts/calc.test.mjs:10:12 [scripts/calc.test.mjs] calc > compares wrongly | Expected values to be strictly deep-equal:\n+ actual - expected\n\n  {\n+   a: 1,\n-   a: 2,\n    b: [\n      1,\n      2\n    ]\n  } | +26",
		"test scripts/calc.test.mjs:14:11 [scripts/calc.test.mjs] calc > throws <&> fails | boom \"quoted\" | +13",
	})
	// The suite calc failed because its tests did, so it is not a failure of
	// its own, and node gives no file for a test that passed.
	differ(t, "the tests that passed", r.ended(Passed), []string{" calc > adds", " fine", " top level passes"})
	differ(t, "the tests skipped", r.ended(Skipped), []string{" calc > is skipped"})
}

func TestTAPOfAFileWithNoTestThatRanIsReadAsTheFile(t *testing.T) {
	t.Parallel()
	// What node --test writes for a name one of two files has a test of.
	r, err := readTAP(strings.NewReader("TAP version 13\n# Subtest: adds\nok 1 - adds\n  ---\n  type: 'test'\n  ...\n# Subtest: scripts/none.test.mjs\nok 2 - scripts/none.test.mjs\n  ---\n  type: 'test'\n  ...\n1..2\n"), in("/scratch/nod", "scripts/none.test.mjs="))
	if err != nil {
		t.Fatal(err)
	}
	if want := []tested{{name: "adds", outcome: Passed}, {name: "scripts/none.test.mjs", outcome: Passed, file: true}}; !slices.Equal(r.tests, want) {
		t.Errorf("the tests are %+v, want %+v", r.tests, want)
	}
}

func TestAGoCoverProfileIsReadAsStatementsAndTheLinesNoTestRan(t *testing.T) {
	t.Parallel()
	price := "package goref\n\nimport \"fmt\"\n\n// Total returns the price in cents after a discount.\nfunc Total(price, discount int, label string) string {\n\ttotal := price\n\tif discount > 0 {\n\t\ttotal = total - discount\n\t}\n\tif total < 0 {\n\t\ttotal = 0\n\t}\n\treturn fmt.Sprintf(\"%d\", total)\n}\n\nfunc Use() string { return Total(10000, 1000, \"unused\") }\n"
	read, err := readGoCover(captured(t, "go-cover.out"), in("/scratch/cover", "go.mod=module example.com/goref\n\ngo 1.27\n", "price.go="+price))
	if err != nil {
		t.Fatal(err)
	}
	if len(read) != 1 || read[0].file != "price.go" || read[0].covered != 5 || read[0].total != 7 || read[0].unit != "statements" {
		t.Fatalf("the profile is read as %+v, want 5 of the 7 statements of price.go", read)
	}
	if got := fmt.Sprint(read[0].missed); got != "[[12 12] [17 17]]" {
		t.Errorf("the lines no test ran are %s, want line 12 and line 17", got)
	}

	// Without the file's text, a block's lines are those the profile names.
	read, err = readGoCover(captured(t, "go-cover.out"), in("/scratch/cover", "go.mod=module example.com/goref\n"))
	if err != nil {
		t.Fatal(err)
	}
	if got := fmt.Sprint(read[0].missed); got != "[[12 13] [17 17]]" {
		t.Errorf("without the file, the lines no test ran are %s, want 12 to 13 and 17", got)
	}
}

func TestAnLcovTracefileIsReadAsLinesAndTheRangesNoTestRan(t *testing.T) {
	t.Parallel()
	for file, want := range map[string]string{
		"bun-lcov.info":  "[{test/lib.ts 2 6 lines [[5 9]]}]",
		"node-lcov.info": "[{scripts/lib.mjs 5 10 lines [[6 10]]}]",
	} {
		read, err := readLcov(captured(t, file), in("/scratch"))
		if err != nil {
			t.Fatal(err)
		}
		if got := fmt.Sprint(read); got != want {
			t.Errorf("%s is read as %s, want %s", file, got, want)
		}
	}
}

func TestARowServesAPackageByWhatItsMarkerSays(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	for name, text := range map[string]string{
		"go.mod":       "module example.com/shop/server\n\ngo 1.24\n",
		"package.json": `{"scripts": {"test": "node --test scripts/*.test.mjs 'lib/**/*.test.mjs'", "a/b": "x"}}`,
	} {
		if err := os.WriteFile(dir+"/"+name, []byte(text), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	for _, tc := range []struct {
		row  Runner
		read string
		ok   bool
	}{
		{Runner{Marker: "go.mod"}, "map[]", true},
		{Runner{Marker: "go.work"}, "map[]", false},
		// A row a repository declares for one of its modules names that
		// module's line.
		{Runner{Marker: "go.mod", Matches: `module example\.com/shop/server`}, "map[]", true},
		{Runner{Marker: "go.mod", Matches: `module example\.com/shop`}, "map[]", false},
		{Runner{Marker: "package.json", Field: "/scripts/test", Matches: `node --test(?P<files>.*)`}, "map[{files}:scripts/*.test.mjs 'lib/**/*.test.mjs']", true},
		{Runner{Marker: "package.json", Field: "/scripts/test", Matches: `vitest`}, "map[]", false},
		{Runner{Marker: "package.json", Field: "/scripts/a~1b", Matches: `x`}, "map[]", true},
		{Runner{Marker: "package.json", Field: "/scripts/build", Matches: `.*`}, "map[]", false},
	} {
		read, ok := tc.row.Serves(dir)
		if ok != tc.ok || fmt.Sprint(read) != tc.read {
			t.Errorf("the row %+v serves the folder: %v, having read %v; want %v and %s", tc.row, ok, read, tc.ok, tc.read)
		}
	}
	for i := range Runners {
		if read, ok := Runners[i].Serves(dir); ok != (Runners[i].Name == "go" || Runners[i].Name == "node") && Runners[i].Name != "script" {
			t.Errorf("the built-in row %s serves the folder: %v (%v); want go and node to, and script only as the last for package.json", Runners[i].Name, ok, read)
		}
	}
}
