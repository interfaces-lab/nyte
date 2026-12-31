import type { Cursor } from "./vt/index.ts";
import { toast } from "@nyte-ai/ui/toast";
import { srOnly } from "@nyte-ai/ui/styles/a11y.stylex";
import { text } from "@nyte-ai/ui/styles/text.stylex";
import { props } from "@stylexjs/stylex";
import { getShellBridge } from "../lib/shell-bridge.ts";
import { openExternal } from "../lib/open-external.ts";
import { errorMessage } from "../../shared/error-message.ts";
import {
  attachTerminalOutput,
  getTerminal,
  terminalActions,
  terminalPrinted,
} from "./terminal-store.ts";
import type { TerminalTab } from "./terminal-store.ts";
import { loadGhostty } from "./ghostty.ts";
import { attachInput } from "./terminal-input.ts";
import { findLink } from "./terminal-links.ts";
import { attachPointer } from "./terminal-pointer.ts";
import { mountScrollbar } from "./terminal-scrollbar.ts";
import { terminalReading } from "./terminal-reading.ts";
import { openTerminalSurface } from "./terminal-surface.ts";
import type { TerminalSurface } from "./terminal-surface.ts";
import { terminalStyles } from "./terminal.stylex.ts";

interface TerminalView {
  readonly element: HTMLDivElement;
  readonly surface: TerminalSurface;
  attach(container: HTMLDivElement): void;
  detach(): void;
  focus(): void;
}

const views = new Map<string, TerminalView>();

const pending = new Map<string, Promise<TerminalView | undefined>>();

function running(tab: TerminalTab | undefined): boolean {
  return tab?.kind === "shell" && tab.state.kind === "running";
}

function createView(id: string): Promise<TerminalView | undefined> {
  const existing = views.get(id);

  if (existing !== undefined) return Promise.resolve(existing);
  const created = pending.get(id) ?? buildView(id).finally(() => pending.delete(id));
  pending.set(id, created);

  return created;
}

async function buildView(id: string): Promise<TerminalView | undefined> {
  const engine = await loadGhostty();
  const initialTab = getTerminal(id);

  if (initialTab === undefined) return undefined;
  const shell = initialTab.kind === "shell";
  const element = document.createElement("div");
  element.className = props(terminalStyles.screen).className ?? "";
  element.tabIndex = -1;
  const stage = document.createElement("div");
  stage.className = props(terminalStyles.stage).className ?? "";
  element.append(stage);
  const textarea = createTextarea(shell);
  let attached = false;
  let focused = false;
  let mirrorTimer: ReturnType<typeof setTimeout> | undefined;
  let resizeTimer: ReturnType<typeof setTimeout> | undefined;
  let readTimer: ReturnType<typeof setTimeout> | undefined;
  let cursorRow: number | undefined;
  const reading = terminalReading(props(srOnly).className ?? "");
  let inputX = -1;
  let inputY = -1;
  let inputHeight = -1;
  let closed = false;

  const send = (bytes: Uint8Array): void => {
    if (bytes.length === 0) return;
    void terminalActions.write(id, bytes);
  };

  const sendToRunning = (bytes: Uint8Array): void => {
    if (running(getTerminal(id))) send(bytes);
  };

  const placeInput = (cursor: Cursor | null): void => {
    if (cursor === null) return;
    const size = surface.cell();
    const x = cursor.x * size.width;
    const y = cursor.y * size.height;
    const height = size.height;

    if (x === inputX && y === inputY && height === inputHeight) return;
    inputX = x;
    inputY = y;
    inputHeight = height;
    textarea.style.left = `${String(x)}px`;
    textarea.style.top = `${String(y)}px`;
    textarea.style.height = `${String(height)}px`;
  };

  const syncSize = (): void => {
    const size = surface.fitted();
    const server = getTerminal(id)?.size;

    if (shell) terminalActions.resize(id, size.cols, size.rows);

    if (server !== undefined) {
      surface.resize({ cols: server.columns, rows: server.rows, cell: size.cell });
    }
  };

  const readScreen = (): void => {
    readTimer = undefined;

    if (element.isConnected) reading.update(surface.terminal.screen, cursorRow);
  };

  let applying = Promise.resolve();

  const inOrder = (step: () => void | Promise<void>): void => {
    applying = applying
      .then(() => (closed ? undefined : step()))
      .catch((cause: unknown) => terminalActions.fail(id, errorMessage(cause)));
  };

  const surface = await openTerminalSurface(engine, stage, {
    cursor: shell ? "shell" : "none",
    reply: sendToRunning,
    title: (title) => terminalActions.title(id, title),
    painted(cursor) {
      cursorRow = cursor?.y;
      if (shell) readTimer ??= setTimeout(readScreen, 250);
      placeInput(cursor);
      scrollbar.render();
    },
    resized() {
      inputX = -1;
      inputY = -1;
      inputHeight = -1;
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(syncSize, 100);
    },
  });

  if (getTerminal(id) === undefined) {
    surface.dispose();

    return undefined;
  }

  const terminal = surface.terminal;
  stage.append(textarea);
  if (shell) stage.append(reading.element);
  const scrollbar = mountScrollbar(surface, element);

  const mirrorNow = (): void => {
    clearTimeout(mirrorTimer);
    mirrorTimer = undefined;

    if (element.isConnected) textarea.value = terminalPrinted(id);
  };

  const mirror = (): void => {
    if (shell || mirrorTimer !== undefined || !element.isConnected) return;
    mirrorTimer = setTimeout(mirrorNow, 250);
  };

  const focusInput = (): void => textarea.focus({ preventScroll: true });

  const setFocused = (value: boolean): void => {
    if (focused === value) return;
    focused = value;
    sendToRunning(terminal.focus(value));
    surface.focus(value);
  };

  const acknowledge = (): void => terminalActions.acknowledge(id);

  const stopInput = attachInput({
    terminal,
    element,
    textarea,
    shell,
    takesInput() {
      const tab = getTerminal(id);

      return (
        tab?.kind === "shell" && (tab.state.kind === "running" || tab.state.kind === "starting")
      );
    },
    send,
    typed() {
      const bar = terminal.scrollbar();

      if (bar.offset + bar.length < bar.total) {
        terminal.scrollToBottom();
        surface.draw(true);
      }

      terminalActions.claim(id);
      surface.restartBlink();
    },
    focused: setFocused,
    copy: () => copyTerminal(id),
  });

  const stopPointer = attachPointer({
    terminal,
    canvas: surface.canvas,
    cell: () => surface.cell(),
    tracking: () => running(getTerminal(id)) && terminal.mouseTracking(),
    send: sendToRunning,
    focus: focusInput,
    selecting: () => surface.draw(true),
    scrolled: () => surface.draw(true),
    linkModifier: (event) =>
      getShellBridge().platform === "darwin" ? event.metaKey : event.ctrlKey,
    link: (at) =>
      findLink(at, terminal.screen, (cell) => terminal.hyperlink(cell.column, cell.row)),
    showLink: (link) => surface.showLink(link),
    openLink: (url) => openExternal(url),
  });

  element.addEventListener("focus", focusInput);
  element.addEventListener("keydown", acknowledge, true);

  const view: TerminalView = {
    element,
    surface,
    attach(container) {
      container.append(element);
      attached = true;
      surface.show();
      mirrorNow();
    },
    detach() {
      setFocused(false);
      attached = false;
      element.remove();
      surface.hide();
    },
    focus: focusInput,
  };

  views.set(id, view);
  attachTerminalOutput(id, {
    restore(snapshot, size) {
      inOrder(async () => {
        if (!surface.asleep()) terminal.clearSelection();
        await surface.restore(snapshot, size);
        mirror();
      });
    },
    backfill(bytes) {
      inOrder(() => surface.backfill(bytes));
    },
    write(data) {
      inOrder(async () => {
        await surface.wake();
        terminal.write(data);
        mirror();
        surface.draw(false);
      });
    },
    size(columns, rows) {
      inOrder(() => surface.resize({ cols: columns, rows, cell: surface.cell() }));
    },
    update() {
      mirror();
      surface.fit();
      syncSize();
    },
    visible: () => attached && element.checkVisibility(),
    dispose() {
      closed = true;
      clearTimeout(mirrorTimer);
      clearTimeout(resizeTimer);
      clearTimeout(readTimer);
      element.removeEventListener("focus", focusInput);
      element.removeEventListener("keydown", acknowledge, true);
      stopInput();
      stopPointer();
      scrollbar.dispose();
      attached = false;
      surface.dispose();
      element.remove();
      views.delete(id);
    },
  });

  return view;
}

function createTextarea(shell: boolean): HTMLTextAreaElement {
  const textarea = document.createElement("textarea");
  textarea.setAttribute("aria-label", shell ? "Terminal input" : "Command output");
  textarea.setAttribute("spellcheck", "false");
  textarea.setAttribute("autocapitalize", "off");
  textarea.setAttribute("autocomplete", "off");
  textarea.setAttribute("autocorrect", "off");

  if (!shell) textarea.readOnly = true;
  textarea.className = props(text.code, terminalStyles.input).className ?? "";
  textarea.style.left = "0";
  textarea.style.top = "0";

  return textarea;
}

export function mountTerminal(id: string, container: HTMLDivElement, visible: boolean): () => void {
  let detached = false;
  let mounted: TerminalView | undefined;
  void createView(id)
    .then(async (view) => {
      if (visible) await view?.surface.wake();

      if (detached || view === undefined || !visible) return;
      mounted = view;
      view.attach(container);

      if (container.checkVisibility()) view.focus();
    })
    .catch((cause: unknown) => terminalActions.fail(id, errorMessage(cause)));

  return () => {
    detached = true;
    mounted?.detach();
  };
}

export function focusTerminal(id: string): void {
  const view = views.get(id);

  if (view?.element.checkVisibility()) view.focus();
}

function copyTerminal(id: string): void {
  const selection = views.get(id)?.surface.terminal.selectionText();

  if (selection) {
    void navigator.clipboard.writeText(selection).catch((cause: unknown) =>
      toast.add({
        type: "error",
        title: "Couldn't copy selection",
        description: errorMessage(cause),
      }),
    );
  }
}
