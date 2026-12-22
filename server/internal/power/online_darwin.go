package power

/*
#cgo LDFLAGS: -framework Network
#include "online_darwin.h"
*/
import "C"

import (
	"context"
	"runtime/cgo"
	"sync"
)

func Online(ctx context.Context) {
	ready := make(chan struct{})
	handle := cgo.NewHandle(sync.OnceFunc(func() { close(ready) }))
	defer handle.Delete()

	w := C.onlineWatch(C.uintptr_t(handle))
	if w == nil {
		return
	}
	defer C.onlineUnwatch(w)

	select {
	case <-ready:
	case <-ctx.Done():
	}
}

//export onlineChanged
func onlineChanged(handle C.uintptr_t) {
	cgo.Handle(handle).Value().(func())() //nolint:forcetypeassert // Online makes the only handles.
}
