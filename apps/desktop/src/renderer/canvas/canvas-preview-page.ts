import { applyDisplayMode } from "@nyte-ai/ui/appearance";
import { libraryResult, readShellMessage } from "@nyte-ai/canvas/protocol";
import { CANVAS_PREVIEW_DRIVER } from "../../shared/canvas-preview.ts";
import type { CanvasPreviewRequest } from "../../shared/canvas-preview.ts";
import { canvasFrameEffects } from "./canvas-frame.ts";
import type { CanvasPost } from "./canvas-frame.ts";
import { loadCanvasShell } from "./canvas-shell.ts";

const SETTLE_TIMEOUT_MS = 8000;
const SETTLE_QUIET_MS = 400;
const START_TIMEOUT_MS = 10_000;

interface Drawing {
  height: number;
  changed: number;
  readonly errors: { readonly phase: "load" | "render"; readonly message: string }[];
  readonly held: CanvasPost[];
  released: boolean;
}

/**
 * NEW GLUE, the old preview harness for a window of its own: main loads the app's page with the
 * preview query, and this page draws one canvas in the frame the transcript draws it in. It holds
 * the canvas until main has armed the frame, then reports its height and errors once they settle.
 */
export function startCanvasPreviewPage(): void {
  const root = document.documentElement;
  root.style.background = "var(--nyte-bg-base)";
  root.style.overflow = "hidden";
  let drawing: Drawing | undefined;
  let frame: HTMLIFrameElement | undefined;

  const post = (message: CanvasPost): void => frame?.contentWindow?.postMessage(message, "*");

  const open = async (request: Omit<CanvasPreviewRequest, "id">): Promise<boolean> => {
    applyDisplayMode(request.hostContext.theme);
    const shell = await loadCanvasShell();
    const current: Drawing = { height: 0, changed: 0, errors: [], held: [], released: false };
    const started = Promise.withResolvers<boolean>();
    const element = document.createElement("iframe");
    element.sandbox.add("allow-scripts");
    element.referrerPolicy = "no-referrer";
    element.title = request.module.title;
    Object.assign(element.style, {
      position: "fixed",
      inset: "0",
      width: "100%",
      height: "100%",
      border: "0",
      background: "transparent",
    });

    window.addEventListener("message", (event: MessageEvent<unknown>) => {
      const message = readShellMessage(event.data);

      if (event.source !== element.contentWindow || message === undefined) return;

      for (const effect of canvasFrameEffects(message, {
        hostInfo: request.hostInfo,
        hostContext: request.hostContext,
        module: request.module,
      })) {
        switch (effect.kind) {
          case "post":
            if (message.kind === "initialized" && !current.released) {
              current.held.push(effect.message);
            } else {
              post(effect.message);
            }
            break;
          case "rendered":
            started.resolve(true);
            break;
          case "height":
            current.height = effect.height;
            current.changed = performance.now();
            break;
          case "library":
            post(libraryResult(effect.name, shell.libraries[effect.name]));
            break;
          case "error":
            if (!current.errors.some((error) => error.message === effect.message)) {
              current.errors.push({ phase: effect.phase, message: effect.message });
            }
            current.changed = performance.now();
            break;
          case "open-link":
          case "act":
          case "state":
            break;
        }
      }
    });

    drawing = current;
    frame = element;
    element.src = shell.url;
    document.body.append(element);
    setTimeout(() => started.resolve(false), START_TIMEOUT_MS);

    return started.promise;
  };

  const render = (): void => {
    if (drawing === undefined) return;
    drawing.released = true;

    for (const message of drawing.held.splice(0)) post(message);
  };

  const settle = (): Promise<{ readonly height: number; readonly errors: Drawing["errors"] }> =>
    new Promise((resolve) => {
      const since = performance.now();

      const check = (): void => {
        const now = performance.now();
        const height = drawing?.height ?? 0;
        const errors = drawing?.errors ?? [];
        const quiet = now - Math.max(drawing?.changed ?? 0, since) > SETTLE_QUIET_MS;

        if ((quiet && (height > 0 || errors.length > 0)) || now - since > SETTLE_TIMEOUT_MS) {
          resolve({ height, errors: [...errors] });
        } else setTimeout(check, 50);
      };

      check();
    });

  Object.defineProperty(globalThis, CANVAS_PREVIEW_DRIVER, { value: { open, render, settle } });
}
