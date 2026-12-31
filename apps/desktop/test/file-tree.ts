import type { Events } from "@nyte-ai/sdk/server";
import { act } from "react";
import { settle } from "./settle.ts";

function treeRows(): HTMLElement[] {
  const tree = document.querySelector("file-tree-container")?.shadowRoot;

  return [...(tree?.querySelectorAll<HTMLElement>('[data-type="item"]') ?? [])];
}

/** The paths of the drawn rows, or of those that match `marked`. */
export function treePaths(marked?: string): (string | undefined)[] {
  return treeRows()
    .filter((row) => marked === undefined || row.matches(marked))
    .map((row) => row.dataset["itemPath"]);
}

/** The drawn row of a path. */
export function treeRow(path: string): HTMLElement {
  const found = treeRows().find((candidate) => candidate.dataset["itemPath"] === path);

  if (found === undefined) throw new Error(`No row for ${path}`);

  return found;
}

function retarget(event: Event, target: HTMLElement): Event {
  const root = target.getRootNode();

  if (!(root instanceof ShadowRoot)) return event;

  return Object.defineProperty(event, "target", {
    get: () =>
      event.currentTarget instanceof Node && event.currentTarget.getRootNode() === root
        ? target
        : root.host,
  });
}

/** Dispatches each event at a target, inside a shadow root as the browser would, and settles. */
export async function send(target: HTMLElement, ...events: readonly Event[]): Promise<void> {
  for (const event of events) act(() => void target.dispatchEvent(retarget(event, target)));
  await settle();
}

/** A mouse event that bubbles out of the tree's shadow root. */
export function mouse(type: string, init: MouseEventInit = {}): MouseEvent {
  return new MouseEvent(type, { bubbles: true, composed: true, cancelable: true, ...init });
}

/** A keydown that bubbles out of the tree's shadow root. */
export function key(name: string, init: KeyboardEventInit = {}): KeyboardEvent {
  return new KeyboardEvent("keydown", {
    key: name,
    bubbles: true,
    composed: true,
    cancelable: true,
    ...init,
  });
}

/** The field the tree opens in a row to name it. */
export function rowField(): HTMLInputElement {
  const found = document
    .querySelector("file-tree-container")
    ?.shadowRoot?.querySelector<HTMLInputElement>("input[data-item-rename-input]");

  if (found === null || found === undefined) throw new Error("No field in a row");

  return found;
}

/** Types a name into the row's field and presses Return. */
export async function typeInRow(text: string): Promise<void> {
  const input = rowField();

  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, text);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await send(input, key("Enter"));
}

/** Selects the dragged rows, drags them onto the row `into` and drops them there. */
export async function drag(dragged: readonly string[], into: string): Promise<void> {
  const [first, ...others] = dragged;

  if (first === undefined) return;
  await send(treeRow(first), mouse("click", { detail: 1 }));
  for (const path of others) {
    await send(treeRow(path), mouse("click", { detail: 1, metaKey: true }));
  }
  await send(treeRow(first), mouse("dragstart"));
  const target = treeRow(into);

  Object.assign(target.getRootNode(), { elementFromPoint: () => target });
  await send(target, mouse("dragover"), mouse("drop"));
  act(() => void window.dispatchEvent(new Event("dragend")));
  await settle();
}

/** The text of each question open on the page. */
export function questions(): readonly string[] {
  return [...document.querySelectorAll('[role="alertdialog"]:not([data-ending-style])')].map(
    (dialog) => dialog.textContent,
  );
}

/** Clicks the button or menu item that reads `text`. */
export async function choose(text: string): Promise<void> {
  const item = [...document.querySelectorAll<HTMLElement>('[role="menuitem"], button')].find(
    (candidate) => candidate.textContent.replace("⌘⌫", "").trim() === text,
  );

  if (item === undefined) throw new Error(`Nothing reads ${text}`);
  await send(item, mouse("click", { detail: 1 }));
}

/** Ticks Don't ask again in the open question. */
export async function dontAskAgain(): Promise<void> {
  const label = [...document.querySelectorAll("label")].find(
    (candidate) => candidate.textContent.trim() === "Don't ask again",
  );

  if (label === undefined) throw new Error("No Don't ask again");
  act(() => label.click());
  await settle();
}

/** Why the server of {@linkcode relocating} could not check a move. */
export const UNCHECKED = "typescript failed to start: exit status 3: no runtime here";

/**
 * Answers `code.relocate` as a server that makes each move at once, except a move of a path in
 * `unchecked`: that it only plans, with what it could not check, until the plan's id is expected.
 */
export function relocating(
  unchecked: readonly string[],
): (method: string, params: Record<string, unknown>) => unknown {
  return (method, params) => {
    if (method !== "code.relocate") return undefined;
    const path = String(params["path"]);

    if (unchecked.includes(path) && params["expect"] === undefined) {
      return {
        changes: [{ path: String(params["to"]), from: path, operation: "move", edits: 0 }],
        applied: false,
        id: `plan-${path}`,
        answer: {
          state: "partial",
          unchecked: [{ what: `what refers to ${path}`, why: UNCHECKED }],
        },
      };
    }

    return { changes: [], applied: true, answer: { state: "complete" } };
  };
}

/** The settings a server sends with Update Imports on File Move set to `value`. */
export function updateImports(value: "ask" | "always" | "never"): Events<"settings.watch"> {
  return {
    settings: [
      {
        id: "editor.update_imports",
        title: "Update Imports on File Move",
        type: "choice",
        source: "server",
        default: "ask",
        value,
      },
    ],
    sections: [],
  };
}
