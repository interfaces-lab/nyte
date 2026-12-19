package power

/*
#cgo LDFLAGS: -framework IOKit -framework CoreFoundation
#include <CoreFoundation/CoreFoundation.h>
#include <IOKit/pwr_mgt/IOPMLib.h>

static IOReturn awakeHold(IOPMAssertionID *id) {
	CFStringRef reason = CFSTR("Nyte: a paired device is connected or an agent is working");
	return IOPMAssertionCreateWithName(kIOPMAssertionTypePreventUserIdleSystemSleep, kIOPMAssertionLevelOn, reason, id);
}

static IOReturn awakeRelease(IOPMAssertionID id) {
	return IOPMAssertionRelease(id);
}
*/
import "C"

import "fmt"

// Awake keeps the Mac from going to sleep on its own while it holds. A closed
// lid or a sleep the user asks for still sleeps it. One goroutine owns it.
type Awake struct {
	// id is the assertion held, or kIOPMNullAssertionID, which is 0.
	id C.IOPMAssertionID
}

// Set holds the Mac awake or lets it go. Setting what it already is does
// nothing.
func (a *Awake) Set(hold bool) error {
	if hold == (a.id != C.kIOPMNullAssertionID) {
		return nil
	}
	if !hold {
		rc := C.awakeRelease(a.id)
		a.id = C.kIOPMNullAssertionID
		if rc != C.kIOReturnSuccess {
			return fmt.Errorf("IOPMAssertionRelease failed: %#x", uint32(rc))
		}
		return nil
	}
	id := C.IOPMAssertionID(C.kIOPMNullAssertionID)
	if rc := C.awakeHold(&id); rc != C.kIOReturnSuccess {
		return fmt.Errorf("IOPMAssertionCreateWithName failed: %#x", uint32(rc))
	}
	a.id = id
	return nil
}
