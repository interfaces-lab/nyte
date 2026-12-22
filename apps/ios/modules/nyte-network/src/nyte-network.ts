import { requireNativeModule } from "expo";
import type { NativeModule } from "expo";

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
