package pproftest_test

import (
	"bytes"
	"compress/gzip"
	"io"
	"os"
	"path/filepath"
	"testing"

	"github.com/interfaces-lab/nyte/server/internal/pproftest"
)

func TestTheSavedProfileNamesTheModulesFilesInTheFolderAndItsFunctionsAsTheyWere(t *testing.T) {
	t.Parallel()
	profiles, dir := t.TempDir(), t.TempDir()
	pproftest.Save(t, profiles, dir)

	packed, err := os.ReadFile(filepath.Join(profiles, pproftest.ID, "profile.pprof"))
	if err != nil {
		t.Fatal(err)
	}
	read, err := gzip.NewReader(bytes.NewReader(packed))
	if err != nil {
		t.Fatal(err)
	}
	plain, err := io.ReadAll(read)
	if err != nil {
		t.Fatal(err)
	}
	for _, has := range []string{filepath.Join(dir, "spin.go"), filepath.Join(dir, "spin_test.go"), "example.com/spin.Spin", "example.com/spin.BenchmarkSpin", "testing/benchmark.go"} {
		if !bytes.Contains(plain, []byte(has)) {
			t.Errorf("the saved profile has no %q", has)
		}
	}
	if bytes.Contains(plain, []byte("example.com/spin/")) {
		t.Error("the saved profile names a file by the module's path")
	}
	if _, err := os.Stat(filepath.Join(profiles, pproftest.ID, "capture.json")); err != nil {
		t.Errorf("the capture is not saved beside the profile: %v", err)
	}
}
