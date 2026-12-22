import { setTimeout as sleep } from "node:timers/promises";
import type { NativeImage, Rectangle, WebContents } from "electron";

interface CdpKeyDescriptor {
  readonly key: string;
  readonly code: string;
  readonly keyCode: number;
  readonly text?: string;
  readonly unmodifiedText?: string;
  readonly native?: boolean;
  readonly commands?: readonly string[];
}

const MAC_EDIT_COMMANDS: ReadonlyMap<string, string> = new Map([
  ["a", "selectAll"],
  ["c", "copy"],
  ["x", "cut"],
  ["v", "paste"],
  ["z", "undo"],
  ["Z", "redo"],
]);

const KEY_MAP: ReadonlyMap<string, CdpKeyDescriptor> = new Map([
  ["Enter", { key: "Enter", code: "Enter", keyCode: 13, text: "\r" }],
  ["Tab", { key: "Tab", code: "Tab", keyCode: 9 }],
  ["Backspace", { key: "Backspace", code: "Backspace", keyCode: 8 }],
  ["Delete", { key: "Delete", code: "Delete", keyCode: 46 }],
  ["Escape", { key: "Escape", code: "Escape", keyCode: 27 }],
  ["ArrowUp", { key: "ArrowUp", code: "ArrowUp", keyCode: 38 }],
  ["ArrowDown", { key: "ArrowDown", code: "ArrowDown", keyCode: 40 }],
  ["ArrowLeft", { key: "ArrowLeft", code: "ArrowLeft", keyCode: 37 }],
  ["ArrowRight", { key: "ArrowRight", code: "ArrowRight", keyCode: 39 }],
  ["Home", { key: "Home", code: "Home", keyCode: 36 }],
  ["End", { key: "End", code: "End", keyCode: 35 }],
  ["PageUp", { key: "PageUp", code: "PageUp", keyCode: 33 }],
  ["PageDown", { key: "PageDown", code: "PageDown", keyCode: 34 }],
  ["Space", { key: " ", code: "Space", keyCode: 32, text: " " }],
]);

function keyDescriptor(key: string, modifiers: number): CdpKeyDescriptor | undefined {
  const named = KEY_MAP.get(key) ?? KEY_MAP.get(key.charAt(0).toUpperCase() + key.slice(1));

  if (named !== undefined) return named;

  if (key.length !== 1) return undefined;
  const upper = key.toUpperCase();
  const letter = /^[A-Z]$/.test(upper);
  const digit = /^[0-9]$/.test(key);
  const shifted = (modifiers & MODIFIER_BITS_SHIFT) !== 0;
  const plain = (modifiers & ~MODIFIER_BITS_SHIFT) === 0;
  const character = letter ? (shifted ? upper : key.toLowerCase()) : key;
  const command =
    process.platform === "darwin" && (modifiers & ~MODIFIER_BITS_SHIFT) === MODIFIER_BITS_META
      ? MAC_EDIT_COMMANDS.get(shifted ? character : key.toLowerCase())
      : undefined;

  return {
    key: character,
    code: letter ? `Key${upper}` : digit ? `Digit${key}` : "",
    keyCode: letter || digit ? upper.charCodeAt(0) : 0,
    unmodifiedText: letter ? key.toLowerCase() : key,
    native: false,
    ...(plain ? { text: character } : {}),
    ...(command === undefined ? {} : { commands: [command] }),
  };
}

const MODIFIER_BITS: ReadonlyMap<string, number> = new Map([
  ["Alt", 1],
  ["Option", 1],
  ["Control", 2],
  ["Ctrl", 2],
  ["Meta", 4],
  ["Cmd", 4],
  ["Command", 4],
  ["Shift", 8],
]);

const MODIFIER_BITS_SHIFT = 8;

const MODIFIER_BITS_META = 4;

function parseKeyExpression(
  expression: string,
): { readonly modifiers: number; readonly key: string } | undefined {
  const parts = expression.split("+");
  const keyPart = parts.at(-1);

  if (keyPart === undefined || keyPart === "") return undefined;
  let modifiers = 0;

  for (let i = 0; i < parts.length - 1; i += 1) {
    const part = (parts[i] ?? "").trim();
    const bit = MODIFIER_BITS.get(part.charAt(0).toUpperCase() + part.slice(1).toLowerCase());

    if (bit === undefined) return undefined;
    modifiers |= bit;
  }

  return { modifiers, key: keyPart };
}

const CAPTURE_BUDGET_MS = 3000;

const CAPTURE_RETRY_MS = 100;

const CAPTURE_ATTEMPT_MS = 1000;

const HOST_FOCUS_MS = 500;

const FOCUS_ARRIVAL_MS = 500;

export function ensureDebugger(contents: WebContents): void {
  if (contents.isDestroyed() || contents.debugger.isAttached()) return;

  try {
    contents.debugger.attach("1.3");
  } catch {}
}

/** Sends a page's debugger a command, to the session of a frame in another process when named. */
export type SendCommand = (
  method: string,
  params?: object,
  session?: string,
  // oxlint-disable-next-line typescript/no-explicit-any -- Electron leaves the debugger's answers untyped
) => Promise<any>;

/** Moves the mouse to a point of the page and clicks there, the second time as a double click. */
export async function cdpClick(
  send: SendCommand,
  point: { readonly x: number; readonly y: number },
  button: ClickButton,
  count: 1 | 2,
  session: string | undefined,
): Promise<void> {
  const { x, y } = point;

  await send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y }, session);

  for (let clickCount = 1; clickCount <= count; clickCount += 1) {
    for (const type of ["mousePressed", "mouseReleased"]) {
      await send("Input.dispatchMouseEvent", { type, x, y, button, clickCount }, session);
    }
  }
}

async function cdpKey(
  send: SendCommand,
  descriptor: CdpKeyDescriptor,
  modifiers: number,
  session: string | undefined,
): Promise<void> {
  for (const type of ["keyDown", "keyUp"]) {
    await send(
      "Input.dispatchKeyEvent",
      {
        type,
        key: descriptor.key,
        code: descriptor.code,
        windowsVirtualKeyCode: descriptor.keyCode,
        ...(descriptor.native === false ? {} : { nativeVirtualKeyCode: descriptor.keyCode }),
        ...(type === "keyDown"
          ? {
              text: descriptor.text ?? "",
              ...(descriptor.unmodifiedText === undefined
                ? {}
                : { unmodifiedText: descriptor.unmodifiedText }),
              ...(descriptor.commands === undefined ? {} : { commands: descriptor.commands }),
            }
          : {}),
        modifiers,
      },
      session,
    );
  }
}

/** Presses a key such as Enter or Meta+A; false when the key has no name CDP knows. */
export async function cdpPress(
  send: SendCommand,
  expression: string,
  session: string | undefined,
): Promise<boolean> {
  const parsed = parseKeyExpression(expression);
  const descriptor = parsed === undefined ? undefined : keyDescriptor(parsed.key, parsed.modifiers);

  if (parsed === undefined || descriptor === undefined) return false;
  await cdpKey(send, descriptor, parsed.modifiers, session);

  return true;
}

const SAVE_HOST_FOCUS = `(() => {
  const state = (globalThis.__nyteAgentKeyboard ??= { saved: null, holds: 0 });
  if (state.holds++ === 0) state.saved = document.activeElement;
})()`;

function restoreHostFocus(guest: number, taken: boolean): string {
  return `(async (id, taken) => {
  const state = globalThis.__nyteAgentKeyboard;
  if (state === undefined || --state.holds > 0) return;
  delete globalThis.__nyteAgentKeyboard;
  const element = [...document.querySelectorAll("webview")].find((candidate) => {
    try { return candidate.getWebContentsId() === id; } catch { return false; }
  });
  if (taken && element !== undefined && document.activeElement !== element)
    await new Promise((resolve) => {
      element.addEventListener("focus", resolve, { once: true, signal: AbortSignal.timeout(${FOCUS_ARRIVAL_MS}) });
      setTimeout(resolve, ${FOCUS_ARRIVAL_MS});
    });
  const saved = state.saved;
  const active = document.activeElement;
  if (active === saved) return;
  if (saved instanceof HTMLElement && saved !== document.body && saved.isConnected) saved.focus({ preventScroll: true });
  else if (active instanceof HTMLElement) active.blur();
})(${guest}, ${taken})`;
}

function focusGuestScript(guest: number): string {
  return `(async (id) => {
  const element = [...document.querySelectorAll("webview")].find((candidate) => {
    try { return candidate.getWebContentsId() === id; } catch { return false; }
  });
  if (element === undefined || document.activeElement === element) return;
  const arrived = new Promise((resolve) => {
    element.addEventListener("focus", resolve, { once: true, signal: AbortSignal.timeout(${FOCUS_ARRIVAL_MS}) });
    setTimeout(resolve, ${FOCUS_ARRIVAL_MS});
  });
  element.focus({ preventScroll: true });
  await arrived;
})(${guest})`;
}

/** Gives the page the window's keyboard, so keys pressed without a node to click land in it; call it inside `keepingKeyboard`. */
export async function focusingGuest(contents: WebContents): Promise<void> {
  const host = contents.hostWebContents;

  if (host === null || host.isDestroyed() || contents.focusedFrame !== null) return;
  await within(
    host.executeJavaScript(focusGuestScript(contents.id)),
    HOST_FOCUS_MS + FOCUS_ARRIVAL_MS,
  );
}

export async function keepingKeyboard<T>(contents: WebContents, act: () => Promise<T>): Promise<T> {
  const host = contents.hostWebContents;

  if (host === null || host.isDestroyed() || contents.focusedFrame !== null) return act();
  await within(host.executeJavaScript(SAVE_HOST_FOCUS), HOST_FOCUS_MS);

  try {
    return await act();
  } finally {
    const taken = !contents.isDestroyed() && contents.focusedFrame !== null;

    if (!host.isDestroyed()) {
      await within(
        host.executeJavaScript(restoreHostFocus(contents.id, taken)),
        HOST_FOCUS_MS + FOCUS_ARRIVAL_MS,
      );
    }
  }
}

function within<T>(work: Promise<T>, ms: number): Promise<T | undefined> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(undefined), ms);

    const done = (value: T | undefined): void => {
      clearTimeout(timer);
      resolve(value);
    };

    work.then(done, () => done(undefined));
  });
}

/** A mouse button the agent can click with. */
export type ClickButton = "left" | "right" | "middle";

export function waitForLoad(
  contents: WebContents,
  limitMs: number,
  signal?: AbortSignal,
  endOnFailure = false,
): Promise<void> {
  if (contents.isDestroyed() || !contents.isLoading() || signal?.aborted === true) {
    return Promise.resolve();
  }

  return new Promise<void>((resolve) => {
    const done = () => {
      clearTimeout(timer);
      contents.removeListener("did-stop-loading", done);
      contents.removeListener("did-fail-load", done);
      contents.removeListener("destroyed", done);
      signal?.removeEventListener("abort", done);
      resolve();
    };

    const timer = setTimeout(done, limitMs);
    contents.on("did-stop-loading", done);

    if (endOnFailure) contents.on("did-fail-load", done);
    contents.on("destroyed", done);
    signal?.addEventListener("abort", done, { once: true });
  });
}

const LEAVE_MS = 500;

/**
 * Does what makes the page leave, and waits until it starts to or refuses to. A page asked to
 * reload answers only after its own unload handler has, so it doesn't read as loading at once.
 * Resolves to `false` when it did neither.
 */
export async function untilLeaving(contents: WebContents, leave: () => void): Promise<boolean> {
  const answered = Promise.withResolvers<boolean>();
  const started = (details: { readonly isMainFrame: boolean }): void => {
    if (details.isMainFrame) answered.resolve(true);
  };
  const refused = (): void => answered.resolve(true);

  contents.on("did-start-navigation", started);
  contents.on("will-prevent-unload", refused);

  try {
    leave();

    return (await within(answered.promise, LEAVE_MS)) === true;
  } finally {
    contents.off("did-start-navigation", started);
    contents.off("will-prevent-unload", refused);
  }
}

export async function capturePageRetrying(
  contents: WebContents,
  rect?: Rectangle,
): Promise<NativeImage | undefined> {
  const deadline = performance.now() + CAPTURE_BUDGET_MS;

  while (!contents.isDestroyed()) {
    const image = await within(
      contents.capturePage(rect, { stayHidden: true }),
      CAPTURE_ATTEMPT_MS,
    );

    if (image !== undefined && !image.isEmpty()) return image;

    if (performance.now() + CAPTURE_RETRY_MS >= deadline) return undefined;
    await sleep(CAPTURE_RETRY_MS);
  }

  return undefined;
}
