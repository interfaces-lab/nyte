/** The inbox and its home bar share one scroll position tracker per screen. */
export type HomeBarScroll = ReturnType<typeof createHomeBarScroll>;

const HIDE_DISTANCE = 44;

const SHOW_DISTANCE = 12;

/** Hides the middle tools on a deliberate scroll and restores them on a short reversal. */
export function createHomeBarScroll() {
  const listeners = new Set<() => void>();
  let hidden = false;
  let anchor: number | undefined;

  const setHidden = (next: boolean) => {
    if (hidden === next) return;
    hidden = next;
    for (const listener of listeners) listener();
  };

  return {
    compact: () => hidden,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    begin(offset: number) {
      anchor = Math.max(0, offset);
    },
    reset: () => {
      anchor = undefined;
      setHidden(false);
    },
    end: () => {
      anchor = undefined;
    },
    scroll(offset: number, maxOffset: number) {
      const y = Math.max(0, Math.min(offset, maxOffset));
      if (y === 0) setHidden(false);
      if (anchor === undefined) return;
      anchor = hidden ? Math.min(maxOffset, Math.max(anchor, y)) : Math.min(anchor, y);
      if (hidden ? anchor - y >= SHOW_DISTANCE : y - anchor >= HIDE_DISTANCE) {
        anchor = y;
        setHidden(!hidden);
      }
    },
  };
}
