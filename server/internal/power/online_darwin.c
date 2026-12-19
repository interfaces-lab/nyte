#include "online_darwin.h"

#include <stdlib.h>

extern void onlineChanged(uintptr_t handle);

onlineWatcher *onlineWatch(uintptr_t handle) {
	onlineWatcher *w = calloc(1, sizeof *w);
	if (w == NULL) {
		return NULL;
	}

	w->monitor = nw_path_monitor_create();
	w->queue = dispatch_queue_create("ai.nyte.server.online", DISPATCH_QUEUE_SERIAL);
	w->cancelled = dispatch_semaphore_create(0);
	if (w->monitor == NULL || w->queue == NULL || w->cancelled == NULL) {
		if (w->monitor != NULL) {
			nw_release(w->monitor);
		}
		if (w->queue != NULL) {
			dispatch_release(w->queue);
		}
		if (w->cancelled != NULL) {
			dispatch_release(w->cancelled);
		}
		free(w);
		return NULL;
	}

	dispatch_semaphore_t cancelled = w->cancelled;
	nw_path_monitor_set_queue(w->monitor, w->queue);
	nw_path_monitor_set_update_handler(w->monitor, ^(nw_path_t path) {
		if (nw_path_get_status(path) == nw_path_status_satisfied) {
			onlineChanged(handle);
		}
	});
	nw_path_monitor_set_cancel_handler(w->monitor, ^{
		dispatch_semaphore_signal(cancelled);
	});
	nw_path_monitor_start(w->monitor);

	return w;
}

void onlineUnwatch(onlineWatcher *w) {
	nw_path_monitor_cancel(w->monitor);
	dispatch_semaphore_wait(w->cancelled, DISPATCH_TIME_FOREVER);
	nw_release(w->monitor);
	dispatch_release(w->queue);
	dispatch_release(w->cancelled);
	free(w);
}
