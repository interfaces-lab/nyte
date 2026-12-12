import { elementVariable } from "../lib/element-variable.ts";
import { workbench } from "./tokens.stylex.ts";

const activeWidth = elementVariable("--nyte-active-workbench-width", "500px");

/** Hands the open panel's width to the titlebar, whose workbench tabs sit above the panel. */
export const attachActiveWorkbenchWidth = activeWidth.attach;

export function setActiveWorkbenchWidth(width: number): void {
  activeWidth.set(`${String(width)}px`);
}

export const WORKBENCH_CENTER_WIDTH_MIN = workbench.centerWidthMin;

export const EDITOR_WIDTH_MIN = workbench.editorWidthMin;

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
