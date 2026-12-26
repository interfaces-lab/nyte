import { readFileSync, writeFileSync } from "node:fs";
import { Type } from "typebox";
import { Value } from "typebox/value";
import { fitBounds, insideRect } from "./code-window-layout.ts";
import type { Rect, Size } from "./code-window-layout.ts";

/** Bounds kept as JSON, or undefined when they are too small or no screen shows them any more. */
export function keptBounds(
  text: string | undefined,
  workAreas: readonly Rect[],
  least: Size,
): Rect | undefined {
  let parsed: unknown;

  try {
    parsed = text === undefined ? undefined : JSON.parse(text);
  } catch {
    return undefined;
  }
  const Bounds = Type.Object({
    x: Type.Number(),
    y: Type.Number(),
    width: Type.Number({ minimum: least.width }),
    height: Type.Number({ minimum: least.height }),
  });

  if (!Value.Check(Bounds, parsed)) return undefined;
  const { x, y, width, height } = parsed;

  const centre = { x: x + width / 2, y: y + height / 2 };
  const area = workAreas.find((each) => insideRect(centre, each));

  return area === undefined ? undefined : fitBounds({ x, y, width, height }, area);
}

export interface BoundsKeeper {
  bounds(): Rect | undefined;
  /** Keeps where the window is when it closes, for the next one. */
  follow(window: {
    getNormalBounds(): Rect;
    on(event: "close", listener: () => void): unknown;
  }): void;
}

export function boundsKeeper(
  path: string,
  { workAreas, least }: { readonly workAreas: () => readonly Rect[]; readonly least: Size },
): BoundsKeeper {
  return {
    bounds() {
      try {
        return keptBounds(readFileSync(path, "utf8"), workAreas(), least);
      } catch {
        return undefined;
      }
    },
    follow(window) {
      window.on("close", () => {
        const text = JSON.stringify(window.getNormalBounds());

        if (keptBounds(text, workAreas(), least) === undefined) return;
        try {
          writeFileSync(path, text, { mode: 0o600 });
        } catch (cause) {
          console.error("Couldn't keep the window's place", cause);
        }
      });
    },
  };
}
