package procinfo_test

import (
	"os"
	"testing"

	"github.com/interfaces-lab/nyte/server/procinfo"
)

func BenchmarkOwn(b *testing.B) {
	b.ReportAllocs()
	for b.Loop() {
		pids, err := procinfo.Own()
		if err != nil || len(pids) == 0 {
			b.Fatalf("Own() = %d, %v", len(pids), err)
		}
	}
}

func BenchmarkArgv(b *testing.B) {
	pid := os.Getpid()
	b.ReportAllocs()
	for b.Loop() {
		argv, err := procinfo.Argv(pid)
		if err != nil || len(argv) == 0 {
			b.Fatalf("Argv() = %v, %v", argv, err)
		}
	}
}

func BenchmarkEnviron(b *testing.B) {
	pid := os.Getpid()
	b.ReportAllocs()
	for b.Loop() {
		env, err := procinfo.Environ(pid)
		if err != nil || len(env) == 0 {
			b.Fatalf("Environ() = %d, %v", len(env), err)
		}
	}
}

func BenchmarkDir(b *testing.B) {
	pid := os.Getpid()
	b.ReportAllocs()
	for b.Loop() {
		dir, err := procinfo.Dir(pid)
		if err != nil || dir == "" {
			b.Fatalf("Dir() = %q, %v", dir, err)
		}
	}
}

func BenchmarkStarted(b *testing.B) {
	pid := os.Getpid()
	b.ReportAllocs()
	for b.Loop() {
		if _, err := procinfo.Started(pid); err != nil {
			b.Fatal(err)
		}
	}
}
