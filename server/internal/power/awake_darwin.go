package power

/*
#cgo LDFLAGS: -framework IOKit -framework CoreFoundation
#include <CoreFoundation/CoreFoundation.h>
#include <IOKit/ps/IOPowerSources.h>
#include <IOKit/pwr_mgt/IOPMLib.h>

static IOReturn awakeHold(IOPMAssertionID *id) {
	CFStringRef reason = CFSTR("Nyte: keeping the Mac awake for agents and paired devices");
	return IOPMAssertionCreateWithName(kIOPMAssertionTypePreventUserIdleSystemSleep, kIOPMAssertionLevelOn, reason, id);
}

static IOReturn awakeRelease(IOPMAssertionID id) {
	return IOPMAssertionRelease(id);
}
*/
import "C"

import "fmt"

func PluggedIn() bool {
	return C.IOPSGetTimeRemainingEstimate() == C.kIOPSTimeRemainingUnlimited
}

type Awake struct {
	id C.IOPMAssertionID
}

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
