package tests_test

import (
	"fmt"
	"reflect"
	"slices"
	"strings"
	"testing"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/internal/nytetest"
	"github.com/interfaces-lab/nyte/server/modules/code"
	"github.com/interfaces-lab/nyte/server/modules/tests"
)

type listed struct {
	Runner string           `json:"runner"`
	Folder string           `json:"folder"`
	Tests  []tests.Declares `json:"tests"`
	Run    string           `json:"run"`
	Inside string           `json:"inside"`
	Answer code.Answer      `json:"answer"`
}

func declares(all []tests.Declares) []string {
	lines := make([]string, len(all))
	for i, d := range all {
		lines[i] = fmt.Sprintf("%d-%d %s %s", d.Line, d.End, d.Name, d.Run)
	}
	return lines
}

const goTests = `package shop

import (
	"strconv"
	"testing"
)

func TestMain(m *testing.M) { m.Run() }

func TestA(t *testing.T) {
	if got := Total(100, 10); got != 90 {
		t.Errorf("Total(100, 10) = %d }", got)
	}
}

func TestAB(t *testing.T) { t.Error("AB ran") }

func TestTable(t *testing.T) {
	for _, d := range []int{200, 300} {
		t.Run(strconv.Itoa(d), func(t *testing.T) {})
	}
}

// func TestCommented(t *testing.T) {}

/*
func TestInAComment(t *testing.T) {}
*/

const source = ` + "`" + `
func TestInAString(t *testing.T) {}
` + "`" + `

func FuzzTotal(f *testing.F) {}

func BenchmarkTotal(b *testing.B) {}

func ExampleTotal() {}

func Testing(n int) {}

func Test_lower(t *testing.T) {}

func TestÜber(t *testing.T) {}

type suite struct{}

func (suite) TestMethod(t *testing.T) {}
`

func TestTheTestsOfAGoFileAreItsFunctionsThatGoTestRunsWithTheirLines(t *testing.T) {
	t.Parallel()
	dir := tree(t, map[string]string{"shop/go.mod": module["go.mod"], "shop/price.go": module["price.go"], "shop/price_test.go": goTests})
	owner := nytetest.New(t).Owner()

	got := owner.Call("tests.list", params{"folder": dir, "path": "shop/price_test.go"}).Decode[listed]("")
	differ(t, "the tests", declares(got.Tests), []string{
		"10-14 TestA ^TestA$", "16-16 TestAB ^TestAB$", "18-22 TestTable ^TestTable$", "34-34 FuzzTotal ^FuzzTotal$",
		"38-38 ExampleTotal ^ExampleTotal$", "42-42 Test_lower ^Test_lower$", "44-44 TestÜber ^TestÜber$",
	})
	if got.Runner != "go" || got.Folder != "shop" || got.Inside != "/" || got.Run != "^(?:TestA|TestAB|TestTable|FuzzTotal|ExampleTotal|Test_lower|TestÜber)$" {
		t.Errorf("the file runs as %+v, want go in shop, with a run that names each of its tests, since go test runs the package", got)
	}
	if got.Answer.State != code.Complete || got.Answer.Checked != "7 tests" {
		t.Errorf("the answer is %+v, want complete for 7 tests", got.Answer)
	}

	// A file with no tests by its name runs all the same, as its package.
	other := owner.Call("tests.list", params{"folder": dir, "path": "shop/price.go"}).Decode[listed]("")
	if other.Runner != "go" || len(other.Tests) != 0 || other.Run != "" || other.Answer.State != code.Complete || other.Answer.Checked != "" {
		t.Errorf("a file that holds no tests answers %+v, want none, complete", other)
	}
	owner.Call("tests.list", params{"folder": dir, "path": "shop"}).AssertCode(api.CodeBadRequest)
	owner.Call("tests.list", params{"folder": dir, "path": "shop/gone_test.go"}).AssertCode(api.CodeNotFound)

	// The text is the one its editors share, before it is saved.
	at := params{"folder": dir, "path": "shop/price_test.go"}
	opened := owner.Watch("documents.open", at)
	version := opened.Next().Decode[struct {
		Version int `json:"version"`
	}]("").Version
	owner.Call("documents.change", params{"folder": dir, "path": "shop/price_test.go", "version": version, "changes": []params{
		{"range": params{"start": params{"line": 0, "character": 0}, "end": params{"line": 0, "character": 0}}, "text": "\n\n"},
	}}).AssertOK()
	moved := owner.Call("tests.list", at).Decode[listed]("")
	if len(moved.Tests) == 0 || moved.Tests[0].Line != 12 {
		t.Errorf("after two lines were put above it, unsaved, the first test is %+v, want it on line 12", moved.Tests)
	}
}

const scriptTests = `const add = (a, b) => a + b;

test("adds", () => {
  expect(add(1, 2)).toBe(3);
});
test("adds more", () => { throw new Error("don't ) }"); });

describe("outer", () => {
  it("adds", () => {});
  describe.skip("in (ner)", () => {
    it('it\'s "quoted" $1.0 a+b', () => {
      expect(1).toBe(1);
    });
    it(
      ` + "`plain`" + `,
      { timeout: 5 },
      async () => {},
    );
  });
  beforeEach(() => {});
});
test("after", body);

test(name, () => {});
test(` + "`${name} in template`" + `, () => {});
test("con" + "cat", () => {});
describe(name, () => {
  test("in a computed group", () => {});
});
test.each([1, 2])("each %i", (n) => {});
test.skipIf(process.env.CI && /["(]/.test("x"))("skipped if", () => {});
test.todo("later");
test.each<[string, () => void]>([["a", run]])("typed %s", () => {});
test<{ go: () => void }>("typed", () => {});
// test("commented", () => {});
const text = ` + "`test(\"in a string\", () => {});`" + `;
/x/.test("not a test");
suite.test("nor this");
`

func TestTheTestsOfAScriptAreItsCallsWithTheNamesOfTheirGroups(t *testing.T) {
	t.Parallel()
	dir := tree(t, map[string]string{
		"vit/package.json": `{"scripts": {"test": "vitest --run"}}`, "vit/a.test.tsx": scriptTests, "vit/a.ts": scriptTests,
		"bun/package.json": `{"scripts": {"test": "bun test"}}`, "bun/a_test.ts": scriptTests,
		"node/package.json": `{"scripts": {"test": "node --test"}}`, "node/a.test.mjs": scriptTests,
		"other/package.json": `{"scripts": {"test": "make test"}}`, "other/a.test.js": scriptTests,
		"docs/readme.md": "nothing\n",
	})
	owner := nytetest.New(t).Owner()
	for file, runner := range map[string]string{"vit/a.test.tsx": "vitest", "bun/a_test.ts": "bun", "node/a.test.mjs": "node"} {
		got := owner.Call("tests.list", params{"folder": dir, "path": file}).Decode[listed]("")
		want := []string{
			"3-5 adds ^adds$", "6-6 adds more ^adds more$", "9-9 outer > adds ^outer adds$",
			`11-13 outer > in (ner) > it's "quoted" $1.0 a+b ^outer in \(ner\) it's "quoted" \$1\.0 a\+b$`,
			`14-18 outer > in (ner) > plain ^outer in \(ner\) plain$`, "22-22 after ^after$",
		}
		gaps := []string{
			file + " lines 24, 25, 26 (its name is computed when the file runs)",
			file + ":28 (a group it is in has a name that is computed when the file runs)",
			file + " lines 30, 33 (its tests are named from a table when the file runs)",
		}
		slices.Sort(gaps)
		// vitest has another text between the names.
		if runner == "vitest" {
			for i := range want {
				names, run, _ := strings.Cut(want[i], " ^")
				if groups := strings.Count(names, " > "); groups > 0 {
					run = strings.Replace(run, "outer ", "outer(?: > | )", 1)
					run = strings.Replace(run, `\) `, `\)(?: > | )`, 1)
				}
				want[i] = names + " ^" + run
			}
		}
		// node has no test.skipIf.
		if runner != "node" {
			want = append(want, "31-31 skipped if ^skipped if$")
		}
		differ(t, "the tests of "+file, declares(got.Tests), append(want, "32-32 later ^later$", "34-34 typed ^typed$"))
		left := unchecked(got.Answer)
		slices.Sort(left)
		differ(t, "what is not listed of "+file, left, gaps)
		// node runs a test named adds in a group with the one outside it.
		if also := map[string][]string{"node": {"outer > adds"}}[runner]; len(got.Tests) == 0 || !slices.Equal(got.Tests[0].Also, also) {
			t.Errorf("the first test of %s is %+v, want it to say that it runs %q too", file, got.Tests, also)
		}
		if got.Runner != runner || got.Inside != " > " || got.Run != "" || got.Answer.State != code.Partial {
			t.Errorf("%s runs as %+v, want %s, which needs no run for the file, and a partial answer", file, got, runner)
		}
	}
	for file, reason := range map[string]string{
		"other/a.test.js": "the row of script does not say how the tests of a file are found",
		"docs/readme.md":  "no test runner serves it",
	} {
		got := owner.Call("tests.list", params{"folder": dir, "path": file}).Decode[listed]("")
		if got.Answer.State != code.Unavailable || !strings.HasPrefix(got.Answer.Reason, reason) || len(got.Tests) != 0 {
			t.Errorf("%s answers %+v, want unavailable: %s", file, got, reason)
		}
	}
	if got := owner.Call("tests.list", params{"folder": dir, "path": "vit/a.ts"}).Decode[listed](""); len(got.Tests) != 0 || got.Answer.State != code.Complete {
		t.Errorf("a file that is not named as a test file answers %+v, want no tests", got)
	}
}

func TestOneTestRunsAloneAndTheOnesOfItsFileWithoutTheRestOfThePackage(t *testing.T) {
	t.Parallel()
	dir := tree(t, map[string]string{
		"go.mod": module["go.mod"], "price.go": module["price.go"], "price_test.go": goTests,
		"more_test.go": "package shop\n\nimport \"testing\"\n\nfunc TestMore(t *testing.T) {}\n",
	})
	owner := nytetest.New(t).Owner()
	list := owner.Call("tests.list", params{"folder": dir, "path": "price_test.go"}).Decode[listed]("")
	run := func(select_ string) []string {
		got := owner.Call("tests.run", params{"folder": dir, "paths": []string{"price_test.go"}, "run": select_, "list": []string{"passed", "failed", "skipped"}}).Decode[ran]("")
		names := make([]string, len(got.Tests))
		for i, ended := range got.Tests {
			names[i] = ended.Name
		}
		return names
	}
	differ(t, "the tests that ran for TestA", run(list.Tests[0].Run), []string{"TestA"})
	all := run(list.Run)
	if slices.Contains(all, "TestMore") || !slices.Contains(all, "TestAB") || !slices.Contains(all, "TestTable/200") {
		t.Errorf("the tests that ran for the file are %q, want its own, their subtests, and not TestMore of the file beside it", all)
	}
}

func TestARunThatIsFollowedSaysWhichTestsBeganAndEndedAndAnswersAsARunDoes(t *testing.T) {
	t.Parallel()
	dir := tree(t, map[string]string{"go.mod": module["go.mod"], "price.go": module["price.go"], "price_test.go": goTests})
	owner := nytetest.New(t).Owner()
	asked := params{"folder": dir, "paths": []string{"price_test.go"}, "run": "^(?:TestA|TestAB|TestTable)$", "missed": true}

	following := owner.Watch("tests.follow", asked)
	var began, ended []string
	first := following.Next().Decode[tests.Progress]("")
	if first.Runner != "go" || first.Folder != "." || !first.Each {
		t.Errorf("the first event is %+v, want go in the folder, which says how each test goes", first)
	}
	take := func(p tests.Progress) {
		for _, b := range p.Began {
			began = append(began, b.Name)
		}
		for _, e := range p.Ended {
			ended = append(ended, e.Name+" "+string(e.Outcome))
		}
	}
	take(first)
	want := 5
	for len(ended) < want {
		take(following.Next().Decode[tests.Progress](""))
	}
	differ(t, "the tests that began", began, []string{"TestA", "TestAB", "TestTable", "TestTable/200", "TestTable/300"})
	differ(t, "the tests that ended", ended, []string{"TestA failed", "TestAB failed", "TestTable/200 passed", "TestTable/300 passed", "TestTable passed"})

	got := following.End().Decode[struct {
		ran
		Versions map[string]string `json:"versions"`
	}]("")
	run := owner.Call("tests.run", asked).Decode[ran]("")
	if !reflect.DeepEqual(got.Failures, run.Failures) || got.Counts != run.Counts || got.Answer.State != code.Complete {
		t.Errorf("the run that is followed answers %+v, want what tests.run answers, %+v", got.ran, run)
	}
	if want := []tests.Covered{{Path: "price.go", Covered: 2, Total: 3, Unit: "statements", Missed: []tests.Range{{Line: 5, End: 5}}}}; !reflect.DeepEqual(got.Coverage, want) {
		t.Errorf("the coverage is %+v, want %+v", got.Coverage, want)
	}
	disk := owner.Watch("documents.open", params{"folder": dir, "path": "price_test.go"}).Next().Decode[struct {
		Disk string `json:"disk"`
	}]("").Disk
	if got.Versions["price_test.go"] != disk || got.Versions["price.go"] == "" {
		t.Errorf("the versions are %v, want price_test.go as documents.open names its text, %s, and price.go", got.Versions, disk)
	}

	partly := owner.Call("tests.run", params{"folder": dir, "paths": []string{"price_test.go"}, "run": "^TestAB$", "missed": true}).Decode[ran]("")
	if want := []tests.Range{{Line: 4, End: 5}, {Line: 7, End: 7}}; len(partly.Coverage) != 1 || !reflect.DeepEqual(partly.Coverage[0].Missed, want) {
		t.Errorf("the lines TestAB missed are %+v, want %+v", partly.Coverage, want)
	}
}

func TestCancelingARunThatIsFollowedEndsEverythingItStarted(t *testing.T) {
	t.Parallel()
	dir, fifo := waiting(t)
	app := nytetest.New(t)
	running := app.Owner().Watch("tests.follow", params{"folder": dir})
	pids := started(t, fifo)
	if first := running.Next().Decode[tests.Progress](""); first.Runner != "script" || first.Each {
		t.Errorf("the first event is %+v, want the script, which says nothing until it ends", first)
	}
	running.Cancel()
	running.End().AssertCode(api.CodeCanceled)
	gone(t, app, "tests.follow", pids)
}
