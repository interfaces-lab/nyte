// Written by kit/boards.mjs from kit/scenes/chat-canvas.mjs.
import { Canvas as CanvasDrawn } from "../kit/out/scenes/canvas.js";
import { CanvasSuperseded as CanvasSupersededDrawn } from "../kit/out/scenes/canvas-superseded.js";
import { CanvasDrafting as CanvasDraftingDrawn } from "../kit/out/scenes/canvas-drafting.js";
import { CanvasLoading as CanvasLoadingDrawn } from "../kit/out/scenes/canvas-loading.js";
import { CanvasMissing as CanvasMissingDrawn } from "../kit/out/scenes/canvas-missing.js";
import { CanvasTooNew as CanvasTooNewDrawn } from "../kit/out/scenes/canvas-too-new.js";
import { CanvasRenderError as CanvasRenderErrorDrawn } from "../kit/out/scenes/canvas-render-error.js";
import { CanvasInline as CanvasInlineDrawn } from "../kit/out/scenes/canvas-inline.js";
import { CanvasInlineFailed as CanvasInlineFailedDrawn } from "../kit/out/scenes/canvas-inline-failed.js";
import { CanvasTab as CanvasTabDrawn } from "../kit/out/scenes/canvas-tab.js";
import { CanvasTabMissing as CanvasTabMissingDrawn } from "../kit/out/scenes/canvas-tab-missing.js";
import { CanvasTabTooNew as CanvasTabTooNewDrawn } from "../kit/out/scenes/canvas-tab-too-new.js";
import { CanvasTabRenderError as CanvasTabRenderErrorDrawn } from "../kit/out/scenes/canvas-tab-render-error.js";

export function Canvas() {
  return <CanvasDrawn />;
}

export function CanvasSuperseded() {
  return <CanvasSupersededDrawn />;
}

export function CanvasDrafting() {
  return <CanvasDraftingDrawn />;
}

export function CanvasLoading() {
  return <CanvasLoadingDrawn />;
}

export function CanvasMissing() {
  return <CanvasMissingDrawn />;
}

export function CanvasTooNew() {
  return <CanvasTooNewDrawn />;
}

export function CanvasRenderError() {
  return <CanvasRenderErrorDrawn />;
}

export function CanvasInline() {
  return <CanvasInlineDrawn />;
}

export function CanvasInlineFailed() {
  return <CanvasInlineFailedDrawn />;
}

export function CanvasTab() {
  return <CanvasTabDrawn />;
}

export function CanvasTabMissing() {
  return <CanvasTabMissingDrawn />;
}

export function CanvasTabTooNew() {
  return <CanvasTabTooNewDrawn />;
}

export function CanvasTabRenderError() {
  return <CanvasTabRenderErrorDrawn />;
}
