package cli_test

import (
	"os"
	"path/filepath"
	"testing"

	"github.com/interfaces-lab/nyte/server/cli"
)

func BenchmarkBuildServerPath(b *testing.B) {
	fakeHome := b.TempDir()
	for _, v := range []string{"v18.19.0", "v20.11.1", "v22.14.0", "v24.0.0"} {
		binDir := filepath.Join(fakeHome, ".nvm", "versions", "node", v, "bin")
		if err := os.MkdirAll(binDir, 0o755); err != nil {
			b.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(binDir, "node"), []byte("#!/bin/sh\n"), 0o755); err != nil {
			b.Fatal(err)
		}
	}

	b.ReportAllocs()
	b.ResetTimer()
	for b.Loop() {
		if got := cli.BuildServerPath("/usr/bin:/bin", "/opt/homebrew/bin:/usr/bin", fakeHome, ""); got == "" {
			b.Fatal("empty PATH")
		}
	}
}
