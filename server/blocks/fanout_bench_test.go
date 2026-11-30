package blocks

import (
	"context"
	"testing"
)

func BenchmarkFanoutPublish1Sub(b *testing.B) {
	benchmarkFanoutPublish(b, 1)
}

func BenchmarkFanoutPublish4Subs(b *testing.B) {
	benchmarkFanoutPublish(b, 4)
}

func benchmarkFanoutPublish(b *testing.B, subs int) {
	b.Helper()
	f := NewFanout()
	defer f.Close()

	total := b.N
	roundEnd := func(n int) bool { return n%fanoutQueue == 0 || n == total }
	rounds := make(chan error, subs)
	for range subs {
		s := f.Open()
		go func() {
			ctx, cancel := context.WithCancel(context.Background())
			defer cancel()
			for read := 1; read <= total; read++ {
				_, err := s.Next(ctx)
				if err != nil || roundEnd(read) {
					rounds <- err
				}
				if err != nil {
					return
				}
			}
		}()
	}

	chunk := Chunk{Bytes: make([]byte, 4096)}
	b.SetBytes(int64(len(chunk.Bytes)))
	b.ReportAllocs()
	b.ResetTimer()

	for sent := 1; sent <= total; sent++ {
		f.Publish(chunk)
		if !roundEnd(sent) {
			continue
		}
		for range subs {
			if err := <-rounds; err != nil {
				b.Fatal(err)
			}
		}
	}
}
