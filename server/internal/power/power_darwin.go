package power

/*
#cgo LDFLAGS: -framework IOKit
#include "power_darwin.h"
*/
import "C"

import (
	"context"
	"errors"
	"runtime/cgo"
)

// watcher holds the functions Watch calls. C reaches it through a cgo handle.
type watcher struct {
	sleep, wake func()
}

// Watch calls sleep when the Mac is about to sleep and wake once it has woken,
// until ctx ends, and then returns nil. The Mac waits for sleep to return
// before it sleeps, for up to 30 seconds. sleep and wake run one at a time on
// a system queue. Watch returns an error at once when macOS won't send it
// power notifications.
func Watch(ctx context.Context, sleep, wake func()) error {
	handle := cgo.NewHandle(&watcher{sleep: sleep, wake: wake})
	defer handle.Delete()

	w := C.powerWatch(C.uintptr_t(handle))
	if w == nil {
		return errors.New("IORegisterForSystemPower failed")
	}

	<-ctx.Done()
	C.powerUnwatch(w)

	return nil
}

// powerChanged is called from C when the Mac is about to sleep, with sleeping
// set, or has woken.
//
//export powerChanged
func powerChanged(handle C.uintptr_t, sleeping C.int) {
	w := cgo.Handle(handle).Value().(*watcher) //nolint:forcetypeassert // Watch makes the only handles.
	if sleeping != 0 {
		w.sleep()
	} else {
		w.wake()
	}
}
