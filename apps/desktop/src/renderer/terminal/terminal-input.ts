import type { KeyInput, Terminal } from "./vt/index.ts";
import { getShellBridge } from "../lib/shell-bridge.ts";
import { passesTerminal, primaryModifier } from "../lib/window-keys.ts";

interface InputHost {
  readonly terminal: Terminal;
  readonly element: HTMLElement;
  readonly textarea: HTMLTextAreaElement;
  readonly shell: boolean;
  takesInput(): boolean;
  send(bytes: Uint8Array): void;
  typed(): void;
  focused(focused: boolean): void;
  copy(): void;
}

const encoder = new TextEncoder();

function keyInput(event: KeyboardEvent, action: KeyInput["action"], mac: boolean): KeyInput {
  const altGraph = event.getModifierState("AltGraph");

  return {
    action,
    code: event.code,
    key: event.key,
    shift: event.shiftKey,
    ctrl: event.ctrlKey && !altGraph,
    alt: event.altKey && !altGraph,
    meta: event.metaKey,
    composing: event.isComposing,
    optionAsAlt: !mac,
  };
}

const MAC_EDITING = new Map([
  ["Meta+ArrowLeft", "\u0001"],
  ["Meta+ArrowRight", "\u0005"],
  ["Meta+Backspace", "\u0015"],
  ["Alt+ArrowLeft", "\u001Bb"],
  ["Alt+ArrowRight", "\u001Bf"],
]);

const WINDOW_KEYS: ReadonlySet<string> = new Set([
  "shift+BracketLeft",
  "shift+BracketRight",
  "shift+KeyA",
  "shift+KeyD",
  "shift+KeyJ",
  "shift+KeyN",
  "shift+KeyW",
  "alt+KeyB",
]);

function windowUsesKey(event: KeyboardEvent, mac: boolean): boolean {
  if (event.ctrlKey && event.shiftKey && event.code === "Digit2") return true;

  return (
    primaryModifier(event, mac) &&
    WINDOW_KEYS.has(`${event.altKey ? "alt+" : ""}${event.shiftKey ? "shift+" : ""}${event.code}`)
  );
}

export function attachInput(host: InputHost): () => void {
  const mac = getShellBridge().platform === "darwin";
  const textarea = host.textarea;
  let composing = false;
  let committed = "";
  const reportedPresses = new Set<string>();

  const emit = (bytes: Uint8Array): void => {
    host.typed();
    host.send(bytes);
  };

  const keydown = (event: KeyboardEvent): void => {
    if (event.isComposing || event.keyCode === 229 || event.key === "Dead") return;
    committed = "";

    if ((event.metaKey || (event.ctrlKey && event.shiftKey)) && event.key.toLowerCase() === "c") {
      event.preventDefault();
      host.copy();

      return;
    }

    if (!host.shell || !host.takesInput()) return;

    const editing =
      mac && event.metaKey !== event.altKey && !event.ctrlKey && !event.shiftKey
        ? MAC_EDITING.get(`${event.metaKey ? "Meta" : "Alt"}+${event.code}`)
        : undefined;

    if (editing !== undefined) {
      event.preventDefault();
      emit(encoder.encode(editing));

      return;
    }

    if (passesTerminal(event, mac, windowUsesKey)) return;
    const bytes = host.terminal.key(keyInput(event, event.repeat ? "repeat" : "press", mac));

    if (bytes.length === 0) return;
    event.preventDefault();
    reportedPresses.add(event.code);

    emit(bytes);
  };

  const keyup = (event: KeyboardEvent): void => {
    if (!reportedPresses.delete(event.code) || event.isComposing || !host.takesInput()) return;
    const bytes = host.terminal.key(keyInput(event, "release", mac));

    if (bytes.length > 0) host.send(bytes);
  };

  const commit = (): void => {
    const text = textarea.value;
    textarea.value = "";

    if (text === "" || !host.takesInput()) return;
    emit(encoder.encode(text));
  };

  const preedit = (text: string | null): void => {
    textarea.style.opacity = text === null ? "0" : "1";
    textarea.style.width =
      text === null ? "1px" : `${String(Math.max(1, Array.from(text).length) * 2 + 1)}ch`;
  };

  const compositionstart = (): void => {
    composing = true;
    preedit("");
  };

  const compositionupdate = (event: CompositionEvent): void => preedit(event.data);

  const compositionend = (): void => {
    composing = false;
    preedit(null);
    committed = textarea.value;
    commit();
  };

  const beforeinput = (event: InputEvent): void => {
    if (composing || event.isComposing || !host.takesInput()) return;

    if (event.inputType === "deleteContentBackward" && textarea.value === "") {
      event.preventDefault();
      emit(Uint8Array.of(0x7f));

      return;
    }

    if (event.inputType === "insertLineBreak" || event.inputType === "insertParagraph") {
      event.preventDefault();
      commit();
      emit(Uint8Array.of(0x0d));
    }
  };

  const input = (event: Event): void => {
    if (composing || (event instanceof InputEvent && event.isComposing)) return;

    if (committed !== "" && textarea.value === committed) {
      textarea.value = "";
      committed = "";

      return;
    }

    commit();
  };

  const copy = (event: ClipboardEvent): void => {
    const text = host.terminal.selectionText();

    if (text === "") return;
    event.preventDefault();
    event.clipboardData?.setData("text/plain", text);
  };

  const paste = (event: ClipboardEvent): void => {
    const text = event.clipboardData?.getData("text/plain");

    if (text === undefined) return;
    event.preventDefault();
    event.stopPropagation();

    if (host.takesInput()) emit(host.terminal.paste(text));
  };

  const focus = (): void => host.focused(true);

  const blur = (): void => {
    reportedPresses.clear();
    host.focused(false);
  };

  textarea.addEventListener("keydown", keydown);
  textarea.addEventListener("keyup", keyup);
  textarea.addEventListener("focus", focus);
  textarea.addEventListener("blur", blur);
  host.element.addEventListener("copy", copy, true);
  host.element.addEventListener("paste", paste, true);

  if (host.shell) {
    textarea.addEventListener("compositionstart", compositionstart);
    textarea.addEventListener("compositionupdate", compositionupdate);
    textarea.addEventListener("compositionend", compositionend);
    textarea.addEventListener("beforeinput", beforeinput);
    textarea.addEventListener("input", input);
  }

  return () => {
    textarea.removeEventListener("keydown", keydown);
    textarea.removeEventListener("keyup", keyup);
    textarea.removeEventListener("focus", focus);
    textarea.removeEventListener("blur", blur);
    textarea.removeEventListener("compositionstart", compositionstart);
    textarea.removeEventListener("compositionupdate", compositionupdate);
    textarea.removeEventListener("compositionend", compositionend);
    textarea.removeEventListener("beforeinput", beforeinput);
    textarea.removeEventListener("input", input);
    host.element.removeEventListener("copy", copy, true);
    host.element.removeEventListener("paste", paste, true);
  };
}
