import { create, props } from "@stylexjs/stylex";
import { Tabs } from "@nyte-ai/ui/tabs";
import { useRef, useSyncExternalStore } from "react";
import type { ReactElement } from "react";
import type { SessionId } from "@nyte-ai/sdk";
import type { ClientCapabilities } from "../contract/client-actions.ts";
import { ConfirmDialog } from "@nyte-ai/ui/alert-dialog";
import { TaskMark } from "../components/task-mark.tsx";
import {
  MOVE_SHORTCUTS,
  readMoveStep,
  SortableItem,
  SortableList,
} from "../components/sortable-strip.tsx";
import { Icon } from "@nyte-ai/ui/icon";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "@nyte-ai/ui/context-menu";
import { Menu, MenuContent, MenuItem, MenuTrigger } from "@nyte-ai/ui/menu";
import { Loader } from "@nyte-ai/ui/loader";
import { Spinner } from "@nyte-ai/ui/spinner";
import { Button } from "@nyte-ai/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@nyte-ai/ui/tooltip";
import { hairline } from "@nyte-ai/ui/styles/hairline.stylex";
import { chatTitle, NEW_CHAT_TITLE, useChat } from "../chats/index.ts";
import { fittingTabs, pixels, useTabRoom } from "../components/tab-fit.ts";
import type { TabRoom } from "../components/tab-fit.ts";
import { appShape, workbenchLaunchers } from "../workbench/app-shape.ts";
import { windowTabs } from "../tabs/window-tabs.ts";
import { stripStyles } from "./window-tab-strip.stylex.ts";
import { tab as tabSize } from "../theme/schema.stylex.ts";
import { control, glyph, media, radius, space, target } from "@nyte-ai/ui/styles/schema.stylex";
import { surfaceTheme } from "@nyte-ai/ui/surface-theme";
import { appearance, motion, role, type } from "@nyte-ai/ui/styles/vars.stylex";
import {
  tabSlot,
  WORKBENCH_CHAT_TAB,
  WORKBENCH_KINDS,
  workbenchNarrow,
  workbenchShowsChat,
} from "../workbench/model.ts";
import type {
  WorkbenchScope,
  WorkbenchStripTab,
  WorkbenchTab,
  WorkbenchTabId,
  WorkbenchViewKey,
  WorkbenchViewState,
} from "../workbench/model.ts";
import { activeWorkbenchTab, tabPresentation, workbenchStripTabs } from "../workbench/selectors.ts";
import { workbench } from "../workbench/store.ts";
import { launch } from "../commands/launch.ts";
import {
  closeTab,
  confirmTerminalClose,
  dismissTerminalClose,
  pendingTerminalClose,
} from "../commands/close-tab.ts";
import { readDeferred } from "../lib/deferred.tsx";
import { useCanvasEditing } from "../canvas/canvas-activity.ts";
import { useSideChatMark } from "../chat/side-chat/side-chats.ts";
import { useTerminalRuntime } from "../terminal/terminal-store.ts";
import type { ProgramRecord } from "../terminal/terminal-program-status.ts";

const TAB_CONTENT_FADE =
  "linear-gradient(to right, black calc(100% - 36px), transparent calc(100% - 12px))";

const styles = create({
  root: {
    display: "flex",
    alignItems: "center",
    gap: space.px,
    flex: 1,
    minWidth: 0,
    WebkitAppRegion: "drag",
  },
  control: { display: "inline-flex", flexShrink: 0, WebkitAppRegion: "no-drag" },
  tabs: {
    display: "flex",
    minWidth: 0,
    overflowX: "clip",
    WebkitAppRegion: "no-drag",
  },
  list: {
    display: "flex",
    alignItems: "center",
    gap: space.px,
    minWidth: 0,
    WebkitAppRegion: "initial",
  },
  slot: { display: "flex" },
  kept: { flexShrink: 0 },
  cap: (width: number) => ({ maxWidth: `min(200px, ${String(width)}px)` }),
  item: {
    "--_tab-close-opacity": {
      default: "0",
      ":hover": { [media.hover]: "1" },
      ":has(:focus-visible)": "1",
      "@media (hover: none)": "1",
    },
    "--_tab-close-pointer-events": {
      default: "none",
      ":hover": { [media.hover]: "auto" },
      ":has(:focus-visible)": "auto",
      "@media (hover: none)": "auto",
    },
    "--_tab-content-mask": {
      default: "none",
      ":hover": { [media.hover]: TAB_CONTENT_FADE },
      ":has(:focus-visible)": TAB_CONTENT_FADE,
      "@media (hover: none)": TAB_CONTENT_FADE,
    },
    position: "relative",
    display: "flex",
    alignItems: "center",
    flexGrow: 1,
    minWidth: tabSize.minWidth,
    maxWidth: 200,
    height: control.heightSm,
    minHeight: target.min,
    borderRadius: radius.control,
    backgroundColor: {
      default: "transparent",
      ":hover": { [media.hover]: role.fillTertiary },
    },
    color: {
      default: role.contentSecondary,
      ":hover": { [media.hover]: role.contentPrimary },
    },
  },
  withoutClose: { "--_tab-content-mask": "none" },
  chatItem: { flexGrow: 0 },
  tab: {
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    flexGrow: 1,
    flexShrink: 1,
    minWidth: 0,
    height: "100%",
    paddingBlock: space.s0_5,
    paddingInlineStart: space.s1,
    paddingInlineEnd: space.s1_5,
    borderRadius: radius.control,
    fontFamily: type.fontSans,
    fontSize: type.fontBase,
    lineHeight: type.leadingBase,
    letterSpacing: type.letterBase,
    cursor: appearance.cursorInteractive,
    whiteSpace: "nowrap",
  },
  content: {
    display: "inline-flex",
    alignItems: "center",
    gap: space.s1_5,
    minWidth: 0,
    WebkitMaskImage: "var(--_tab-content-mask)",
    maskImage: "var(--_tab-content-mask)",
  },
  agentTerminal: {
    color: {
      default: role.contentSecondary,
      ":hover": { [media.hover]: role.contentPrimary },
      ":focus-within": role.contentPrimary,
    },
  },
  label: { minWidth: 0, overflow: "hidden", textOverflow: "ellipsis" },
  chatTab: { paddingInlineEnd: space.s1 },
  chatContent: {
    display: "inline-flex",
    alignItems: "center",
    minWidth: glyph.md,
    overflow: "hidden",
  },
  chatLabel: { marginInlineStart: space.s1_5, paddingInlineEnd: space.s0_5 },
  tabIcon: { display: "inline-flex" },
  running: {
    display: "inline-flex",
    width: glyph.md,
    height: glyph.md,
    flexShrink: 0,
  },
  unread: {
    flexShrink: 0,
    width: space.s2,
    height: space.s2,
    borderRadius: radius.pill,
    backgroundColor: role.contentAccent,
  },
  close: {
    position: "absolute",
    insetBlock: 0,
    insetInlineEnd: space.s1,
    zIndex: 1,
    display: "flex",
    alignItems: "center",
    opacity: "var(--_tab-close-opacity)",
    pointerEvents: "var(--_tab-close-pointer-events)",
    transitionProperty: "opacity",
    transitionDuration: motion.durationFast,
    transitionTimingFunction: motion.easeOut,
  },
});

function CanvasTabContent({
  tab,
}: {
  readonly tab: Extract<WorkbenchTab, { readonly kind: "canvas" }>;
}): ReactElement {
  const editing = useCanvasEditing(tab.sessionId, tab.part);

  return (
    <span
      {...props(editing && surfaceTheme.purple, styles.content, editing && styles.agentTerminal)}
    >
      <span {...props(styles.tabIcon)}>
        <Icon name={WORKBENCH_KINDS.canvas.icon} size="md" />
      </span>
      <span {...props(styles.label)}>{tab.title}</span>
      {editing && (
        <span aria-label="Updating" {...props(styles.running)}>
          <Spinner />
        </span>
      )}
    </span>
  );
}

function SideChatTabContent({ parent }: { readonly parent: SessionId | undefined }): ReactElement {
  return (
    <span {...props(styles.content)}>
      <span {...props(styles.tabIcon)}>
        <Icon name={WORKBENCH_KINDS.side.icon} size="md" />
      </span>
      <span {...props(styles.label)}>{WORKBENCH_KINDS.side.label}</span>
      {parent !== undefined && <SideChatMark key={parent} parent={parent} />}
    </span>
  );
}

function SideChatMark({ parent }: { readonly parent: SessionId }): ReactElement {
  const mark = useSideChatMark(parent);

  return (
    <>
      {mark.working && (
        <span aria-label="Working" {...props(styles.running)}>
          <Spinner />
        </span>
      )}
      {mark.unread && <span aria-label="New reply" {...props(styles.unread)} />}
    </>
  );
}

function ChatTabLabel({ sessionId }: { readonly sessionId: SessionId }): ReactElement {
  const chat = useChat(sessionId);

  return <>{chatTitle(chat.kind === "ready" ? chat.chat : undefined)}</>;
}

const PROGRAM_URGENCY = ["blocked", "error", "working", "done"] as const;

const PROGRAM_LABELS = {
  working: "Working",
  done: "Done",
  blocked: "Needs attention",
  error: "Failed",
  permission: "Needs approval",
  question: "Needs an answer",
  auth: "Sign in required",
} as const;

function describeProgram(program: ProgramRecord): string {
  const label = PROGRAM_LABELS[program.kind ?? program.state];
  const progress = program.progress === undefined ? "" : ` ${String(program.progress)}%`;

  return [program.title ?? program.id, label + progress, program.msg]
    .filter((part) => part !== undefined && part !== "")
    .join(" · ");
}

const PROGRAM_MARKS = {
  working: <TaskMark state="working" job />,
  blocked: <TaskMark state="waiting" />,
  done: <TaskMark state="done" unread />,
  error: <TaskMark state="failed" />,
} satisfies Record<ProgramRecord["state"], ReactElement>;

export function WorkbenchTabStrip({
  viewKey,
  view,
  scope,
  capabilities,
  sessionId,
}: {
  readonly viewKey: WorkbenchViewKey;
  readonly view: WorkbenchViewState;
  readonly scope: WorkbenchScope;
  readonly capabilities: ClientCapabilities;
  readonly sessionId?: SessionId;
}): ReactElement {
  const terminals = useTerminalRuntime();
  const stripRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const [room, attachRoom, attachActive] = useTabRoom(measureStrip);

  const attachStrip = (element: HTMLDivElement | null): (() => void) | undefined => {
    stripRef.current = element;

    return attachRoom(element);
  };

  const terminalCloseRef = useRef<HTMLButtonElement>(null);
  const pending = useSyncExternalStore(pendingTerminalClose.subscribe, pendingTerminalClose.read);
  const terminalClose = pending.kind !== "closed" && pending.view === viewKey ? pending : undefined;

  const chatPanel = appShape().panel === "chat";
  const listed = workbenchStripTabs(view, scope, capabilities);

  const tabs = chatPanel && listed.length === 1 && listed[0]?.kind === "editor" ? [] : listed;

  const chatShowing = workbenchShowsChat(view.layout);

  const active = activeWorkbenchTab(view, scope, capabilities);

  const activeValue = chatShowing
    ? WORKBENCH_CHAT_TAB
    : active === null || tabs.length === 0
      ? null
      : tabSlot(active);

  const chatTab = view.layout.kind === "maximized" && (!chatPanel || workbenchNarrow(view.layout));

  const inactive = [...(chatTab ? [WORKBENCH_CHAT_TAB] : []), ...tabs.map((tab) => tab.id)].filter(
    (id) => id !== activeValue,
  );

  const overflow = inactive.slice(fittingTabs(room, inactive.length));
  const shownTabs = tabs.filter((tab) => !overflow.includes(tab.id));

  const cap =
    room === undefined ? undefined : styles.cap(room.width - (overflow.length > 0 ? room.more : 0));

  const chatLabel =
    sessionId === undefined ? NEW_CHAT_TITLE : <ChatTabLabel sessionId={sessionId} />;

  const activateTab = (id: WorkbenchTabId): void => {
    if (id === WORKBENCH_CHAT_TAB) {
      workbench.dispatch(viewKey, { kind: "show-chat" });

      return;
    }

    const tab = tabs.find((entry) => entry.id === id);

    if (tab !== undefined) {
      workbench.dispatch(viewKey, {
        kind: "activate",
        id: tab.kind === "editor" ? tab.target : tab.id,
      });
    }
  };

  const focusSelectedTab = (): void => {
    requestAnimationFrame(() => {
      const selected = stripRef.current?.querySelector('[role="tab"][aria-selected="true"]');

      if (selected instanceof HTMLElement) selected.focus();
      else document.getElementById("workbench-toggle")?.focus();
    });
  };

  const close = (tab: WorkbenchStripTab): void => {
    void closeTab(viewKey, tab.id).then((outcome) => {
      if (outcome.kind === "closed") focusSelectedTab();
    });
  };

  return (
    <div ref={attachStrip} data-nyte-workbench="" {...props(styles.root)}>
      <Tabs.Root ref={listRef} value={activeValue} xstyle={styles.tabs} onValueChange={activateTab}>
        <Tabs.List aria-label="Workbench tabs" xstyle={styles.list}>
          {chatTab && !overflow.includes(WORKBENCH_CHAT_TAB) && (
            <div
              ref={chatShowing ? attachActive : undefined}
              role="presentation"
              data-strip-active={chatShowing ? "" : undefined}
              {...props(
                styles.item,
                styles.chatItem,
                styles.withoutClose,
                chatShowing && [stripStyles.tabActive, hairline.ring, styles.kept, cap],
              )}
            >
              <Tabs.Tab
                variant="bare"
                id={`${viewKey}-tab-${WORKBENCH_CHAT_TAB}`}
                value={WORKBENCH_CHAT_TAB}
                aria-controls={`${viewKey}-panel-${WORKBENCH_CHAT_TAB}`}
                xstyle={[styles.tab, styles.chatTab]}
              >
                <span {...props(styles.chatContent)}>
                  <span aria-hidden {...props(stripStyles.glyph)}>
                    <Icon name="new-chat" size="sm" />
                  </span>
                  <span {...props(styles.label, styles.chatLabel)}>{chatLabel}</span>
                </span>
              </Tabs.Tab>
            </div>
          )}
          <SortableList
            ids={shownTabs.map((tab) => tab.id)}
            listRef={listRef}
            onPick={activateTab}
            onReorder={(order, id) => {
              const after = order[order.indexOf(id) + 1];

              workbench.dispatch(viewKey, {
                kind: "move-slot",
                slot: id,
                before: after ?? null,
              });
            }}
          >
            {shownTabs.map((tab) => {
              const selected = activeValue === tab.id;
              const terminal = tab.kind === "terminal" ? terminals.get(tab.id) : undefined;
              const presentation = tabPresentation(tab, undefined, terminal);
              const label = presentation.label;

              const program = PROGRAM_URGENCY.map((state) =>
                terminal?.program.findLast((record) => record.state === state),
              ).find((record) => record !== undefined);

              const agentTerminal = terminal !== undefined && terminal.kind === "job";

              const running =
                program === undefined && agentTerminal && terminal.state.kind === "running";

              const trigger = (
                <div
                  ref={selected ? attachActive : undefined}
                  role="presentation"
                  data-strip-active={selected ? "" : undefined}
                  {...props(
                    agentTerminal && surfaceTheme.purple,
                    styles.item,
                    agentTerminal && styles.agentTerminal,
                    selected && [stripStyles.tabActive, hairline.ring, cap],
                  )}
                  onAuxClick={(event) => {
                    if (event.button === 1) {
                      event.preventDefault();
                      close(tab);
                    }
                  }}
                >
                  <Tabs.Tab
                    variant="bare"
                    id={`${viewKey}-tab-${tab.id}`}
                    value={tab.id}
                    title={[
                      agentTerminal
                        ? `${terminal.title} · Agent command · read-only`
                        : (presentation.title ?? label),
                      program === undefined ? undefined : describeProgram(program),
                    ]
                      .filter((part) => part !== undefined)
                      .join("\n")}
                    aria-label={label}
                    aria-controls={`${viewKey}-panel-${tabSlot(tab)}`}
                    xstyle={styles.tab}
                    aria-keyshortcuts={MOVE_SHORTCUTS}
                    onKeyDown={(event) => {
                      if (event.key === "Delete") {
                        event.preventDefault();
                        close(tab);

                        return;
                      }

                      const step = readMoveStep(event);
                      const position = tabs.findIndex((entry) => entry.id === tab.id);
                      const neighbour = step === 0 ? undefined : tabs[position + step];

                      if (neighbour === undefined) return;
                      event.preventDefault();
                      const element = event.currentTarget;

                      workbench.dispatch(viewKey, {
                        kind: "move-slot",
                        slot: tab.id,
                        before: step < 0 ? neighbour.id : (tabs[position + 2]?.id ?? null),
                      });
                      requestAnimationFrame(() => element.focus());
                    }}
                  >
                    {tab.kind === "canvas" ? (
                      <CanvasTabContent tab={tab} />
                    ) : tab.kind === "side" ? (
                      <SideChatTabContent parent={sessionId} />
                    ) : (
                      <span
                        data-agent-terminal={agentTerminal ? "true" : undefined}
                        {...props(styles.content)}
                      >
                        <span {...props(styles.tabIcon)}>
                          <Icon name={WORKBENCH_KINDS[tab.kind].icon} size="md" />
                        </span>
                        <span {...props(styles.label)}>{label}</span>
                        {running && (
                          <span aria-label="Running" {...props(styles.running)}>
                            <Loader />
                          </span>
                        )}
                        {program !== undefined && PROGRAM_MARKS[program.state]}
                      </span>
                    )}
                  </Tabs.Tab>
                  <span {...props(styles.close)}>
                    <Button
                      size="2xs"
                      variant="plain"
                      iconOnly
                      icon="x"
                      aria-label={`Close ${label} tab`}
                      ref={selected && tab.kind === "terminal" ? terminalCloseRef : undefined}
                      tabIndex={selected ? 0 : -1}
                      onClick={(event) => {
                        if (tab.kind === "terminal") terminalCloseRef.current = event.currentTarget;

                        close(tab);
                      }}
                    />
                  </span>
                </div>
              );

              return (
                <SortableItem
                  key={tab.id}
                  id={tab.id}
                  xstyle={[styles.slot, selected && styles.kept]}
                >
                  {terminal === undefined ? (
                    trigger
                  ) : (
                    <ContextMenu>
                      <ContextMenuTrigger render={trigger} />
                      <ContextMenuContent aria-label={`${label} actions`}>
                        <ContextMenuItem icon="console" onClick={() => launch(viewKey, "terminal")}>
                          New Terminal
                        </ContextMenuItem>
                        {terminal.kind === "job" && terminal.session !== null && (
                          <ContextMenuItem
                            icon="arrow-left"
                            onClick={() => {
                              if (terminal.session !== null) {
                                windowTabs.openChat(terminal.session, "permanent");
                              }
                            }}
                          >
                            Open Chat
                          </ContextMenuItem>
                        )}
                        <ContextMenuItem
                          icon="copy"
                          onClick={() => readDeferred("workbench")?.copyTerminal(terminal.id)}
                        >
                          Copy Selection
                        </ContextMenuItem>
                        <ContextMenuItem
                          icon="paperclip"
                          onClick={() => readDeferred("workbench")?.addTerminalToChat(terminal.id)}
                        >
                          Add Selection to Chat
                        </ContextMenuItem>
                        <ContextMenuItem
                          icon="refresh"
                          onClick={() => readDeferred("workbench")?.clearTerminal(terminal.id)}
                        >
                          Clear Terminal
                        </ContextMenuItem>
                        <ContextMenuSeparator />
                        <ContextMenuItem icon="x" onClick={() => close(tab)}>
                          Close Tab
                        </ContextMenuItem>
                      </ContextMenuContent>
                    </ContextMenu>
                  )}
                </SortableItem>
              );
            })}
          </SortableList>
        </Tabs.List>
      </Tabs.Root>
      {overflow.length > 0 && (
        <span {...props(styles.control)}>
          <Menu>
            <Tooltip>
              <TooltipTrigger
                render={
                  <MenuTrigger
                    render={
                      <Button
                        iconOnly
                        icon="chevron-down"
                        aria-label="More tabs"
                        title={undefined}
                      />
                    }
                  />
                }
              />
              <TooltipContent>More Tabs</TooltipContent>
            </Tooltip>
            <MenuContent>
              {overflow.map((id) => {
                const tab = tabs.find((entry) => entry.id === id);

                return tab === undefined ? (
                  <MenuItem key={id} icon="new-chat" onClick={() => activateTab(id)}>
                    {chatLabel}
                  </MenuItem>
                ) : (
                  <MenuItem
                    key={id}
                    icon={WORKBENCH_KINDS[tab.kind].icon}
                    onClick={() => activateTab(id)}
                  >
                    {
                      tabPresentation(
                        tab,
                        undefined,
                        tab.kind === "terminal" ? terminals.get(tab.id) : undefined,
                      ).label
                    }
                  </MenuItem>
                );
              })}
            </MenuContent>
          </Menu>
        </span>
      )}
      {(chatTab || tabs.length > 0 || chatPanel) && (
        <span data-strip-plus="" {...props(styles.control)}>
          <Menu>
            <Tooltip>
              <TooltipTrigger
                render={
                  <MenuTrigger
                    render={
                      <Button
                        iconOnly
                        icon="plus"
                        aria-label="New workbench tab"
                        title={undefined}
                      />
                    }
                  />
                }
              />
              <TooltipContent>New Workbench Tab</TooltipContent>
            </Tooltip>
            <MenuContent>
              {workbenchLaunchers(scope, capabilities).map((kind) => (
                <MenuItem
                  key={kind}
                  icon={WORKBENCH_KINDS[kind].icon}
                  onClick={() => launch(viewKey, kind)}
                >
                  {WORKBENCH_KINDS[kind].label}
                </MenuItem>
              ))}
            </MenuContent>
          </Menu>
        </span>
      )}
      <ConfirmDialog
        open={terminalClose !== undefined}
        pending={terminalClose?.kind === "closing"}
        error={terminalClose?.kind === "confirming" ? terminalClose.error : undefined}
        finalFocus={terminalCloseRef}
        title="Close Terminal"
        description="This ends this shell session and any processes running in it."
        confirmLabel="Close Terminal"
        pendingLabel="Closing…"
        onOpenChange={dismissTerminalClose}
        onConfirm={() => {
          void confirmTerminalClose().then((closed) => {
            if (closed) focusSelectedTab();
          });
        }}
      />
    </div>
  );
}

function measureStrip(strip: HTMLElement): TabRoom | undefined {
  const plus = strip.querySelector<HTMLElement>("[data-strip-plus]");
  const active = strip.querySelector<HTMLElement>("[data-strip-active]");
  const list = strip.querySelector<HTMLElement>('[role="tablist"]');

  if (plus === null || active === null || list === null) return undefined;
  const gap = pixels(getComputedStyle(strip).columnGap);

  return {
    width: Math.floor(strip.clientWidth - plus.offsetWidth - gap),
    active: active.offsetWidth,
    tab: pixels(getComputedStyle(active).minWidth) + pixels(getComputedStyle(list).columnGap),
    more: plus.offsetWidth + gap,
  };
}
