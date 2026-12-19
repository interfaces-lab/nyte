#pragma once

#include <Network/Network.h>
#include <dispatch/dispatch.h>
#include <stdint.h>

typedef struct {
	nw_path_monitor_t monitor;
	dispatch_queue_t queue;
	dispatch_semaphore_t cancelled;
} onlineWatcher;

onlineWatcher *onlineWatch(uintptr_t handle);
void onlineUnwatch(onlineWatcher *w);
