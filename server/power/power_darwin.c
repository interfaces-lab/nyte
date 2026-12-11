#include "power_darwin.h"

#include <IOKit/IOMessage.h>
#include <stdlib.h>

extern void powerChanged(uintptr_t handle, int sleeping);

static void changed(void *refcon, io_service_t service, natural_t message, void *argument) {
	powerWatcher *w = refcon;

	switch (message) {
	case kIOMessageCanSystemSleep:
		IOAllowPowerChange(w->root, (intptr_t)argument);
		break;
	case kIOMessageSystemWillSleep:
		powerChanged(w->handle, 1);
		IOAllowPowerChange(w->root, (intptr_t)argument);
		break;
	case kIOMessageSystemHasPoweredOn:
		powerChanged(w->handle, 0);
		break;
	}
}

powerWatcher *powerWatch(uintptr_t handle) {
	powerWatcher *w = calloc(1, sizeof *w);
	if (w == NULL) {
		return NULL;
	}

	w->handle = handle;
	w->root = IORegisterForSystemPower(w, &w->port, changed, &w->notifier);
	if (w->root == MACH_PORT_NULL) {
		free(w);
		return NULL;
	}

	w->queue = dispatch_queue_create("ai.nyte.server.power", DISPATCH_QUEUE_SERIAL);
	if (w->queue == NULL) {
		IODeregisterForSystemPower(&w->notifier);
		IOServiceClose(w->root);
		IONotificationPortDestroy(w->port);
		free(w);
		return NULL;
	}
	IONotificationPortSetDispatchQueue(w->port, w->queue);

	return w;
}

static void drained(void *context) {}

void powerUnwatch(powerWatcher *w) {
	IODeregisterForSystemPower(&w->notifier);
	IONotificationPortSetDispatchQueue(w->port, NULL);
	dispatch_sync_f(w->queue, NULL, drained);
	IOServiceClose(w->root);
	IONotificationPortDestroy(w->port);
	dispatch_release(w->queue);
	free(w);
}
