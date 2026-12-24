// Package pproftest has a CPU profile that go test captured of a benchmark,
// for tests of what reads a saved profile: what a capture gives depends on
// how much of a processor the benchmark got, and this does not.
//
// The profile is of BenchmarkSpin in the module Sources holds, run for a
// second: 109 samples, 1.09 s of cpu, 1.03 s of it flat in Spin and 1.08 s
// under it, 940 ms of that on line 7 of spin.go and 90 ms on line 6. It was
// captured with -trimpath, so it names the module's files by the module's
// path, and Save writes them as files of the folder a test has them in.
package pproftest

import (
	"bytes"
	"compress/gzip"
	_ "embed"
	"encoding/binary"
	"encoding/json/v2"
	"io"
	"os"
	"path/filepath"
	"testing"
	"time"
)

// ID is the ID Save gives the capture.
const ID = "5b1a7e57"

// module is the path the profile names the module's files under.
const module = "example.com/spin/"

//go:embed spin.pprof
var profile []byte

// Sources is the module the profile is of, by the paths of its files.
var Sources = map[string]string{
	"go.mod":       "module example.com/spin\n\ngo 1.24\n",
	"spin.go":      "package spin\n\n//go:noinline\nfunc Spin(n int) int {\n\ttotal := 0\n\tfor i := range n {\n\t\ttotal += i % 7\n\t}\n\treturn total\n}\n",
	"spin_test.go": "package spin\n\nimport \"testing\"\n\nfunc TestSpin(t *testing.T) {\n\tif Spin(8) != 21 {\n\t\tt.Fatal(Spin(8))\n\t}\n}\n\nfunc BenchmarkSpin(b *testing.B) {\n\tfor range b.N {\n\t\tSpin(1_000_000)\n\t}\n}\n",
}

// Save saves the profile in a server's folder of profiles as one captured
// just now of the module in dir, which holds Sources, by go test . -bench
// Spin there.
func Save(tb testing.TB, profiles, dir string) {
	tb.Helper()
	read, err := gzip.NewReader(bytes.NewReader(profile))
	if err != nil {
		tb.Fatal(err)
	}
	plain, err := io.ReadAll(read)
	if err != nil {
		tb.Fatal(err)
	}
	var packed bytes.Buffer
	pack := gzip.NewWriter(&packed)
	if _, err := pack.Write(renamed(plain, module, dir+string(filepath.Separator))); err != nil {
		tb.Fatal(err)
	}
	if err := pack.Close(); err != nil {
		tb.Fatal(err)
	}
	capture, err := json.Marshal(map[string]any{
		"id": ID, "kind": "cpu", "runner": "go", "folder": dir, "paths": ".", "bench": "Spin",
		"command":     "go test -json -o {tmp}/test -cpuprofile={tmp}/profile.pprof -bench Spin -run '^$' .",
		"captured_at": time.Now().UTC(), "bytes": packed.Len(), "reader": "pprof",
		"ran": map[string]any{
			"counts":     map[string]int{"passed": 0, "failed": 0, "skipped": 0},
			"benchmarks": []any{map[string]any{"name": "BenchmarkSpin", "runs": 2982, "each": "403811 ns/op"}},
			"exit":       0, "elapsed_ms": 1521,
		},
	})
	if err != nil {
		tb.Fatal(err)
	}
	held := filepath.Join(profiles, ID)
	if err := os.MkdirAll(held, 0o700); err != nil {
		tb.Fatal(err)
	}
	for name, written := range map[string][]byte{"profile.pprof": packed.Bytes(), "capture.json": capture} {
		if err := os.WriteFile(filepath.Join(held, name), written, 0o600); err != nil {
			tb.Fatal(err)
		}
	}
}

// renamed is a profile, as pprof writes one before it is compressed, with
// each string of its table that begins with from beginning with to. The
// table is field 6 of the message, and every field is copied as it is read.
func renamed(profile []byte, from, to string) []byte {
	var out []byte
	for len(profile) > 0 {
		key, n := binary.Uvarint(profile)
		out, profile = append(out, profile[:n]...), profile[n:]
		switch key & 7 {
		case 0:
			_, n := binary.Uvarint(profile)
			out, profile = append(out, profile[:n]...), profile[n:]
		case 1:
			out, profile = append(out, profile[:8]...), profile[8:]
		case 5:
			out, profile = append(out, profile[:4]...), profile[4:]
		default:
			size, n := binary.Uvarint(profile)
			value := profile[n : n+int(size)] //nolint:gosec // G115: the length of a field of a file of this package.
			profile = profile[n+int(size):]   //nolint:gosec // G115: the same.
			if under, ok := bytes.CutPrefix(value, []byte(from)); ok && key>>3 == 6 {
				value = append([]byte(to), under...)
			}
			out = append(binary.AppendUvarint(out, uint64(len(value))), value...)
		}
	}
	return out
}
