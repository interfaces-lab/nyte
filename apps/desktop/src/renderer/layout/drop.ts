import type { Edge } from "./tree.ts";

/** Where a drag over a layout would land: beside a pane at one edge, or in its centre. */
export interface DropHit {
  readonly pane: string;
  readonly group: string;
  readonly edge: Edge | "center";
}

export interface Point {
  readonly x: number;
  readonly y: number;
}

export interface Rect {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

const CENTER = 0.375;

function zoneAt(
  rect: Rect,
  point: Point,
  options: { readonly center: boolean; readonly rtl: boolean },
): Edge | "center" | undefined {
  if (rect.width <= 0 || rect.height <= 0) return undefined;
  const x = (point.x - rect.left) / rect.width;
  const y = (point.y - rect.top) / rect.height;

  if (x < 0 || x > 1 || y < 0 || y > 1) return undefined;
  const left: Edge = options.rtl ? "end" : "start";
  const right: Edge = options.rtl ? "start" : "end";

  const distances: readonly (readonly [Edge, number])[] = [
    [left, x],
    [right, 1 - x],
    ["top", y],
    ["bottom", 1 - y],
  ];

  const [edge, distance] = distances.reduce((best, next) => (next[1] < best[1] ? next : best));

  return options.center && distance > CENTER ? "center" : edge;
}

/** The shown pane of a `PaneLayout` element under a point, and the zone the point is in. */
export function dropAt(
  layout: HTMLElement,
  point: Point,
  options: { readonly center: boolean },
): DropHit | undefined {
  const rtl = getComputedStyle(layout).direction === "rtl";

  for (const host of layout.querySelectorAll<HTMLElement>(
    ":scope > [data-nyte-pane][data-shown]",
  )) {
    const pane = host.dataset.nytePane;
    const group = host.dataset.nyteGroup;

    if (pane === undefined || group === undefined) continue;
    const edge = zoneAt(host.getBoundingClientRect(), point, { center: options.center, rtl });

    if (edge !== undefined) return { pane, group, edge };
  }

  return undefined;
}
