import { workbench } from "./tokens.stylex.ts";

export const WORKBENCH_CENTER_WIDTH_MIN = workbench.centerWidthMin;

/**
 * The narrowest chat pane that holds the rail's rows: narrower, and the rows, 214px wide, would
 * leave the chat beside them less than the centre's minimum, so the pane gets the icon rail.
 */
export const RAIL_PANE_WIDTH_MIN = WORKBENCH_CENTER_WIDTH_MIN + 214;

export interface WorkbenchWidth {
  readonly pixels: number;
}

export const DEFAULT_WIDTH: WorkbenchWidth = Object.freeze({
  pixels: workbench.widthDefault,
});

interface WorkbenchWidthBounds {
  readonly narrow: boolean;
  readonly min: number;
  readonly max: number;
}

export function workbenchWidthBounds(
  availableWidth: number,
  centerMin: number,
): WorkbenchWidthBounds {
  const width = Math.max(0, Math.floor(availableWidth));

  return Object.freeze({
    narrow: width < workbench.widthMin + centerMin,
    min: workbench.widthMin,
    max: Math.max(workbench.widthMin, width - centerMin),
  });
}

export function workbenchSeparatorValue(
  panelWidth: number,
  stageWidth: number,
  bounds: WorkbenchWidthBounds,
) {
  const percent = (pixels: number): number =>
    stageWidth <= 0 ? 100 : Math.min(100, Math.max(0, Math.round((pixels / stageWidth) * 100)));

  const min = percent(bounds.min);
  const max = percent(bounds.max);

  return { min, max, now: Math.min(max, Math.max(min, percent(panelWidth))) };
}

export function clampWorkbenchWidthToBounds(width: number, bounds: WorkbenchWidthBounds): number {
  const normalized = Number.isFinite(width) ? Math.round(width) : bounds.min;

  return Math.min(bounds.max, Math.max(bounds.min, normalized));
}
