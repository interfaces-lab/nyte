package machine

/*
#cgo LDFLAGS: -framework SystemConfiguration -framework CoreFoundation
#include <CoreFoundation/CoreFoundation.h>
#include <SystemConfiguration/SystemConfiguration.h>

static Boolean machineName(char *into, CFIndex size) {
	CFStringRef name = SCDynamicStoreCopyComputerName(NULL, NULL);
	if (name == NULL) {
		return false;
	}
	Boolean ok = CFStringGetCString(name, into, size, kCFStringEncodingUTF8);
	CFRelease(name);
	return ok;
}
*/
import "C"

// Name returns what the owner calls the machine, such as Studio or Ada's
// MacBook Pro: the computer name in the Mac's Sharing settings. When the Mac
// has none, Name returns the host name up to its first dot.
func Name() string {
	var text [256]C.char
	if C.machineName(&text[0], C.CFIndex(len(text))) == 0 {
		return hostName()
	}
	return C.GoString(&text[0])
}
