package vt

import (
	"os"
	"strconv"
	"strings"
	"testing"
)

func processMemory(b *testing.B) memory {
	b.Helper()

	statm, err := os.ReadFile("/proc/self/statm")
	if err != nil {
		b.Fatal(err)
	}

	residentPages, err := strconv.ParseInt(strings.Fields(string(statm))[1], 10, 64)
	if err != nil {
		b.Fatal(err)
	}

	return memory{rss: residentPages * int64(os.Getpagesize())}
}
