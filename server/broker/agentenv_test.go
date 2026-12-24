package broker_test

import (
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
)

// It isn't parallel: the server inherits another NYTE_HOME and another nyte
// from this process, which t.Setenv sets.
func TestWhatAChatRunsFindsTheServerThatRunsIt(t *testing.T) {
	other := t.TempDir()
	if err := os.WriteFile(filepath.Join(other, "nyte"), []byte("#!/bin/sh\necho another nyte\n"), 0o700); err != nil {
		t.Fatal(err)
	}
	t.Setenv("NYTE_HOME", filepath.Join(other, "home"))
	t.Setenv("PATH", other+string(os.PathListSeparator)+os.Getenv("PATH"))

	r := connect(t)
	asked := r.start("go", nil)
	link := filepath.Join(r.app.Home(), "bin", "nyte")
	want := []string{r.app.Home(), asked.Chat, link}
	const tell = `printf '%s\n' "$NYTE_HOME" "$NYTE_CHAT" "$(command -v nyte)"`

	ran := asked.used("shell", params{"command": tell})
	if got := strings.Split(strings.TrimSpace(ran.text()), "\n"); ran.Outcome != "ok" || !slices.Equal(got, want) {
		t.Errorf("a shell command has the home, chat and nyte %q (%s), want %q", got, ran.Outcome, want)
	}

	told := mkfifo(t)
	job := asked.uses("shell", params{"command": tell + " > '" + told + "'", "background": true})
	printed, err := os.ReadFile(told)
	if err != nil {
		t.Fatal(err)
	}
	job.End()
	if got := strings.Split(strings.TrimSpace(string(printed)), "\n"); !slices.Equal(got, want) {
		t.Errorf("a background job has the home, chat and nyte %q, want %q", got, want)
	}

	self, err := os.Executable()
	if err != nil {
		t.Fatal(err)
	}
	if self, err = filepath.EvalSymlinks(self); err != nil {
		t.Fatal(err)
	}
	if linked, err := filepath.EvalSymlinks(link); err != nil || linked != self {
		t.Errorf("%s is %s (%v), want the server's executable, %s", link, linked, err, self)
	}
}
