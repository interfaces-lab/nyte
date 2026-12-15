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
  options: { readonly center: boolean; readonly rtl: boolean; readonly reach: number },
): Edge | "center" | undefined {
  if (rect.width <= 0 || rect.height <= 0) return undefined;
  const x = (point.x - rect.left) / rect.width;
  const y = (point.y - rect.top) / rect.height;
  const beyondX = options.reach / rect.width;
  const beyondY = options.reach / rect.height;

  if (x < -beyondX || x > 1 + beyondX || y < -beyondY || y > 1 + beyondY) return undefined;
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

/**
 * The shown pane of a `PaneLayout` element under a point, and the zone the point is in. Each pane
 * reaches half the layout's gap past its box, so a point between two panes still lands on one.
 */
export function dropAt(
  layout: HTMLElement,
  point: Point,
  options: { readonly center: boolean },
): DropHit | undefined {
  const rtl = getComputedStyle(layout).direction === "rtl";
  const reach = Number(layout.dataset.nyteGap ?? 0) / 2;

  for (const host of layout.querySelectorAll<HTMLElement>(
    ":scope > [data-nyte-pane][data-shown]",
  )) {
    const pane = host.dataset.nytePane;
    const group = host.dataset.nyteGroup;

    if (pane === undefined || group === undefined) continue;
    const edge = zoneAt(host.getBoundingClientRect(), point, {
      center: options.center,
      rtl,
      reach,
    });

    if (edge !== undefined) return { pane, group, edge };
  }

  return undefined;
}
