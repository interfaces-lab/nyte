package terminal

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"testing"

	"github.com/interfaces-lab/nyte/server/blocks"
	"github.com/interfaces-lab/nyte/server/proto"
)

type benchHost struct{ exited chan struct{} }

func (h benchHost) Emit(name string, _ any) {
	if name == "child_exited" {
		close(h.exited)
	}
}

func (benchHost) SetStatus(proto.BlockStatus, error) {}

func startTerminal(b *testing.B, command ...string) (*Terminal, benchHost) {
	b.Helper()
	options, err := json.Marshal(Options{Command: command, Rows: 24, Cols: 80})
	if err != nil {
		b.Fatal(err)
	}
	host := benchHost{exited: make(chan struct{})}
	block, err := Creator{}.Create(b.Context(), blocks.CreateParams{Options: options, Host: host})
	if err != nil {
		b.Fatal(err)
	}
	b.Cleanup(func() { _ = block.Close() })
	t, ok := block.(*Terminal)
	if !ok {
		b.Fatalf("Create returned %T", block)
	}
	return t, host
}

func buildLog(lines int) []byte {
	var out bytes.Buffer
	for i := range lines {
		fmt.Fprintf(&out, "\x1b[2m%6d\x1b[0m \x1b[3%dm[build]\x1b[0m compiling packages/core/src/file-%d.ts\r\n", i, 1+i%6, i)
	}
	return out.Bytes()
}

func BenchmarkAttach(b *testing.B) {
	for _, lines := range []int{24, 10_000} {
		b.Run(fmt.Sprintf("%d-lines", lines), func(b *testing.B) {
			t, _ := startTerminal(b, "/bin/sh", "-c", "exec sleep 3600")
			t.vt.Write(buildLog(lines))
			ctx := context.Background()
			for b.Loop() {
				s, err := t.OpenStream(ctx, proto.DataTerminalV1)
				if err != nil {
					b.Fatal(err)
				}
				for range 3 {
					if _, err := s.Next(ctx); err != nil {
						b.Fatal(err)
					}
				}
				_ = s.Close()
			}
		})
	}
}

func BenchmarkPTYThroughput(b *testing.B) {
	log := buildLog(400_000)
	path := filepath.Join(b.TempDir(), "build.log")
	if err := os.WriteFile(path, log, 0o600); err != nil {
		b.Fatal(err)
	}
	b.SetBytes(int64(len(log)))
	for b.Loop() {
		t, host := startTerminal(b, "/bin/cat", path)
		s, err := t.OpenStream(b.Context(), proto.DataTerminalV1)
		if err != nil {
			b.Fatal(err)
		}
		go func() {
			for {
				if _, err := s.Next(context.Background()); err != nil {
					return
				}
			}
		}()
		<-host.exited
		_ = t.Close()
	}
}
