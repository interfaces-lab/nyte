package tree_test

import (
	"testing"
	"time"

	"github.com/interfaces-lab/nyte/server/tree"
)

func BenchmarkEndEmpty(b *testing.B) {
	t := tree.Tree{Tag: "01900000-0000-7000-8000-000000000001"}
	b.ReportAllocs()
	for b.Loop() {
		if err := t.End(time.Second); err != nil {
			b.Fatal(err)
		}
	}
}
