import { useRef, useState } from "react";

export interface TabRoom {
  readonly width: number;
  readonly active: number;
  readonly tab: number;
}

type Attach = (element: HTMLElement | null) => (() => void) | undefined;

export function fittingTabs(room: TabRoom | undefined, inactive: number): number {
  if (room === undefined || room.active + inactive * room.tab <= room.width) return inactive;

  return Math.max(0, Math.floor((room.width - room.active) / room.tab));
}

export function useTabRoom(
  measure: (strip: HTMLElement) => TabRoom | undefined,
): readonly [room: TabRoom | undefined, attachStrip: Attach, attachActive: Attach] {
  const [room, setRoom] = useState<TabRoom>();
  const strip = useRef<HTMLElement>(null);

  const [attach] = useState(() => {
    const update = (): void => {
      const next = strip.current === null ? undefined : measure(strip.current);

      setRoom((current) =>
        current !== undefined &&
        next !== undefined &&
        current.width === next.width &&
        current.active === next.active &&
        current.tab === next.tab
          ? current
          : next,
      );
    };

    const watch: Attach = (element) => {
      if (element === null) return undefined;
      const observer = new ResizeObserver(update);
      observer.observe(element);

      return () => observer.disconnect();
    };

    const attachStrip: Attach = (element) => {
      strip.current = element;
      const stop = watch(element);

      return () => {
        stop?.();
        strip.current = null;
      };
    };

    return { strip: attachStrip, active: watch };
  });

  return [room, attach.strip, attach.active];
}

export function pixels(length: string): number {
  return Math.ceil(Number.parseFloat(length) || 0);
}
