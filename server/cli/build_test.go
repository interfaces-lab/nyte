package cli_test

import (
	"crypto/sha256"
	"encoding/hex"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"

	"github.com/interfaces-lab/nyte/server/cli"
)

func TestABuildIsNamedByTheBuildIDGoLinkedIntoIt(t *testing.T) {
	t.Parallel()

	short := func(text []byte) string {
		sum := sha256.Sum256(text)
		return hex.EncodeToString(sum[:])[:12]
	}

	linked, err := exec.CommandContext(t.Context(), "go", "tool", "buildid", nyte).Output()
	if err != nil {
		t.Fatal(err)
	}
	if got, err := cli.BuildOf(nyte); err != nil || got != short([]byte(strings.TrimSpace(string(linked)))) {
		t.Errorf("build of %s = %q, %v; want the hash of its build ID %q", nyte, got, err, linked)
	}

	script := []byte("#!/bin/sh\necho no build ID here\n")
	path := filepath.Join(t.TempDir(), "nyte")
	if err := os.WriteFile(path, script, 0o700); err != nil {
		t.Fatal(err)
	}
	if got, err := cli.BuildOf(path); err != nil || got != short(script) {
		t.Errorf("build of a file without a build ID = %q, %v; want the hash of the file, %q", got, err, short(script))
	}
}
