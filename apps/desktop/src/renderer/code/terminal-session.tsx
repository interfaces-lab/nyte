import type { Connection } from "@nyte-ai/sdk/connect";
import type { IdTerminal } from "@nyte-ai/sdk/server";
import { DATA_PATH, TERMINAL_SUBPROTOCOL, TerminalLane } from "@nyte-ai/sdk/server/terminal";
import type { LanePosition, LaneSocket, TerminalFrame } from "@nyte-ai/sdk/server/terminal";
import { Banner } from "@nyte-ai/ui/banner";
import { Button } from "@nyte-ai/ui/button";
import { toast } from "@nyte-ai/ui/toast";
import { useMountEffect } from "@nyte-ai/ui/use-mount-effect";
import { text } from "@nyte-ai/ui/styles/text.stylex";
import { create, props } from "@stylexjs/stylex";
import { useRef, useState } from "react";
import type { ReactElement } from "react";
import { createPortal } from "react-dom";
import { getShellBridge } from "../lib/shell-bridge.ts";
import { loadGhostty } from "../terminal/ghostty.ts";
import { endedWithServer, holdsTerminal, LANE_RESET } from "../terminal/holds-terminal.ts";
import { findLink } from "../terminal/terminal-links.ts";
import { attachPointer } from "../terminal/terminal-pointer.ts";
import { mountScrollbar } from "../terminal/terminal-scrollbar.ts";
import { openTerminalSurface } from "../terminal/terminal-surface.ts";
import { terminalStyles } from "../terminal/terminal.stylex.ts";
import type { KeyInput, Terminal } from "../terminal/vt/index.ts";
import { errorMessage } from "../../shared/error-message.ts";
import { passesTerminal } from "../lib/window-keys.ts";
import { windowUsesKey } from "./app-commands.ts";

const RESIZE_DEBOUNCE_MS = 60;
const RETRY_FIRST_MS = 250;
const RETRY_MOST_MS = 5000;

const DEVICE_NAMES: Readonly<Record<string, string>> = {
  darwin: "Mac",
  win32: "Windows PC",
  linux: "Linux PC",
};

const encoder = new TextEncoder();
const decoder = new TextDecoder();

function dataSocket(): LaneSocket {
  const socket = new WebSocket(
    `${location.protocol === "https:" ? "wss:" : "ws:"}//${location.host}${DATA_PATH}`,
    TERMINAL_SUBPROTOCOL,
  );

  socket.binaryType = "arraybuffer";

  return {
    send: (data) => {
      if (socket.readyState === WebSocket.OPEN) socket.send(data.slice());
    },
    close: () => socket.close(),
    addEventListener: (
      type: "open" | "close" | "message",
      listener: (event: { readonly code?: number; readonly data: unknown }) => void,
    ): void => {
      if (type === "close") {
        socket.addEventListener("close", (event) =>
          listener({ code: event.code, data: undefined }),
        );
      } else if (type === "message") {
        socket.addEventListener("message", (event) => listener({ data: event.data }));
      } else socket.addEventListener("open", () => listener({ data: undefined }));
    },
  };
}

const MAC_EDITING = new Map([
  ["Meta+ArrowLeft", "\u0001"],
  ["Meta+ArrowRight", "\u0005"],
  ["Meta+Backspace", "\u0015"],
  ["Alt+ArrowLeft", "\u001Bb"],
  ["Alt+ArrowRight", "\u001Bf"],
]);

type TerminalStatus =
  | { readonly kind: "starting" }
  | { readonly kind: "running" }
  | { readonly kind: "exited"; readonly code: number | null }
  | { readonly kind: "failed"; readonly message: string };

interface TerminalRun {
  readonly terminalId: IdTerminal;
  readonly status: TerminalStatus;
  readonly generation: number;
}

interface SessionController {
  show(takesFocus: boolean): void;
  hide(): void;
  focus(): void;
  dispose(): void;
}

function createTerminalId(): IdTerminal {
  return `term_${crypto.randomUUID().toLowerCase()}`;
}

const closings = new WeakMap<Event, boolean>();

// WARNING: only main tells a close, which stops the shells, from a reload, which keeps them; without the Code bridge every unload is a close.
function windowClosing(event: Event): boolean {
  const known = closings.get(event);

  if (known !== undefined) return known;
  const closing = window.nyteCode?.closing() ?? true;

  closings.set(event, closing);

  return closing;
}

export function attachTerminalInput(host: {
  readonly terminal: Terminal;
  readonly element: HTMLElement;
  readonly textarea: HTMLTextAreaElement;
  readonly takesInput: () => boolean;
  readonly send: (bytes: Uint8Array) => void;
  readonly typed: () => void;
  readonly focused: (focused: boolean) => void;
}): () => void {
  const listeners = new AbortController();
  const mac = getShellBridge().platform === "darwin";
  const { textarea, terminal } = host;
  let composing = false;
  let committed = "";
  const pressed = new Set<string>();

  const emit = (bytes: Uint8Array): void => {
    host.typed();
    host.send(bytes);
  };

  const commit = (): void => {
    const value = textarea.value;
    textarea.value = "";
    if (value !== "" && host.takesInput()) emit(encoder.encode(value));
  };

  const preedit = (value: string | null): void => {
    textarea.style.opacity = value === null ? "0" : "1";
    textarea.style.width =
      value === null ? "1px" : `${String(Math.max(1, Array.from(value).length) * 2 + 1)}ch`;
  };

  const toKey = (event: KeyboardEvent, action: KeyInput["action"]): KeyInput => {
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
  };

  const on = <K extends keyof HTMLElementEventMap>(
    target: HTMLElement,
    type: K,
    handler: (event: HTMLElementEventMap[K]) => void,
    capture = false,
  ): void => target.addEventListener(type, handler, { capture, signal: listeners.signal });

  on(textarea, "keydown", (event) => {
    if (event.isComposing || event.keyCode === 229 || event.key === "Dead") return;
    committed = "";
    if ((event.metaKey || (event.ctrlKey && event.shiftKey)) && event.key.toLowerCase() === "c") {
      event.preventDefault();
      const selected = terminal.selectionText();
      if (selected !== "") {
        void navigator.clipboard.writeText(selected).catch((cause: unknown) =>
          toast.add({
            type: "error",
            title: "Couldn’t copy selection",
            description: errorMessage(cause),
          }),
        );
      }

      return;
    }
    if (!host.takesInput()) return;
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
    const bytes = terminal.key(toKey(event, event.repeat ? "repeat" : "press"));
    if (bytes.length === 0) return;
    event.preventDefault();
    pressed.add(event.code);
    emit(bytes);
  });
  on(textarea, "keyup", (event) => {
    if (!pressed.delete(event.code) || event.isComposing || !host.takesInput()) return;
    const bytes = terminal.key(toKey(event, "release"));
    if (bytes.length > 0) host.send(bytes);
  });
  on(textarea, "focus", () => host.focused(true));
  on(textarea, "blur", () => {
    pressed.clear();
    host.focused(false);
  });
  on(textarea, "compositionstart", () => {
    composing = true;
    preedit("");
  });
  on(textarea, "compositionupdate", (event) => preedit(event.data));
  on(textarea, "compositionend", () => {
    composing = false;
    preedit(null);
    committed = textarea.value;
    commit();
  });
  on(textarea, "beforeinput", (event) => {
    if (composing || event.isComposing || !host.takesInput()) return;
    if (event.inputType === "deleteContentBackward" && textarea.value === "") {
      event.preventDefault();
      emit(Uint8Array.of(0x7f));
    } else if (event.inputType === "insertLineBreak" || event.inputType === "insertParagraph") {
      event.preventDefault();
      commit();
      emit(Uint8Array.of(0x0d));
    }
  });
  on(textarea, "input", (event) => {
    if (composing || (event instanceof InputEvent && event.isComposing)) return;
    if (committed !== "" && textarea.value === committed) {
      textarea.value = "";
      committed = "";

      return;
    }
    commit();
  });
  on(
    host.element,
    "copy",
    (event) => {
      const selected = terminal.selectionText();
      if (selected === "") return;
      event.preventDefault();
      event.clipboardData?.setData("text/plain", selected);
    },
    true,
  );
  on(
    host.element,
    "paste",
    (event) => {
      const pasted = event.clipboardData?.getData("text/plain");
      if (pasted === undefined) return;
      event.preventDefault();
      event.stopPropagation();
      if (host.takesInput()) emit(terminal.paste(pasted));
    },
    true,
  );

  return () => listeners.abort();
}

function mountTerminalSession(input: {
  readonly connection: Connection;
  readonly folder: string;
  readonly terminalId: IdTerminal;
  readonly container: HTMLDivElement;
  readonly initialVisible: boolean;
  readonly initialFocused: boolean;
  readonly onTitle: (title: string) => void;
  readonly onStatus: (status: TerminalStatus) => void;
}): SessionController {
  const stop = new AbortController();
  const mac = getShellBridge().platform === "darwin";
  let disposed = false;
  let visible = input.initialVisible;
  let takesFocus = input.initialFocused;
  let phase: "starting" | "running" | "ended" = "starting";
  let startState: "idle" | "starting" | "started" = "idle";
  let cleanedUp = false;
  let pendingInput: string[] = [];
  let writeChain = Promise.resolve();
  let activeHandle: SessionController | undefined;
  let lane: TerminalLane | undefined;
  let retry: ReturnType<typeof setTimeout> | undefined;

  const cleanupServer = (): void => {
    if (cleanedUp) return;
    cleanedUp = true;
    const id = input.terminalId;

    void input.connection
      .call("terminals.stop", { id }, { waits: true })
      .catch(() => undefined)
      .then(() => input.connection.call("terminals.remove", { id }, { waits: true }))
      .catch(() => undefined);
  };

  const end = (status: TerminalStatus): void => {
    phase = "ended";
    input.onStatus(status);
  };

  window.addEventListener(
    "beforeunload",
    (event) => {
      if (startState !== "idle" && windowClosing(event)) cleanupServer();
    },
    { capture: true, signal: stop.signal },
  );

  const writeText = (data: string): void => {
    if (data === "" || disposed) return;

    if (phase === "starting") {
      pendingInput.push(data);

      return;
    }

    if (phase !== "running") return;
    const task = async (): Promise<void> => {
      if (disposed || phase !== "running") return;
      await input.connection
        .call("terminals.write", { id: input.terminalId, data }, { signal: stop.signal })
        .catch(() => undefined);
    };
    writeChain = writeChain.then(task, task);
  };

  const sendBytes = (bytes: Uint8Array): void => {
    if (bytes.length > 0) writeText(decoder.decode(bytes));
  };

  const sendToRunning = (bytes: Uint8Array): void => {
    if (phase === "running") sendBytes(bytes);
  };

  void (async () => {
    const engine = await loadGhostty();

    if (disposed) return;

    const screenElement = document.createElement("div");
    screenElement.className = props(terminalStyles.screen).className ?? "";
    screenElement.tabIndex = -1;

    const stage = document.createElement("div");
    stage.className = props(terminalStyles.stage).className ?? "";
    screenElement.append(stage);
    input.container.append(screenElement);

    const textarea = document.createElement("textarea");
    for (const [attr, val] of [
      ["aria-label", "Terminal input"],
      ["spellcheck", "false"],
      ["autocapitalize", "off"],
      ["autocomplete", "off"],
      ["autocorrect", "off"],
    ] as const) {
      textarea.setAttribute(attr, val);
    }
    textarea.className = props(text.code, terminalStyles.input).className ?? "";
    textarea.style.left = "0";
    textarea.style.top = "0";

    let focused = false;
    let resizeTimer: ReturnType<typeof setTimeout> | undefined;
    let wanted = "";
    let inputRect = "";
    let restoring: Promise<void> | undefined;

    const syncSize = (): void => {
      const size = surface.fitted();

      if (phase === "starting") return;

      if (phase !== "running" || lane === undefined) {
        surface.resize(size);

        return;
      }

      const key = `${String(size.cols)}:${String(size.rows)}`;

      if (key === wanted) return;
      wanted = key;
      lane.want(size.cols, size.rows, "take");
    };

    const surface = await openTerminalSurface(engine, stage, {
      cursor: "shell",
      reply: sendToRunning,
      title: (raw) => {
        const clean = Array.from(raw)
          .filter((ch) => ch.charCodeAt(0) > 31 && ch.charCodeAt(0) !== 127)
          .join("")
          .trim()
          .slice(0, 80);
        if (clean !== "") input.onTitle(clean);
      },
      painted(cursor) {
        scrollbar.render();
        if (cursor === null) return;
        const cell = surface.cell();
        const x = cursor.x * cell.width;
        const y = cursor.y * cell.height;
        const key = `${String(x)}:${String(y)}:${String(cell.height)}`;
        if (key === inputRect) return;
        inputRect = key;
        textarea.style.left = `${String(x)}px`;
        textarea.style.top = `${String(y)}px`;
        textarea.style.height = `${String(cell.height)}px`;
      },
      resized() {
        inputRect = "";
        clearTimeout(resizeTimer);
        resizeTimer = setTimeout(syncSize, RESIZE_DEBOUNCE_MS);
      },
    });

    if (disposed) {
      surface.dispose();
      screenElement.remove();

      return;
    }

    const terminal = surface.terminal;
    stage.append(textarea);
    const scrollbar = mountScrollbar(surface, screenElement);
    const focusInput = (): void => textarea.focus({ preventScroll: true });

    const stopInput = attachTerminalInput({
      terminal,
      element: screenElement,
      textarea,
      takesInput: () => phase === "running" || phase === "starting",
      send: sendBytes,
      typed() {
        const state = terminal.scrollbar();

        if (state.offset + state.length < state.total) {
          terminal.scrollToBottom();
          surface.draw(true);
        }
        surface.restartBlink();
      },
      focused(nextFocused) {
        if (focused === nextFocused) return;
        focused = nextFocused;
        sendToRunning(terminal.focus(nextFocused));
        surface.focus(nextFocused);
      },
    });

    const stopPointer = attachPointer({
      terminal,
      canvas: surface.canvas,
      cell: () => surface.cell(),
      tracking: () => phase === "running" && terminal.mouseTracking(),
      send: sendToRunning,
      focus: focusInput,
      selecting: () => surface.draw(true),
      scrolled: () => surface.draw(true),
      linkModifier: (event) => (mac ? event.metaKey : event.ctrlKey),
      link: (at) =>
        findLink(at, terminal.screen, (cell) => terminal.hyperlink(cell.column, cell.row)),
      showLink: (link) => surface.showLink(link),
      openLink: (url) => {
        window.open(url, "_blank", "noopener,noreferrer");
      },
    });

    screenElement.addEventListener("focus", focusInput);

    const reveal = (): void => {
      if (!visible || disposed) return;
      surface.show();

      if (takesFocus && screenElement.checkVisibility()) focusInput();
    };

    const later = (step: () => void | Promise<void>): void => {
      const queued = (restoring ?? Promise.resolve()).then(step);

      restoring = queued;
      void queued.then(
        () => {
          if (restoring === queued) restoring = undefined;
        },
        (cause: unknown) => {
          if (!disposed) end({ kind: "failed", message: errorMessage(cause) });
        },
      );
    };

    activeHandle = {
      show(next) {
        visible = true;
        takesFocus = next;
        const waking = surface.wake();

        if (waking === undefined) reveal();
        else later(() => waking.then(reveal));
      },
      hide() {
        visible = false;
        focused = false;
        surface.hide();
      },
      focus: focusInput,
      dispose() {
        clearTimeout(resizeTimer);
        screenElement.removeEventListener("focus", focusInput);
        stopInput();
        stopPointer();
        scrollbar.dispose();
        surface.dispose();
        screenElement.remove();
      },
    };

    if (visible) activeHandle.show(takesFocus);

    const startSize = surface.fitted();

    if (disposed) return;
    startState = "starting";

    await input.connection.call("terminals.start", {
      id: input.terminalId,
      folder: input.folder,
      columns: startSize.cols,
      rows: startSize.rows,
    });

    startState = "started";

    if (disposed) {
      cleanupServer();

      return;
    }

    phase = "running";
    input.onStatus({ kind: "running" });

    if (pendingInput.length > 0) {
      const queued = pendingInput.join("");
      pendingInput = [];
      writeText(queued);
    }

    const receive = (frame: TerminalFrame): void => {
      switch (frame.type) {
        case "snapshot": {
          const snapshot = frame.snapshot.slice();
          const size = frame.size;

          later(async () => {
            if (!surface.asleep()) terminal.clearSelection();
            await surface.restore(snapshot, size);
          });
          break;
        }
        case "history": {
          const bytes = frame.bytes.slice();

          later(() => surface.backfill(bytes));
          break;
        }
        case "data":
          if (restoring === undefined && !surface.asleep()) {
            terminal.write(frame.bytes);
            surface.draw(false);
          } else {
            const bytes = frame.bytes.slice();

            later(async () => {
              await surface.wake();
              terminal.write(bytes);
              surface.draw(false);
            });
          }
          break;
        case "size":
          later(() =>
            surface.resize({ cols: frame.columns, rows: frame.rows, cell: surface.cell() }),
          );
          break;
        case "exit":
          end({ kind: "exited", code: frame.code });
          break;
        default:
          break;
      }
    };

    let position: LanePosition | undefined;
    let wait = RETRY_FIRST_MS;

    const connect = async (): Promise<void> => {
      if (
        position !== undefined &&
        (await endedWithServer(input.connection, input.terminalId, stop.signal))
      ) {
        end({ kind: "exited", code: null });

        return;
      }
      const { ticket } = await input.connection.call(
        "terminals.connect",
        input.connection.supports("terminals.connect", "stream_history")
          ? { stream_history: true }
          : {},
        { signal: stop.signal },
      );

      if (disposed) return;
      const socket = dataSocket();
      let closedWith: number | undefined;
      let first = true;

      socket.addEventListener("close", (event) => {
        closedWith = event.code;
      });

      const opened: TerminalLane = new TerminalLane(
        socket,
        {
          ticket,
          terminal: input.terminalId,
          client: input.terminalId,
          name: DEVICE_NAMES[getShellBridge().platform] ?? "Desktop",
          ...(position === undefined ? {} : { resume: position }),
        },
        (frame) => {
          if (lane !== opened) return;

          if (first) {
            first = false;
            wait = RETRY_FIRST_MS;
            wanted = "";
            syncSize();
          }
          receive(frame);
        },
        (ended) => {
          if (lane !== opened) return;
          position = opened.position;
          lane = undefined;

          if (disposed || phase !== "running" || ended === "exited") return;

          if (ended instanceof Error) {
            end({ kind: "failed", message: ended.message });
          } else if (closedWith === LANE_RESET) {
            void holdsTerminal(input.connection, input.terminalId)
              .catch(() => true)
              .then((held) => {
                if (held) reconnect();
                else if (!disposed) {
                  end({ kind: "failed", message: "This terminal was closed on the server." });
                }
              });
          } else {
            reconnect();
          }
        },
      );

      lane = opened;
    };

    const reconnect = (): void => {
      if (disposed || phase !== "running") return;
      clearTimeout(retry);
      retry = setTimeout(() => void connect().catch(reconnect), wait);
      wait = Math.min(wait * 2, RETRY_MOST_MS);
    };

    surface.fit();
    await connect().catch(reconnect);
  })().catch((cause: unknown) => {
    if (stop.signal.aborted || disposed) return;
    end({ kind: "failed", message: errorMessage(cause) });
  });

  return {
    show: (next) => {
      visible = true;
      takesFocus = next;
      activeHandle?.show(next);
    },
    hide: () => {
      visible = false;
      activeHandle?.hide();
    },
    focus: () => activeHandle?.focus(),
    dispose: () => {
      if (disposed) return;
      disposed = true;
      stop.abort();
      clearTimeout(retry);
      lane?.close();
      lane = undefined;
      activeHandle?.dispose();
      if (startState === "started") cleanupServer();
    },
  };
}

/** An exit without a code is a shell its server took with it. */
export function exitMessage(code: number | null): string {
  if (code === null) return "The Nyte server restarted, which ended this shell.";
  if (code === -1) return "Shell was ended by a signal";

  return code === 0 ? "Shell exited" : `Shell exited with code ${String(code)}`;
}

function MountHook({
  onMount,
  onUnmount,
}: {
  readonly onMount: () => void;
  readonly onUnmount?: () => void;
}): null {
  useMountEffect(() => {
    onMount();

    return onUnmount;
  });

  return null;
}

function TerminalTabSession(propsInput: {
  readonly connection: Connection;
  readonly folder: string;
  readonly tab: TerminalRun;
  readonly visible: boolean;
  readonly focused: boolean;
  readonly onTitle: (title: string) => void;
  readonly onStart: (terminal: IdTerminal) => void;
  readonly onStatus: (status: TerminalStatus) => void;
  readonly onRestart: () => void;
}): ReactElement {
  const { connection, folder, tab, visible, focused, onTitle, onStart, onStatus, onRestart } =
    propsInput;
  const containerRef = useRef<HTMLDivElement>(null);
  const sessionRef = useRef<SessionController | null>(null);
  const [initial] = useState({ visible, focused });

  useMountEffect(() => {
    const container = containerRef.current;

    if (container === null) return;
    onStart(tab.terminalId);
    const controller = mountTerminalSession({
      connection,
      folder,
      terminalId: tab.terminalId,
      container,
      initialVisible: initial.visible,
      initialFocused: initial.focused,
      onTitle,
      onStatus,
    });
    sessionRef.current = controller;

    return () => {
      sessionRef.current = null;
      controller.dispose();
    };
  });

  const banner =
    tab.status.kind === "exited"
      ? {
          danger: false,
          message: exitMessage(tab.status.code),
        }
      : tab.status.kind === "failed"
        ? { danger: true, message: tab.status.message }
        : null;

  return (
    <div {...props(styles.panel)}>
      {visible && (
        <MountHook
          onMount={() => sessionRef.current?.show(focused)}
          onUnmount={() => sessionRef.current?.hide()}
        />
      )}
      {banner !== null && (
        <Banner
          tone={banner.danger ? "danger" : "neutral"}
          action={
            <Button size="sm" variant="outline" icon="refresh" onClick={onRestart}>
              Restart
            </Button>
          }
        >
          {banner.message}
        </Banner>
      )}
      <div
        ref={containerRef}
        onPointerDown={() => sessionRef.current?.focus()}
        {...props(styles.viewport)}
      />
    </div>
  );
}

export function TerminalSession({
  connection,
  folder,
  host,
  visible,
  focused,
  kept,
  onTitle,
  onStart,
  onClose,
}: {
  readonly connection: Connection;
  readonly folder: string;
  readonly host: HTMLElement;
  readonly visible: boolean;
  readonly focused: boolean;
  readonly kept: () => IdTerminal | undefined;
  readonly onTitle: (title: string) => void;
  readonly onStart: (terminal: IdTerminal) => void;
  readonly onClose: () => void;
}): ReactElement {
  const [run, setRun] = useState<TerminalRun>(() => ({
    terminalId: kept() ?? createTerminalId(),
    status: { kind: "starting" },
    generation: 0,
  }));

  useMountEffect(() => onClose);

  return createPortal(
    <TerminalTabSession
      key={run.generation}
      connection={connection}
      folder={folder}
      tab={run}
      visible={visible}
      focused={focused}
      onTitle={onTitle}
      onStart={onStart}
      onStatus={(status) => setRun((current) => ({ ...current, status }))}
      onRestart={() =>
        setRun((current) => ({
          terminalId: createTerminalId(),
          status: { kind: "starting" },
          generation: current.generation + 1,
        }))
      }
    />,
    host,
  );
}

const styles = create({
  panel: {
    display: "flex",
    flexDirection: "column",
    flex: 1,
    minWidth: 0,
    minHeight: 0,
  },
  viewport: { flex: 1, minWidth: 0, minHeight: 0, overflow: "clip" },
});
