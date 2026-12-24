package tests

import (
	"encoding/xml"
	"fmt"
	"io"
	"slices"
	"strings"
)

// junitSuite is a testsuites or a testsuite element. Runners nest them
// differently: vitest has one testsuite for each file, bun nests one for each
// describe block inside the file's, and node puts a file's tests outside any.
type junitSuite struct {
	Name   string       `xml:"name,attr"`
	File   string       `xml:"file,attr"`
	Suites []junitSuite `xml:"testsuite"`
	Cases  []junitCase  `xml:"testcase"`
}

type junitCase struct {
	Name      string        `xml:"name,attr"`
	Classname string        `xml:"classname,attr"`
	File      string        `xml:"file,attr"`
	Line      int           `xml:"line,attr"`
	Failure   *junitFailure `xml:"failure"`
	Error     *junitFailure `xml:"error"`
	Skipped   *struct{}     `xml:"skipped"`
}

type junitFailure struct {
	Message string `xml:"message,attr"`
	Text    string `xml:",chardata"`
}

// readJUnit reads a JUnit XML report. A test's suite is its file: the file
// attribute of the test or of a suite around it, else a suite around it or
// its classname when that names a file in the folder. Its name has the names
// of the other suites around it before it, joined by " > ". Its message is
// the text of its failure, or the failure's message where it has no text.
// Its place is the first one that text names in a file of the folder, else
// the test's file and line. A failed test named as its file is the file failing
// outside its tests, as one that did not load does.
func readJUnit(in io.Reader, src source) (report, error) {
	// The report is one testsuites element, whose name is the runner's, or
	// one testsuite.
	var top junitSuite
	doc := xml.NewDecoder(in)
	for {
		token, err := doc.Token()
		if err != nil {
			return report{}, err
		}
		if start, ok := token.(xml.StartElement); ok {
			if start.Name.Local != "testsuites" && start.Name.Local != "testsuite" {
				return report{}, fmt.Errorf("it is not JUnit: it begins with %s, not testsuites or testsuite", start.Name.Local)
			}
			if err := doc.DecodeElement(&top, &start); err != nil {
				return report{}, err
			}
			if start.Name.Local == "testsuites" {
				top.Name = ""
			}
			break
		}
	}

	var r report
	var walk func(s junitSuite, file string, names []string)
	walk = func(s junitSuite, file string, names []string) {
		switch {
		case s.File != "":
			file = src.local(s.File)
		case file == "" && src.has(src.local(s.Name)):
			file = src.local(s.Name)
		}
		if s.Name != "" && src.local(s.Name) != file {
			names = append(slices.Clip(names), s.Name)
		}
		for _, c := range s.Cases {
			in := file
			switch {
			case c.File != "":
				in = src.local(c.File)
			case in == "" && src.has(src.local(c.Classname)):
				in = src.local(c.Classname)
			}
			name := strings.Join(append(slices.Clip(names), c.Name), " > ")
			failed := c.Failure
			if failed == nil {
				failed = c.Error
			}
			switch {
			case failed != nil:
				f := failure{kind: Test, suite: in, name: name, file: in, line: c.Line, message: lines(failed.Text)}
				if len(f.message) == 0 {
					f.message = lines(failed.Message)
				}
				if file, line, column, ok := src.place(failed.Text + "\n" + failed.Message); ok {
					f.file, f.line, f.column = file, line, column
				}
				if in != "" && src.local(c.Name) == in {
					f.kind, f.name = Ran, ""
				} else {
					r.tests = append(r.tests, tested{suite: in, name: name, outcome: Failed})
				}
				r.failures = append(r.failures, f)
			case c.Skipped != nil:
				r.tests = append(r.tests, tested{suite: in, name: name, outcome: Skipped})
			default:
				r.tests = append(r.tests, tested{suite: in, name: name, outcome: Passed})
			}
		}
		for _, inner := range s.Suites {
			walk(inner, file, names)
		}
	}
	walk(top, "", nil)
	return r, nil
}
