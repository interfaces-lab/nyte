#pragma once

#include <IOKit/pwr_mgt/IOPMLib.h>
#include <dispatch/dispatch.h>
#include <stdint.h>

typedef struct {
	uintptr_t handle;
	io_connect_t root;
	IONotificationPortRef port;
	io_object_t notifier;
	dispatch_queue_t queue;
} powerWatcher;

powerWatcher *powerWatch(uintptr_t handle);
void powerUnwatch(powerWatcher *w);
