//go:build delegation

package main

import (
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/interfaces-lab/nyte/server/client"
	"github.com/interfaces-lab/nyte/server/internal/nytetest"
)

func TestALongLookupIsRecorded(t *testing.T) {
	t.Parallel()

	path := filepath.Join(t.TempDir(), "records.jsonl")
	long := lookup(step{Name: "read", Input: map[string]any{"path": strings.Repeat("é", 200)}})
	if err := appendRecord(path, record{Lookups: []string{long}}); err != nil {
		t.Fatal(err)
	}
	if line, err := os.ReadFile(path); err != nil || !strings.Contains(string(line), "éé") {
		t.Errorf("the file holds %q, %v; want the lookup", line, err)
	}
}

func TestASubagentThatCantBeReadIsAnError(t *testing.T) {
	t.Parallel()

	owner, err := client.Dial(t.Context(), nytetest.New(t).Owner().Socket())
	if err != nil {
		t.Fatal(err)
	}
	defer owner.Close()

	var r record
	judge(t.Context(), owner, trial{own: true}, model{"antigravity", "gemini"}, nytetest.NewID("chat"), &r)
	if r.Verdict != "error" || r.Error == "" {
		t.Errorf("the verdict is %q with the error %q, want an error", r.Verdict, r.Error)
	}
}
