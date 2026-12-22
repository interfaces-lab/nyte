import {
  CANVAS_DEFAULT_HEIGHT,
  checkLayoutNotification,
  libraryResult,
  readShellMessage,
  readState,
} from "@nyte-ai/canvas/protocol";
import type { CanvasLayoutFinding as Finding } from "@nyte-ai/canvas/protocol";
import type {
  CanvasClientRenderParams,
  CanvasClientRenderResult,
  CanvasLayoutFinding,
} from "@nyte-ai/sdk/server";
import { canvasFrameEffects } from "./canvas-frame.ts";
import { loadCanvasShell } from "./canvas-shell.ts";
import { currentCanvasTheme, hostContext, hostInfo } from "./canvas-theme.ts";

const CHAT_WIDTH_THE_AGENT_IS_TOLD = 808;
const SETTLED_AFTER_LAST_CHANGE_MS = 400;
const SETTLED_WHILE_STILL_BLANK_MS = 3000;
const DRAW_TIMEOUT_MS = 10_000;
const PHONE_WIDTH_THE_AGENT_IS_TOLD = 358;
const CHECK_TIMEOUT_MS = 3000;
const FINDINGS_KEPT = 24;

function mergeFindings(
  checks: readonly { readonly width: number; readonly findings: readonly Finding[] }[],
): CanvasLayoutFinding[] {
  const merged = new Map<string, CanvasLayoutFinding>();

  for (const { width, findings } of checks) {
    for (const { at, ...finding } of findings) {
      const key = `${finding.rule} ${finding.message.replaceAll(/-?\d+(?:\.\d+)?(?= px| ×)/gu, "#")}`;
      const seen = merged.get(key);
      const worse =
        seen === undefined ||
        Math.abs(finding.floor - finding.measured) > Math.abs(seen.floor - seen.measured);

      merged.set(key, {
        ...(worse ? { ...finding, ...(at === null ? {} : { at }) } : seen),
        widths: [...(seen?.widths ?? []), width],
      });
    }
  }

  return [...merged.values()].slice(0, FINDINGS_KEPT);
}

/**
 * NEW GLUE, the desktop's half of the server's `canvas.render` callback, standing in for the old
 * host's measuring preview: draws the canvas once out of sight at the chat's width, then answers
 * with the height it settled at and what failed to load or render, for the model to fix. A canvas
 * that drew has its layout checked there and at a phone's width. One that reports no height is in a
 * window the system has stopped drawing, where sizes can't be trusted, so it goes unchecked.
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
    // WARNING: Chromium stops drawing a frame at opacity 0, and the canvas then never hears its width change.
    opacity: "0.001",
    pointerEvents: "none",
    zIndex: "-1",
  });

  const state = readState(params.state);
  const seed = state === undefined ? {} : { state };
  const errors: string[] = [];
  let height: number | undefined;
  let settled = Promise.withResolvers<void>();
  let checked = Promise.withResolvers<readonly Finding[]>();
  const stopped = Promise.withResolvers<never>();
  let settle: ReturnType<typeof setTimeout> | undefined;
  const settleLater = (wait = SETTLED_AFTER_LAST_CHANGE_MS): void => {
    clearTimeout(settle);
    settle = setTimeout(settled.resolve, wait);
  };
  let deadline = setTimeout(settled.resolve, DRAW_TIMEOUT_MS);
  const stop = (): void => stopped.reject(signal.reason);

  const check = async (width: number): Promise<readonly Finding[]> => {
    checked = Promise.withResolvers();
    clearTimeout(deadline);
    deadline = setTimeout(() => {
      settled.resolve();
      checked.resolve([]);
    }, CHECK_TIMEOUT_MS);

    if (width !== CHAT_WIDTH_THE_AGENT_IS_TOLD) {
      settled = Promise.withResolvers();
      frame.style.width = `${String(width)}px`;
      settleLater();
      await Promise.race([settled.promise, stopped.promise]);
    }
    frame.contentWindow?.postMessage(checkLayoutNotification(), "*");

    return Promise.race([checked.promise, stopped.promise]);
  };

  const receive = (event: MessageEvent<unknown>): void => {
    const message = readShellMessage(event.data);

    if (event.source !== frame.contentWindow || message === undefined) return;

    for (const effect of canvasFrameEffects(message, {
      hostInfo: hostInfo(),
      hostContext: hostContext(currentCanvasTheme()),
      module: {
        runtime: params.runtime,
        code: params.code,
        title: params.title,
        check: true,
        ...seed,
      },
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
          frame.style.height = `${String(effect.height)}px`;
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
        case "layout":
          checked.resolve(effect.findings);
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
    await Promise.race([settled.promise, stopped.promise]);
    if (errors.length > 0) return { errors };
    if (height === undefined) return {};
    const drawn = height;
    const checks = [];

    for (const width of [CHAT_WIDTH_THE_AGENT_IS_TOLD, PHONE_WIDTH_THE_AGENT_IS_TOLD]) {
      checks.push({ width, findings: await check(width) });
    }
    if (errors.length > 0) return { errors };
    const findings = mergeFindings(checks);

    return {
      height: drawn,
      ...(findings.length === 0 ? {} : { findings }),
    };
  } finally {
    clearTimeout(settle);
    clearTimeout(deadline);
    signal.removeEventListener("abort", stop);
    window.removeEventListener("message", receive);
    frame.remove();
  }
}
