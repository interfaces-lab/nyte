import { applyFocusModality } from "./appearance.ts";

function focusedElement(): Element | null {
  let active = document.activeElement;
  while (active?.shadowRoot?.activeElement) active = active.shadowRoot.activeElement;
  return active;
}

const NON_TEXT_INPUT_TYPES = new Set([
  "button",
  "checkbox",
  "color",
  "file",
  "image",
  "radio",
  "range",
  "reset",
  "submit",
]);

const QUIET_KEYS = new Set([
  "Alt",
  "AltGraph",
  "CapsLock",
  "Control",
  "Escape",
  "Fn",
  "Meta",
  "NumLock",
  "Shift",
]);

function editingText(element: Element | null): boolean {
  if (!(element instanceof HTMLElement)) return false;

  if (element.isContentEditable || element instanceof HTMLTextAreaElement) return true;

  return element instanceof HTMLInputElement && !NON_TEXT_INPUT_TYPES.has(element.type);
}

export function installFocusModality(): () => void {
  if (typeof window === "undefined") return () => undefined;
  applyFocusModality("pointer");

  const onPointerDown = (): void => applyFocusModality("pointer");
  const onKeyDown = (event: KeyboardEvent): void => {
    const navigates = editingText(focusedElement())
      ? event.key === "Tab"
      : !QUIET_KEYS.has(event.key) && !event.metaKey && !event.ctrlKey && !event.altKey;

    if (navigates) applyFocusModality("keyboard");
  };

  window.addEventListener("pointerdown", onPointerDown, { capture: true });
  window.addEventListener("keydown", onKeyDown, { capture: true });

  return () => {
    window.removeEventListener("pointerdown", onPointerDown, { capture: true });
    window.removeEventListener("keydown", onKeyDown, { capture: true });
  };
}
