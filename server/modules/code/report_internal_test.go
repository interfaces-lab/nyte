package code

import (
	"strings"
	"testing"
)

func TestReadSARIFHandlesNegativeSentinelIndexes(t *testing.T) {
	t.Parallel()
	const sarif = `{
		"runs": [{
			"tool": {"driver": {"name": "tool", "rules": [{"id": "r0", "defaultConfiguration": {"level": "error"}}]}},
			"artifacts": [{"location": {"uri": "a.go"}}],
			"results": [{
				"ruleId": "r0",
				"ruleIndex": -1,
				"message": {"text": "msg"},
				"locations": [{"physicalLocation": {"artifactLocation": {"index": -1}, "region": {"startLine": 1, "startColumn": 1}}}]
			}]
		}]
	}`
	got, err := readSARIF(strings.NewReader(sarif), &CheckerRow{})
	if err != nil {
		t.Fatal(err)
	}
	if len(got.findings) != 1 {
		t.Fatalf("got %d findings, want 1", len(got.findings))
	}
	f := got.findings[0]
	if f.severity != severityNamed("warning") || f.path != "" {
		t.Fatalf("got severity=%d path=%q, want warning and empty path", f.severity, f.path)
	}
}
