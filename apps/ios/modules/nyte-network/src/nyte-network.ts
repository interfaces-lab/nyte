import { requireNativeModule } from "expo";
import type { NativeModule } from "expo";

/**
 * The phone's network path. `interfaces` is a stable fingerprint of the interfaces it can use,
 * each one's type and name, sorted and joined, such as `cellular:pdp_ip0,wifi:en0`. It changes
 * when the phone moves between Wi-Fi and cellular, and stays the same when the system repeats a
 * path.
 */
export interface NetworkPath {
  readonly satisfied: boolean;
  readonly interfaces: string;
}

declare class NyteNetworkModule extends NativeModule<{
  onChange(path: NetworkPath): void;
}> {
  current(): NetworkPath | null;
}

const native = requireNativeModule<NyteNetworkModule>("NyteNetwork");

export const networkPaths = {
  /**
   * Calls `listener` with the current path once as soon as it subscribes, then on every update.
   * The native monitor reports to the first listener when it starts; a later one gets the path
   * last reported.
   */
  addListener(event: "onChange", listener: (path: NetworkPath) => void): { remove(): void } {
    const first = native.listenerCount(event) === 0;
    const subscription = native.addListener(event, listener);
    const now = first ? null : native.current();
    let live = true;

    if (now !== null) {
      queueMicrotask(() => {
        if (live) listener(now);
      });
    }

    return {
      remove: () => {
        live = false;
        subscription.remove();
      },
    };
  },
};
