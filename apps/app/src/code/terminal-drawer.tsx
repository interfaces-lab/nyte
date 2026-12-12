import type { Connection } from "@nyte-ai/sdk/connect";
import { ServerError } from "@nyte-ai/sdk/server";
import type { IdTerminal } from "@nyte-ai/sdk/server";
import { Button } from "@nyte-ai/ui/button";
import { Icon } from "@nyte-ai/ui/icon";
import { hairline } from "@nyte-ai/ui/styles/hairline.stylex";
import { control, space } from "@nyte-ai/ui/styles/schema.stylex";
import { text, truncate } from "@nyte-ai/ui/styles/text.stylex";
import { role } from "@nyte-ai/ui/styles/vars.stylex";
import { intent } from "@nyte-ai/ui/surface-theme";
import { Tabs } from "@nyte-ai/ui/tabs";
import { useMountEffect } from "@nyte-ai/ui/use-mount-effect";
import { create, props } from "@stylexjs/stylex";
import { useId, useRef, useState } from "react";
import type { ReactElement } from "react";
import { editorTabStyles } from "../editor/editor-tabs.stylex.ts";
import { loadGhostty } from "../terminal/ghostty.ts";
import { findLink } from "../terminal/terminal-links.ts";
import { attachPointer } from "../terminal/terminal-pointer.ts";
import { openTerminalSurface } from "../terminal/terminal-surface.ts";
import { terminalStyles } from "../terminal/terminal.stylex.ts";
import type { KeyInput, Terminal } from "../terminal/vt/index.ts";
import { errorMessage } from "./format.ts";
import { ResizeSash } from "./resize-sash.tsx";
import { shell } from "../theme/schema.stylex.ts";

const DEFAULT_DRAWER_HEIGHT = 240;
const MIN_DRAWER_HEIGHT = 140;
const MAX_DRAWER_HEIGHT = 600;
const RESIZE_DEBOUNCE_MS = 60;
const SKIPPED_NOTICE = "\r\n\u001B[2m[output skipped]\u001B[0m\r\n";

const encoder = new TextEncoder();
const decoder = new TextDecoder();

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

interface TerminalTab {
  readonly key: string;
  readonly terminalId: IdTerminal;
  readonly index: number;
  readonly title: string;
  readonly status: TerminalStatus;
  readonly generation: number;
}

interface DrawerState {
  readonly tabs: readonly TerminalTab[];
  readonly activeKey: string | null;
  readonly nextIndex: number;
}

interface SessionController {
  show(): void;
  hide(): void;
  focus(): void;
  dispose(): void;
}

export interface TerminalDrawerProps {
  readonly connection: Connection;
  readonly folder: string;
  readonly open: boolean;
  readonly onClose: () => void;
  readonly maximized?: boolean;
  readonly onToggleMaximize?: () => void;
}

function createTerminalId(): IdTerminal {
  return `term_${crypto.randomUUID().toLowerCase()}`;
}

function makeTab(index: number): TerminalTab {
  return {
    key: `term-${crypto.randomUUID()}`,
    terminalId: createTerminalId(),
    index,
    title: `Terminal ${String(index)}`,
    status: { kind: "starting" },
    generation: 0,
  };
}

function macPlatform(): boolean {
  return (
    document.documentElement.dataset["platform"] === "darwin" || /mac/iu.test(navigator.platform)
  );
}

function stopAndRemove(connection: Connection, id: IdTerminal): void {
  void connection
    .call("terminals.stop", { id })
    .catch(() => undefined)
    .then(() => connection.call("terminals.remove", { id }))
    .catch(() => undefined);
}

function attachTerminalInput(host: {
  readonly terminal: Terminal;
  readonly element: HTMLElement;
  readonly textarea: HTMLTextAreaElement;
  readonly takesInput: () => boolean;
  readonly send: (bytes: Uint8Array) => void;
  readonly typed: () => void;
  readonly focused: (focused: boolean) => void;
}): () => void {
  const listeners = new AbortController();
  const mac = macPlatform();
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
    if (event.isComposing || event.key === "Process" || event.key === "Dead") return;
    committed = "";
    if (event.ctrlKey && event.code === "Backquote") return;
    if ((event.metaKey || (event.ctrlKey && event.shiftKey)) && event.key.toLowerCase() === "c") {
      event.preventDefault();
      const selected = terminal.selectionText();
      if (selected !== "") void navigator.clipboard.writeText(selected).catch(() => undefined);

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
    if (mac ? event.metaKey : event.ctrlKey && event.shiftKey && event.key.toLowerCase() === "v") {
      return;
    }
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
  readonly onTitle: (title: string) => void;
  readonly onStatus: (status: TerminalStatus) => void;
}): SessionController {
  const stop = new AbortController();
  const mac = macPlatform();
  let disposed = false;
  let visible = input.initialVisible;
  let phase: "starting" | "running" | "ended" = "starting";
  let startState: "idle" | "starting" | "started" = "idle";
  let cleanedUp = false;
  let pendingInput: string[] = [];
  let writeChain = Promise.resolve();
  let activeHandle: SessionController | undefined;

  const cleanupServer = (): void => {
    if (cleanedUp) return;
    cleanedUp = true;
    stopAndRemove(input.connection, input.terminalId);
  };

  window.addEventListener(
    "beforeunload",
    () => {
      if (startState !== "idle") cleanupServer();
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

  const lookupRecord = async () => {
    const listed = await input.connection
      .call("terminals.list", {}, { signal: stop.signal })
      .catch(() => undefined);

    return listed?.terminals.find((item) => item.id === input.terminalId);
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
    textarea.className = props(terminalStyles.input).className ?? "";
    textarea.style.left = "0";
    textarea.style.top = "0";

    let focused = false;
    let resizeTimer: ReturnType<typeof setTimeout> | undefined;
    let lastSentSize = "";
    let inputRect = "";

    const syncSize = (): void => {
      const size = surface.fitted();
      const key = `${String(size.cols)}:${String(size.rows)}`;

      if (phase === "starting") return;

      if (key === lastSentSize || phase !== "running") {
        surface.resize(size);

        return;
      }

      lastSentSize = key;
      void input.connection
        .call(
          "terminals.resize",
          { id: input.terminalId, columns: size.cols, rows: size.rows },
          { signal: stop.signal },
        )
        .catch(() => undefined)
        .then(() => {
          if (!disposed && lastSentSize === key) surface.resize(size);
        });
    };

    const surface = await openTerminalSurface(engine, stage, {
      grid: "program",
      cursor: "shell",
      newlineMode: false,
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
      settled: () => undefined,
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

    activeHandle = {
      show() {
        visible = true;
        surface.show();
        if (screenElement.checkVisibility()) focusInput();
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
        surface.dispose();
        screenElement.remove();
      },
    };

    if (visible) activeHandle.show();

    const startSize = surface.fitted();
    lastSentSize = `${String(startSize.cols)}:${String(startSize.rows)}`;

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

    surface.fit();
    syncSize();

    const initialRecord = await lookupRecord();

    if (disposed) return;

    let lastOffset: number | undefined = initialRecord?.epoch === undefined ? undefined : 0;
    let lastEpoch: number | undefined = initialRecord?.epoch;
    let reconnects = 0;

    while (!stop.signal.aborted) {
      const params =
        lastOffset !== undefined && lastEpoch !== undefined
          ? { id: input.terminalId, after: lastOffset, epoch: lastEpoch }
          : { id: input.terminalId };

      try {
        for await (const event of input.connection.watch("terminals.attach", params, {
          signal: stop.signal,
        })) {
          if (disposed) return;
          reconnects = 0;
          lastOffset = event.offset;
          if (event.epoch !== undefined) lastEpoch = event.epoch;
          if (event.reset === true) {
            terminal.reset();
            terminal.clearSelection();
            if (event.offset > 0) terminal.write(encoder.encode(SKIPPED_NOTICE));
            surface.draw(true);
          }
          if (event.data.length > 0) {
            terminal.write(encoder.encode(event.data));
            surface.draw(false);
          }
        }
        if (stop.signal.aborted || disposed) return;
        const record = await lookupRecord();
        phase = "ended";
        input.onStatus({ kind: "exited", code: record?.exit?.code ?? null });

        return;
      } catch (cause) {
        if (stop.signal.aborted || disposed) return;
        if (
          cause instanceof ServerError &&
          cause.code === "unknown" &&
          lastOffset !== undefined &&
          lastEpoch !== undefined &&
          reconnects < 3
        ) {
          reconnects += 1;
          continue;
        }
        phase = "ended";
        input.onStatus({ kind: "failed", message: errorMessage(cause) });

        return;
      }
    }
  })().catch((cause: unknown) => {
    if (stop.signal.aborted || disposed) return;
    phase = "ended";
    input.onStatus({ kind: "failed", message: errorMessage(cause) });
  });

  return {
    show: () => {
      visible = true;
      activeHandle?.show();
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
      activeHandle?.dispose();
      if (startState === "started") cleanupServer();
    },
  };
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
  readonly tab: TerminalTab;
  readonly visible: boolean;
  readonly onTitle: (title: string) => void;
  readonly onStatus: (status: TerminalStatus) => void;
  readonly onRestart: () => void;
}): ReactElement {
  const { connection, folder, tab, visible, onTitle, onStatus, onRestart } = propsInput;
  const containerRef = useRef<HTMLDivElement>(null);
  const sessionRef = useRef<SessionController | null>(null);
  const initialVisible = useRef(visible);

  useMountEffect(() => {
    const container = containerRef.current;

    if (container === null) return;
    const controller = mountTerminalSession({
      connection,
      folder,
      terminalId: tab.terminalId,
      container,
      initialVisible: initialVisible.current,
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
          message:
            tab.status.code === 0 || tab.status.code === null
              ? "Shell exited"
              : `Shell exited with code ${String(tab.status.code)}`,
        }
      : tab.status.kind === "failed"
        ? { danger: true, message: tab.status.message }
        : null;

  return (
    <div {...props(styles.panel)}>
      {visible && (
        <MountHook
          onMount={() => sessionRef.current?.show()}
          onUnmount={() => sessionRef.current?.hide()}
        />
      )}
      {banner !== null && (
        <div
          role={banner.danger ? "alert" : "status"}
          {...props(text.sm, banner.danger && intent.danger, styles.banner, hairline.blockEnd)}
        >
          <span>{banner.message}</span>
          <Button size="sm" variant="outline" icon="refresh" onClick={onRestart}>
            Restart
          </Button>
        </div>
      )}
      <div
        ref={containerRef}
        onPointerDown={() => sessionRef.current?.focus()}
        {...props(styles.viewport)}
      />
    </div>
  );
}

export function TerminalDrawer({
  connection,
  folder,
  open,
  onClose,
  maximized,
  onToggleMaximize,
}: TerminalDrawerProps): ReactElement | null {
  const [state, setState] = useState<DrawerState>(() => {
    if (!open) return { tabs: [], activeKey: null, nextIndex: 1 };
    const first = makeTab(1);

    return { tabs: [first], activeKey: first.key, nextIndex: 2 };
  });
  const [internalMaximized, setInternalMaximized] = useState(false);
  const [height, setHeight] = useState(DEFAULT_DRAWER_HEIGHT);
  const ids = useId();
  const expanded = maximized ?? internalMaximized;

  const addTab = (onlyIfEmpty = false): void =>
    setState((current) => {
      if (onlyIfEmpty && current.tabs.length > 0) return current;
      const created = makeTab(current.nextIndex);

      return {
        tabs: [...current.tabs, created],
        activeKey: created.key,
        nextIndex: current.nextIndex + 1,
      };
    });

  const updateTab = (key: string, change: (tab: TerminalTab) => TerminalTab): void =>
    setState((current) => ({
      ...current,
      tabs: current.tabs.map((tab) => (tab.key === key ? change(tab) : tab)),
    }));

  const closeTab = (key: string): void => {
    const target = state.tabs.find((tab) => tab.key === key);
    const closedLast = state.tabs.length <= 1 && target !== undefined;

    setState((current) => {
      const index = current.tabs.findIndex((tab) => tab.key === key);

      if (index === -1) return current;
      const nextTabs = current.tabs.filter((tab) => tab.key !== key);
      const nextActive =
        current.activeKey === key
          ? (nextTabs[Math.min(index, nextTabs.length - 1)]?.key ?? null)
          : current.activeKey;

      return { ...current, tabs: nextTabs, activeKey: nextActive };
    });

    if (closedLast) onClose();
  };

  const restartTab = (key: string): void => {
    updateTab(key, (tab) => ({
      ...tab,
      terminalId: createTerminalId(),
      title: `Terminal ${String(tab.index)}`,
      status: { kind: "starting" },
      generation: tab.generation + 1,
    }));
  };

  if (!open && state.tabs.length === 0) return null;

  return (
    <section
      aria-label="Terminal"
      hidden={!open}
      {...props(
        styles.drawer,
        hairline.blockStart,
        expanded ? styles.drawerMaximized : styles.drawerSized(height),
      )}
    >
      {open && state.tabs.length === 0 && <MountHook onMount={() => addTab(true)} />}

      {!expanded && (
        <ResizeSash
          orientation="horizontal"
          label="Resize terminal"
          xstyle={styles.sash}
          onStart={() => height}
          onDrag={(delta, startHeight) =>
            setHeight(Math.max(MIN_DRAWER_HEIGHT, Math.min(MAX_DRAWER_HEIGHT, startHeight - delta)))
          }
        />
      )}

      <div {...props(styles.header, hairline.blockEnd)}>
        <div {...props(styles.tabsSlot)}>
          <Tabs.Root
            value={state.activeKey}
            xstyle={editorTabStyles.root}
            onValueChange={(value) => {
              const key = String(value);

              setState((current) =>
                current.activeKey === key ? current : { ...current, activeKey: key },
              );
            }}
          >
            <Tabs.List aria-label="Terminal sessions" xstyle={editorTabStyles.tabs}>
              {state.tabs.map((tab) => {
                const selected = tab.key === state.activeKey;

                return (
                  <span
                    key={tab.key}
                    role="presentation"
                    {...props(
                      editorTabStyles.item,
                      selected && [
                        editorTabStyles.selected,
                        editorTabStyles.kept,
                        editorTabStyles.closeShown,
                      ],
                    )}
                  >
                    <Tabs.Tab
                      variant="bare"
                      value={tab.key}
                      id={`${ids}-tab-${tab.key}`}
                      aria-controls={`${ids}-panel-${tab.key}`}
                      title={tab.title}
                      xstyle={editorTabStyles.tab}
                      onAuxClick={(event) => {
                        if (event.button !== 1) return;
                        event.preventDefault();
                        closeTab(tab.key);
                      }}
                    >
                      <Icon name="console" size="sm" />
                      <span {...props(editorTabStyles.label, truncate)}>{tab.title}</span>
                    </Tabs.Tab>
                    <span {...props(editorTabStyles.close)}>
                      <Button
                        size="2xs"
                        variant="ghost"
                        iconOnly
                        icon="x"
                        tabIndex={selected ? 0 : -1}
                        aria-label={`Close ${tab.title}`}
                        onClick={() => closeTab(tab.key)}
                      />
                    </span>
                  </span>
                );
              })}
            </Tabs.List>
          </Tabs.Root>

          <Button
            size="sm"
            variant="ghost"
            iconOnly
            icon="plus"
            aria-label="New terminal"
            onClick={() => addTab()}
          />
        </div>

        <div role="toolbar" aria-label="Terminal controls" {...props(styles.actions)}>
          <Button
            size="sm"
            variant="ghost"
            iconOnly
            icon={expanded ? "minimize" : "expand"}
            aria-label={expanded ? "Restore terminal height" : "Maximize terminal"}
            onClick={() => {
              if (onToggleMaximize !== undefined) onToggleMaximize();
              else setInternalMaximized((current) => !current);
            }}
          />
          <Button
            size="sm"
            variant="ghost"
            iconOnly
            icon="chevron-down"
            aria-label="Hide terminal"
            onClick={onClose}
          />
        </div>
      </div>

      <div {...props(styles.body)}>
        {state.tabs.map((tab) => {
          const active = tab.key === state.activeKey;

          return (
            <div
              key={tab.key}
              id={`${ids}-panel-${tab.key}`}
              role="tabpanel"
              aria-labelledby={`${ids}-tab-${tab.key}`}
              hidden={!active}
              {...props(styles.panel)}
            >
              <TerminalTabSession
                key={`${tab.key}:${String(tab.generation)}`}
                connection={connection}
                folder={folder}
                tab={tab}
                visible={open && active}
                onTitle={(title) =>
                  updateTab(tab.key, (current) =>
                    current.title === title ? current : { ...current, title },
                  )
                }
                onStatus={(status) => updateTab(tab.key, (current) => ({ ...current, status }))}
                onRestart={() => restartTab(tab.key)}
              />
            </div>
          );
        })}
      </div>
    </section>
  );
}

const styles = create({
  drawer: {
    position: "relative",
    display: { default: "flex", ":is([hidden])": "none" },
    flexDirection: "column",
    flexShrink: 0,
    minWidth: 0,
    minHeight: 0,
    borderRadius: shell.insetCardRadius,
    backgroundColor: role.surfaceMaterial,
    overflow: "clip",
  },
  drawerSized: (height: number) => ({ height }),
  drawerMaximized: { flex: 1, minHeight: "60%" },
  sash: {
    position: "absolute",
    insetBlockStart: -2,
    insetInline: 0,
  },
  header: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.s1_5,
    height: control.heightXl,
    flexShrink: 0,
    paddingInline: space.s1_5,
  },
  tabsSlot: {
    display: "flex",
    alignItems: "center",
    gap: space.s1,
    flex: 1,
    minWidth: 0,
    height: "100%",
    overflow: "clip",
  },
  actions: { display: "flex", alignItems: "center", gap: space.px, flexShrink: 0 },
  body: { position: "relative", display: "flex", flex: 1, minWidth: 0, minHeight: 0 },
  panel: {
    display: { default: "flex", ":is([hidden])": "none" },
    flexDirection: "column",
    flex: 1,
    minWidth: 0,
    minHeight: 0,
  },
  banner: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.s2,
    paddingBlock: space.s1_5,
    paddingInline: space.s3,
    color: role.contentSecondary,
    flexShrink: 0,
  },
  viewport: { flex: 1, minWidth: 0, minHeight: 0, overflow: "clip" },
});
