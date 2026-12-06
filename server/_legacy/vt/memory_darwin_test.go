package vt

import (
	"syscall"
	"testing"
	"unsafe"
)

type rusageInfoV0 struct {
	uuid             [16]byte
	userTime         uint64
	systemTime       uint64
	pkgIdleWkups     uint64
	interruptWkups   uint64
	pageins          uint64
	wiredSize        uint64
	residentSize     uint64
	physFootprint    uint64
	procStartAbstime uint64
	procExitAbstime  uint64
}

func processMemory(b *testing.B) memory {
	b.Helper()

	const (
		procInfoCallPIDRusage = 9
		rusageInfoFlavorV0    = 0
	)

	var info rusageInfoV0

	_, _, errno := syscall.Syscall6(
		syscall.SYS_PROC_INFO,
		procInfoCallPIDRusage,
		uintptr(syscall.Getpid()),
		rusageInfoFlavorV0,
		0,
		uintptr(unsafe.Pointer(&info)),
		0,
	)
	if errno != 0 {
		b.Fatal(errno)
	}

	return memory{rss: int64(info.residentSize), footprint: int64(info.physFootprint)}
}
