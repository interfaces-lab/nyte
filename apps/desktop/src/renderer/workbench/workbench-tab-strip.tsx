import { create, props } from "@stylexjs/stylex";
import { Tabs } from "@nyte-ai/ui/tabs";
import { useRef, useState } from "react";
import type { PointerEvent, ReactElement } from "react";
import { Icon } from "@nyte-ai/ui/icon";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "@nyte-ai/ui/context-menu";
import { Loader } from "@nyte-ai/ui/loader";
import { Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from "@nyte-ai/ui/menu";
import { Button } from "@nyte-ai/ui/button";
import { Input } from "@nyte-ai/ui/input";
import { Tooltip, TooltipContent, TooltipTrigger } from "@nyte-ai/ui/tooltip";
import { focus } from "@nyte-ai/ui/styles/a11y.stylex";
import { hairline } from "@nyte-ai/ui/styles/hairline.stylex";
import { control, glyph, media, radius, space, target } from "@nyte-ai/ui/styles/schema.stylex";
import { surfaceTheme } from "@nyte-ai/ui/surface-theme";
import { appearance, motion, role, type } from "@nyte-ai/ui/styles/vars.stylex";
import type { IdChat } from "@nyte-ai/sdk/server";
import { useSideChatMark } from "../side-chat/side-chats.ts";
import { TaskMark } from "../shared/task-mark.tsx";
import { TerminalCloseDialog } from "../terminal/terminal-close-dialog.tsx";
import { terminalActions, terminalLabel, useTerminalRuntime } from "../terminal/terminal-store.ts";
import type { ProgramRecord } from "../terminal/terminal-program-status.ts";
import { dropAt } from "../layout/drop.ts";
import { shownPane } from "../layout/tree.ts";
import type { Place } from "../layout/tree.ts";
import type { DropPreview } from "../layout/pane-layout.tsx";
import { fittingTabs, pixels, useTabRoom } from "../shared/tab-fit.ts";
import type { TabRoom } from "../shared/tab-fit.ts";
import { closeTab } from "./close-tab.ts";
import { tabStripStyles as stripStyles } from "../shell/tab-strip.stylex.ts";
import { tab as tabSize } from "../theme/schema.stylex.ts";
import { launch } from "./commands.ts";
import {
  activeEditorFile,
  EDITOR_SLOT,
  LAUNCH_KINDS,
  tabSlot,
  WORKBENCH_KINDS,
  workbenchTabLabel,
} from "./model.ts";
import type { WorkbenchStripTab, WorkbenchViewKey, WorkbenchViewState } from "./model.ts";
import { useWorkbenchViewState, workbench } from "./store.ts";
import { closeSlot, slotFits, slotLabel } from "./slot-actions.ts";
import { SlotMenuItems } from "./slot-menu.tsx";
import {
  DRAG_THRESHOLD,
  LEAVE_DISTANCE,
  MOVE_SHORTCUTS,
  moveStripDrag,
  readMoveStep,
  slideDistance,
  startStripDrag,
} from "../layout/strip-drag.ts";
import type { StripDrag } from "../layout/strip-drag.ts";
import {
  coversChat,
  layoutHandle,
  narrowStage,
  readFrame,
  updateFrame,
  useWorkbenchFrame,
} from "./workbench-frame.ts";
import { foldedGroups, groupSlots, primaryGroup } from "./workbench-layout.ts";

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
  },
  slot: { display: "flex" },
  kept: { flexShrink: 0 },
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
    maxWidth: tabSize.width,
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
  rename: { width: tabSize.width, minWidth: tabSize.minWidth, flexShrink: 1 },
  tabIcon: { display: "inline-flex" },
  running: {
    display: "inline-flex",
    width: glyph.md,
    height: glyph.md,
    flexShrink: 0,
  },
  actions: {
    display: "flex",
    alignItems: "center",
    gap: space.px,
    flexShrink: 0,
  },
  leading: {
    "--_tab-content-mask": "none",
    flexShrink: 0,
    minWidth: "auto",
    WebkitAppRegion: "no-drag",
  },
  sorting: {
    transitionProperty: "transform",
    transitionDuration: {
      default: motion.durationFast,
      "@media (prefers-reduced-motion: reduce)": "0s",
    },
    transitionTimingFunction: motion.easeOut,
  },
  dragging: { position: "relative", zIndex: 1, transitionDuration: "0s" },
  shift: (x: number) => ({ transform: `translateX(${x}px)` }),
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

function SideChatMark({ parent }: { readonly parent: IdChat }): ReactElement | null {
  const mark = useSideChatMark(parent);

  if (mark.working) return <TaskMark state="working" />;

  return mark.unread ? <TaskMark state="done" unread /> : null;
}

/** The strip's tabs: Changes as it is, and every file as one Editor tab that shows the file it showed last. */
export function workbenchStripTabs(view: WorkbenchViewState): readonly WorkbenchStripTab[] {
  const editor = view.tabs.find((tab) => tabSlot(tab) === EDITOR_SLOT);
  const target = activeEditorFile(view) ?? editor;

  return view.tabs.flatMap((tab): WorkbenchStripTab[] => {
    if (tab.kind !== "file" && tab.kind !== "editor") return [tab];

    if (tab !== editor || target === undefined) return [];

    return [{ kind: "editor", id: EDITOR_SLOT, target: target.id }];
  });
}

function measureStrip(root: HTMLElement): TabRoom | undefined {
  const list = root.querySelector<HTMLElement>('[role="tablist"]');
  const active = root.querySelector<HTMLElement>("[data-strip-active]");
  const actions = root.querySelector<HTMLElement>("[data-strip-actions]");

  if (list === null || active === null || actions === null) return undefined;
  const gap = pixels(getComputedStyle(root).columnGap);
  const more = root.querySelector<HTMLElement>("[data-strip-more]");
  const fresh = root.querySelector<HTMLElement>("[data-strip-new]");
  const leading = root.querySelector<HTMLElement>("[data-strip-leading]");
  const moreWidth = more === null ? 0 : more.offsetWidth + gap;
  const leadingWidth = leading === null ? 0 : leading.offsetWidth + gap;

  return {
    width: Math.floor(root.clientWidth - (actions.offsetWidth - moreWidth) - gap - leadingWidth),
    active: active.offsetWidth,
    tab: pixels(getComputedStyle(active).minWidth) + pixels(getComputedStyle(list).columnGap),
    more: (fresh?.offsetWidth ?? 0) + gap,
  };
}

interface Press {
  readonly pointerId: number;
  readonly x: number;
  readonly y: number;
  readonly slot: string;
}

function dropPlace(
  viewKey: WorkbenchViewKey,
  slot: string,
  point: { readonly x: number; readonly y: number },
): { readonly place: Place; readonly preview: DropPreview } | undefined {
  const element = layoutHandle(viewKey)?.element();

  if (element === null || element === undefined) return undefined;
  const hit = dropAt(element, point, { center: true });

  if (hit === undefined) return undefined;

  const place: Place =
    hit.edge === "center"
      ? { kind: "into", target: hit.pane }
      : { kind: "beside", target: hit.group, edge: hit.edge };

  return slotFits(workbench.getView(viewKey), readFrame(viewKey).body, slot, place)
    ? { place, preview: { group: hit.group, edge: hit.edge } }
    : undefined;
}

/**
 * The open workbench's tabs in its panel's header: the main group's Editor, Changes and terminal
 * tabs, a More Tabs menu for the tabs that don't fit and the groups folded away, and a + menu that
 * opens new ones. While the workbench covers the chat, a Chat tab at the start brings it back. A
 * tab drags along the strip to reorder it, or onto the workbench's body to split it off. Closing
 * the Editor closes its files, and asks first about any with unsaved changes. Closing a shell that
 * is running a program asks first too.
 */
export function WorkbenchTabStrip({
  viewKey,
  chat,
}: {
  readonly viewKey: WorkbenchViewKey;
  /** The chat on screen, whose side chat the Side Chat tab marks. */
  readonly chat?: IdChat;
}): ReactElement {
  const view = useWorkbenchViewState(viewKey);
  const frame = useWorkbenchFrame(viewKey);
  const terminals = useTerminalRuntime();
  const stripRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const terminalCloseRef = useRef<HTMLButtonElement>(null);
  const press = useRef<Press | undefined>(undefined);
  const dragRef = useRef<StripDrag | undefined>(undefined);
  const [drag, setDrag] = useState<StripDrag>();
  const [room, attachStrip, watchActive] = useTabRoom(measureStrip);
  const primary = view.layout === null ? undefined : primaryGroup(view.layout);
  const everyTab = workbenchStripTabs(view);

  const tabs =
    primary === undefined
      ? everyTab
      : groupSlots(primary).flatMap((slot) => everyTab.filter((tab) => tab.id === slot));

  const shown = view.tabs.find((tab) => tab.id === view.active);

  const activeValue =
    primary === undefined ? (shown === undefined ? null : tabSlot(shown)) : shownPane(primary).id;

  const inactive = tabs.filter((tab) => tab.id !== activeValue).map((tab) => tab.id);
  const overflow = new Set(inactive.slice(fittingTabs(room, inactive.length)));
  const folded = view.layout === null ? [] : foldedGroups(view.layout);
  const covered = coversChat(view, frame);

  const terminalName = (id: string): string | undefined => {
    const terminal = terminals.get(id);

    return terminal === undefined ? undefined : terminalLabel(terminal);
  };

  const activateTab = (id: string): void => {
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
    void (
      tab.kind === "editor"
        ? closeSlot(viewKey, EDITOR_SLOT)
        : closeTab(viewKey, tab.id).then((outcome) => outcome.kind === "closed")
    ).then((closed) => {
      if (closed) focusSelectedTab();
    });
  };

  const moveBy = (slot: string, by: -1 | 1): void => {
    const order = primary === undefined ? [] : groupSlots(primary);
    const at = order.indexOf(slot);

    if (at < 0) return;
    workbench.dispatch(viewKey, { kind: "move-tab", id: slot, index: at + by });
    requestAnimationFrame(() => document.getElementById(`${viewKey}-tab-${slot}`)?.focus());
  };

  const settleDrag = (next: StripDrag | undefined): void => {
    dragRef.current = next;
    setDrag(next);
  };

  const endDrag = (element: HTMLElement, commit: boolean): void => {
    const pressed = press.current;
    const current = dragRef.current;

    press.current = undefined;
    settleDrag(undefined);
    updateFrame(viewKey, { drop: null });

    if (pressed !== undefined && element.hasPointerCapture(pressed.pointerId)) {
      element.releasePointerCapture(pressed.pointerId);
    }

    if (commit && current !== undefined) reorder(current);
  };

  const reorder = (current: StripDrag): void => {
    if (current.out || current.target === current.from) return;
    const order = primary === undefined ? [] : groupSlots(primary);
    const landing = current.order[current.target];
    const index = landing === undefined ? -1 : order.indexOf(landing);

    if (index >= 0) {
      workbench.dispatch(viewKey, { kind: "move-tab", id: current.slot, index });
    }
  };

  const onPointerDown = (event: PointerEvent<HTMLDivElement>, slot: string): void => {
    if (!event.isPrimary || event.button !== 0 || event.ctrlKey) return;
    const control = event.target instanceof Element ? event.target.closest("button, input") : null;

    if (control !== null && control.getAttribute("role") !== "tab") return;
    press.current = {
      pointerId: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      slot,
    };
  };

  const onPointerMove = (event: PointerEvent<HTMLDivElement>): void => {
    const pressed = press.current;

    if (pressed === undefined || pressed.pointerId !== event.pointerId) return;
    let current = dragRef.current;

    if (current === undefined) {
      if (Math.hypot(event.clientX - pressed.x, event.clientY - pressed.y) < DRAG_THRESHOLD) return;
      const list = listRef.current;

      current = list === null ? undefined : startStripDrag(list, pressed.slot, pressed.x);

      if (current === undefined) {
        press.current = undefined;

        return;
      }

      event.currentTarget.setPointerCapture(event.pointerId);
      activateTab(pressed.slot);
    }

    const strip = stripRef.current?.getBoundingClientRect();

    const out =
      strip !== undefined &&
      (event.clientY > strip.bottom + LEAVE_DISTANCE || event.clientY < strip.top - LEAVE_DISTANCE);

    const target = out
      ? dropPlace(viewKey, pressed.slot, { x: event.clientX, y: event.clientY })
      : undefined;

    updateFrame(viewKey, {
      drop: target === undefined ? null : target.preview,
    });
    settleDrag(moveStripDrag(current, event.clientX, out));
  };

  const onPointerUp = (event: PointerEvent<HTMLDivElement>): void => {
    const current = dragRef.current;
    const pressed = press.current;

    if (current?.out === true && pressed !== undefined) {
      const target = dropPlace(viewKey, pressed.slot, {
        x: event.clientX,
        y: event.clientY,
      });

      if (target !== undefined) {
        workbench.dispatch(viewKey, {
          kind: "layout",
          action: { kind: "move", pane: pressed.slot, place: target.place },
        });
      }
    }

    endDrag(event.currentTarget, true);
  };

  const [renaming, setRenaming] = useState<{
    readonly id: string;
    readonly draft: string;
  }>();
  const editing = useRef<string>(undefined);

  const endRename = (): void => {
    editing.current = undefined;
    setRenaming(undefined);
  };

  return (
    <div
      ref={(element) => {
        stripRef.current = element;
        const stop = attachStrip(element);

        return () => {
          stop?.();
          stripRef.current = null;
        };
      }}
      {...props(styles.root)}
    >
      {covered && (
        <span data-strip-leading="" {...props(styles.item, styles.leading)}>
          <Tooltip>
            <TooltipTrigger
              {...props(focus.ring, styles.tab)}
              onClick={() =>
                workbench.dispatch(viewKey, {
                  kind: narrowStage(frame) ? "toggle" : "toggle-maximized",
                })
              }
            >
              <span {...props(styles.content)}>
                <span {...props(styles.tabIcon)}>
                  <Icon name="bubble" size="md" />
                </span>
                Chat
              </span>
            </TooltipTrigger>
            <TooltipContent>Show Chat</TooltipContent>
          </Tooltip>
        </span>
      )}
      <Tabs.Root value={activeValue} xstyle={styles.tabs} onValueChange={activateTab}>
        <Tabs.List ref={listRef} aria-label="Workbench tabs" xstyle={styles.list}>
          {tabs.map((tab) => {
            if (overflow.has(tab.id)) return null;
            const selected = activeValue === tab.id;
            const terminal = tab.kind === "terminal" ? terminals.get(tab.id) : undefined;
            const label = terminal === undefined ? workbenchTabLabel(tab) : terminalLabel(terminal);
            const fresh = tab.kind === "terminal" || tab.kind === "browser" ? tab.kind : undefined;
            const shift = drag === undefined ? 0 : slideDistance(drag, tab.id);

            if (renaming?.id === tab.id && terminal !== undefined) {
              const commit = (): void => {
                if (editing.current !== tab.id) return;
                const title = renaming.draft.trim();

                endRename();
                if (title === label) return;
                void terminalActions.rename(tab.id, title);
              };

              return (
                <div key={tab.id} {...props(styles.slot, selected && styles.kept)}>
                  <Input
                    aria-label={`Rename ${label}`}
                    autoFocus
                    focusRing={false}
                    size="sm"
                    xstyle={styles.rename}
                    value={renaming.draft}
                    onFocus={(event) => event.currentTarget.select()}
                    onValueChange={(draft) => setRenaming({ id: tab.id, draft })}
                    onBlur={commit}
                    onKeyDown={(event) => {
                      if (event.key === "Enter") commit();
                      if (event.key === "Escape") endRename();
                    }}
                  />
                </div>
              );
            }

            const program = PROGRAM_URGENCY.map((state) =>
              terminal?.program.findLast((record) => record.state === state),
            ).find((record) => record !== undefined);

            const agentTerminal = tab.kind === "terminal" && tab.owner === "job";

            const running =
              program === undefined &&
              terminal?.kind === "job" &&
              terminal.state.kind === "running";

            const trigger = (
              <div
                ref={selected ? watchActive : undefined}
                role="presentation"
                data-strip-active={selected ? "" : undefined}
                {...props(
                  agentTerminal && surfaceTheme.purple,
                  styles.item,
                  agentTerminal && styles.agentTerminal,
                  selected && [stripStyles.tabActive, hairline.ring],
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
                  title={
                    terminal === undefined
                      ? undefined
                      : [
                          agentTerminal ? `${label} · Agent command · read-only` : terminal.cwd,
                          program === undefined ? undefined : describeProgram(program),
                        ]
                          .filter((part) => part !== undefined && part !== "")
                          .join("\n")
                  }
                  aria-label={label}
                  aria-controls={`${viewKey}-panel-${tab.id}`}
                  aria-keyshortcuts={MOVE_SHORTCUTS}
                  xstyle={styles.tab}
                  onKeyDown={(event) => {
                    const by = readMoveStep(event);

                    if (by !== 0) {
                      event.preventDefault();
                      event.stopPropagation();
                      moveBy(tab.id, by);

                      return;
                    }

                    if (event.key !== "Delete") return;
                    event.preventDefault();
                    close(tab);
                  }}
                >
                  <span {...props(styles.content)}>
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
                    {tab.kind === "side" && chat !== undefined && (
                      <SideChatMark key={chat} parent={chat} />
                    )}
                  </span>
                </Tabs.Tab>
                <span {...props(styles.close)}>
                  <Button
                    size="2xs"
                    variant="ghost"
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
              <div
                key={tab.id}
                data-strip-slot={tab.id}
                {...props(
                  styles.slot,
                  selected && styles.kept,
                  drag !== undefined && styles.sorting,
                  drag?.slot === tab.id && styles.dragging,
                  shift !== 0 && styles.shift(shift),
                )}
                onPointerDown={(event) => onPointerDown(event, tab.id)}
                onPointerMove={onPointerMove}
                onPointerUp={onPointerUp}
                onPointerCancel={(event) => endDrag(event.currentTarget, false)}
              >
                <ContextMenu>
                  <ContextMenuTrigger render={trigger} />
                  <ContextMenuContent aria-label={`${label} actions`}>
                    {fresh !== undefined && (
                      <ContextMenuItem
                        icon={WORKBENCH_KINDS[fresh].icon}
                        onClick={() => launch(viewKey, fresh)}
                      >
                        {`New ${WORKBENCH_KINDS[fresh].label}`}
                      </ContextMenuItem>
                    )}
                    {terminal !== undefined && (
                      <ContextMenuItem
                        icon="pencil"
                        onClick={() => {
                          editing.current = tab.id;
                          setRenaming({ id: tab.id, draft: label });
                        }}
                      >
                        Rename Tab…
                      </ContextMenuItem>
                    )}
                    {(fresh !== undefined || terminal !== undefined) && <ContextMenuSeparator />}
                    <SlotMenuItems viewKey={viewKey} slot={tab.id} onClose={() => close(tab)} />
                  </ContextMenuContent>
                </ContextMenu>
              </div>
            );
          })}
        </Tabs.List>
      </Tabs.Root>
      <span data-strip-actions="" {...props(styles.actions)}>
        {(overflow.size > 0 || folded.length > 0) && (
          <span data-strip-more="" {...props(stripStyles.control)}>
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
              <MenuContent align="end">
                {tabs
                  .filter((tab) => overflow.has(tab.id))
                  .map((tab) => (
                    <MenuItem
                      key={tab.id}
                      icon={WORKBENCH_KINDS[tab.kind].icon}
                      onClick={() => activateTab(tab.id)}
                    >
                      {slotLabel(view.tabs, tab.id, terminalName)}
                    </MenuItem>
                  ))}
                {overflow.size > 0 && folded.length > 0 && <MenuSeparator />}
                {folded.map((group) => (
                  <MenuItem
                    key={group.id}
                    icon="expand"
                    onClick={() =>
                      workbench.dispatch(viewKey, {
                        kind: "layout",
                        action: { kind: "focus", pane: shownPane(group).id },
                      })
                    }
                  >
                    {`Show ${groupSlots(group)
                      .map((slot) => slotLabel(view.tabs, slot, terminalName))
                      .join(", ")}`}
                  </MenuItem>
                ))}
              </MenuContent>
            </Menu>
          </span>
        )}
        <span data-strip-new="" {...props(stripStyles.control)}>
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
              {LAUNCH_KINDS.map((kind) => (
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
      </span>
      <TerminalCloseDialog
        viewKey={viewKey}
        finalFocus={terminalCloseRef}
        onClosed={focusSelectedTab}
      />
    </div>
  );
}
