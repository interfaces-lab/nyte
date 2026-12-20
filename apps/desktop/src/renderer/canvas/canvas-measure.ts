import {
  CANVAS_DEFAULT_HEIGHT,
  libraryResult,
  readShellMessage,
  readState,
} from "@nyte-ai/canvas/protocol";
import type { CanvasClientRenderParams, CanvasClientRenderResult } from "@nyte-ai/sdk/server";
import { canvasFrameEffects } from "./canvas-frame.ts";
import { loadCanvasShell } from "./canvas-shell.ts";
import { currentCanvasTheme, hostContext, hostInfo } from "./canvas-theme.ts";

const CHAT_WIDTH_THE_AGENT_IS_TOLD = 808;
const SETTLED_AFTER_LAST_CHANGE_MS = 400;
const SETTLED_WHILE_STILL_BLANK_MS = 3000;
const DRAW_TIMEOUT_MS = 10_000;

/**
 * NEW GLUE, the desktop's half of the server's `canvas.render` callback, standing in for the old
 * host's measuring preview: draws the canvas once out of sight at the chat's width, then answers
 * with the height it settled at and what failed to load or render, for the model to fix.
 */
export async function drawCanvasOutOfSight(
  params: CanvasClientRenderParams,
  signal: AbortSignal,
): Promise<CanvasClientRenderResult> {
  const shell = await loadCanvasShell();
  signal.throwIfAborted();

  const frame = document.createElement("iframe");
  frame.sandbox.add("allow-scripts");
  frame.referrerPolicy = "no-referrer";
  frame.tabIndex = -1;
  frame.title = params.title;
  frame.setAttribute("aria-hidden", "true");
  Object.assign(frame.style, {
    position: "fixed",
    insetBlockStart: "0",
    insetInlineStart: "0",
    width: `${String(CHAT_WIDTH_THE_AGENT_IS_TOLD)}px`,
    height: `${String(params.height ?? CANVAS_DEFAULT_HEIGHT)}px`,
    border: "0",
    opacity: "0",
    pointerEvents: "none",
    zIndex: "-1",
  });

  const state = readState(params.state);
  const seed = state === undefined ? {} : { state };
  const errors: string[] = [];
  let height: number | undefined;
  const done = Promise.withResolvers<void>();
  let settle: ReturnType<typeof setTimeout> | undefined;
  const settleLater = (wait = SETTLED_AFTER_LAST_CHANGE_MS): void => {
    clearTimeout(settle);
    settle = setTimeout(done.resolve, wait);
  };
  const deadline = setTimeout(done.resolve, DRAW_TIMEOUT_MS);
  const stop = (): void => done.reject(signal.reason);

  const receive = (event: MessageEvent<unknown>): void => {
    const message = readShellMessage(event.data);

    if (event.source !== frame.contentWindow || message === undefined) return;

    for (const effect of canvasFrameEffects(message, {
      hostInfo: hostInfo(),
      hostContext: hostContext(currentCanvasTheme()),
      module: { runtime: params.runtime, code: params.code, title: params.title, ...seed },
    })) {
      switch (effect.kind) {
        case "post":
          frame.contentWindow?.postMessage(effect.message, "*");
          break;
        case "rendered":
          settleLater(SETTLED_WHILE_STILL_BLANK_MS);
          break;
        case "height":
          height = effect.height;
          settleLater();
          break;
        case "library":
          frame.contentWindow?.postMessage(
            libraryResult(effect.name, shell.libraries[effect.name]),
            "*",
          );
          break;
        case "error":
          if (!errors.includes(effect.message)) errors.push(effect.message);
          settleLater();
          break;
        case "open-link":
        case "act":
        case "state":
          break;
      }
    }
  };

  window.addEventListener("message", receive);
  signal.addEventListener("abort", stop, { once: true });
  frame.src = shell.url;
  document.body.append(frame);

  try {
    await done.promise;
  } finally {
    clearTimeout(settle);
    clearTimeout(deadline);
    signal.removeEventListener("abort", stop);
    window.removeEventListener("message", receive);
    frame.remove();
  }

  return {
    ...(errors.length > 0 ? { errors } : {}),
    ...(height === undefined || errors.length > 0 ? {} : { height }),
  };
}
