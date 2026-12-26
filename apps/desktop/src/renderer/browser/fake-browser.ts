import type { BrowserBridge, BrowserEvent } from "../../shared/browser-contract.ts";

interface FakeBrowser {
  readonly bridge: BrowserBridge;
  readonly hear: (event: BrowserEvent) => void;
  readonly listening: () => number;
}

export function fakeBrowser(): FakeBrowser {
  const listeners = new Set<(event: BrowserEvent) => void>();
  const answer = (): Promise<never> => Promise.reject(new Error("not in this test"));
  const bridge: BrowserBridge = {
    open: answer,
    navigate: answer,
    menu: answer,
    perform: answer,
    close: answer,
    design: answer,
    share: answer,
    emulate: answer,
    excerpt: answer,
    find: answer,
    download: answer,
    cancelDownload: answer,
    login: answer,
    history: answer,
    forgetHistory: answer,
    shield: answer,
    focusWindow: () => undefined,
    guests: () => Promise.resolve([]),
    attach: () => Promise.resolve(),
    setShown: () => undefined,
    onEvent: (listener) => {
      listeners.add(listener);

      return () => listeners.delete(listener);
    },
  };

  return {
    bridge,
    hear: (event) => {
      for (const listener of listeners) listener(event);
    },
    listening: () => listeners.size,
  };
}
