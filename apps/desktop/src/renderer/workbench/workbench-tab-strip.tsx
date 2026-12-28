import { create, props } from "@stylexjs/stylex";
import { Tabs } from "@nyte-ai/ui/tabs";
import { useMountEffect } from "@nyte-ai/ui/use-mount-effect";
import { useEffectEvent, useRef, useState } from "react";
import type { PointerEvent, ReactElement } from "react";
import { Icon } from "@nyte-ai/ui/icon";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "@nyte-ai/ui/context-menu";
import { Menu, MenuContent, MenuItem, MenuTrigger } from "@nyte-ai/ui/menu";
import { Button } from "@nyte-ai/ui/button";
import { Input } from "@nyte-ai/ui/input";
import { Tooltip, TooltipContent, TooltipTrigger } from "@nyte-ai/ui/tooltip";
import { focus } from "@nyte-ai/ui/styles/a11y.stylex";
import { hairline } from "@nyte-ai/ui/styles/hairline.stylex";
import { control, media, radius, space, target } from "@nyte-ai/ui/styles/schema.stylex";
import { surfaceTheme } from "@nyte-ai/ui/surface-theme";
import { appearance, motion, role, type } from "@nyte-ai/ui/styles/vars.stylex";
import type { IdChat } from "@nyte-ai/sdk/server";
import { composes } from "../lib/composing.ts";
import { dropAt } from "../layout/drop.ts";
import { shownPane } from "../layout/tree.ts";
import type { Place } from "../layout/tree.ts";
import type { DropPreview } from "../layout/pane-layout.tsx";
import { keepShown, ScrollStrip } from "../shared/scroll-strip.tsx";
import { tabStripStyles as stripStyles } from "../chrome/tab-strip.stylex.ts";
import { workbench as workbenchSize } from "./tokens.stylex.ts";
import { describeKind } from "./kinds.ts";
import { activeEditorFile, EDITOR_SLOT, tabSlot } from "./model.ts";
import type { WorkbenchStripTab, WorkbenchViewKey, WorkbenchViewState } from "./model.ts";
import { useWorkbenchViewState, workbench } from "./store.ts";
import { closeSlot, slotFits, slotLabel } from "./slot-actions.ts";
import { SlotMenuItems } from "./slot-menu.tsx";
import {
  closeTab,
  launch,
  launchKinds,
  pressTab,
  repeats,
  tabDialogs,
  tabFacts,
  TabMark,
  useTabNames,
} from "./tab-views.ts";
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
    gap: space.s1,
    flex: 1,
    minWidth: 0,
    WebkitAppRegion: "drag",
  },
  list: {
    display: "flex",
    alignItems: "center",
    gap: space.s0_5,
  },
  slot: { display: "flex" },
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
    maxWidth: workbenchSize.tabWidthMax,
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
    minWidth: 0,
    height: "100%",
    paddingBlock: space.s0_5,
    paddingInline: space.s1_5,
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
    maskImage: "var(--_tab-content-mask)",
  },
  agent: {
    color: {
      default: role.contentSecondary,
      ":hover": { [media.hover]: role.contentPrimary },
      ":focus-within": role.contentPrimary,
    },
  },
  label: { minWidth: 0, overflow: "hidden", textOverflow: "ellipsis" },
  rename: { width: workbenchSize.tabWidthMax },
  tabIcon: { display: "inline-flex" },
  actions: {
    display: "flex",
    alignItems: "center",
    gap: space.s0_5,
    flexShrink: 0,
  },
  leading: {
    "--_tab-content-mask": "none",
    flexShrink: 0,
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
    "--_ghost-layer": "none",
    position: "absolute",
    insetBlock: 0,
    insetInlineEnd: 0,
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

export function workbenchStripTabs(view: WorkbenchViewState): readonly WorkbenchStripTab[] {
  const editor = view.tabs.find((tab) => tabSlot(tab) === EDITOR_SLOT);
  const target = activeEditorFile(view) ?? editor;

  return view.tabs.flatMap((tab): WorkbenchStripTab[] => {
    if (tab.kind !== "file" && tab.kind !== "editor") return [tab];

    if (tab !== editor || target === undefined) return [];

    return [{ kind: "editor", id: EDITOR_SLOT, target: target.id }];
  });
}

interface Press {
  readonly pointerId: number;
  readonly x: number;
  readonly y: number;
  readonly slot: string;
  readonly element: HTMLElement;
}

function DragEscape({ onEscape }: { readonly onEscape: () => void }): null {
  const escape = useEffectEvent((event: KeyboardEvent): void => {
    if (event.key !== "Escape") return;
    event.preventDefault();
    event.stopPropagation();
    onEscape();
  });

  useMountEffect(() => {
    const listener = (event: KeyboardEvent): void => escape(event);

    window.addEventListener("keydown", listener, true);

    return () => window.removeEventListener("keydown", listener, true);
  });

  return null;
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

export function WorkbenchTabStrip({
  viewKey,
  chat,
}: {
  readonly viewKey: WorkbenchViewKey;
  readonly chat?: IdChat;
}): ReactElement {
  const view = useWorkbenchViewState(viewKey);
  const frame = useWorkbenchFrame(viewKey);
  const name = useTabNames();
  const stripRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const press = useRef<Press | undefined>(undefined);
  const dragRef = useRef<StripDrag | undefined>(undefined);
  const [drag, setDrag] = useState<StripDrag>();
  const primary = view.layout === null ? undefined : primaryGroup(view.layout);
  const everyTab = workbenchStripTabs(view);

  const tabs =
    primary === undefined
      ? everyTab
      : groupSlots(primary).flatMap((slot) => everyTab.filter((tab) => tab.id === slot));

  const shown = view.tabs.find((tab) => tab.id === view.active);

  const activeValue =
    primary === undefined ? (shown === undefined ? null : tabSlot(shown)) : shownPane(primary).id;

  const folded = view.layout === null ? [] : foldedGroups(view.layout);
  const covered = coversChat(view, frame);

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
    void (tab.kind === "editor" ? closeSlot(viewKey, EDITOR_SLOT) : closeTab(viewKey, tab.id)).then(
      (closed) => {
        if (closed) focusSelectedTab();
      },
    );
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
      element: event.currentTarget,
    };
  };

  const onPointerMove = (event: PointerEvent<HTMLDivElement>): void => {
    const pressed = press.current;
    const list = listRef.current;
    const scroller = list?.closest("[data-scroll-strip]");

    if (pressed?.pointerId !== event.pointerId || !list || !scroller) return;
    let current = dragRef.current;

    if (current === undefined) {
      if (Math.hypot(event.clientX - pressed.x, event.clientY - pressed.y) < DRAG_THRESHOLD) return;

      current = startStripDrag(list, pressed.slot, pressed.x + scroller.scrollLeft);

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

    const { left, right } = scroller.getBoundingClientRect();
    const past = Math.min(0, event.clientX - left) + Math.max(0, event.clientX - right);

    if (!out && past !== 0) scroller.scrollBy({ left: past, behavior: "instant" });
    settleDrag(moveStripDrag(current, event.clientX + scroller.scrollLeft, out));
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
    <div ref={stripRef} {...props(styles.root)}>
      {drag !== undefined && (
        <DragEscape
          onEscape={() => {
            if (press.current !== undefined) endDrag(press.current.element, false);
          }}
        />
      )}
      {covered && (
        <span {...props(styles.item, styles.leading)}>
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
      <ScrollStrip>
        <Tabs.Root value={activeValue} onValueChange={activateTab}>
          <Tabs.List ref={listRef} aria-label="Workbench tabs" xstyle={styles.list}>
            {tabs.map((tab) => {
              const selected = activeValue === tab.id;
              const shownTab = tab.kind === "editor" ? { id: tab.id, kind: tab.kind } : tab;
              const label = name(shownTab);
              const { title, agent = false, rename, refresh } = tabFacts(shownTab, label);
              const fresh = repeats(tab.kind) ? describeKind(tab.kind) : undefined;
              const shift = drag === undefined ? 0 : slideDistance(drag, tab.id);

              if (renaming?.id === tab.id && rename !== undefined) {
                const commit = (): void => {
                  if (editing.current !== tab.id) return;
                  const renamed = renaming.draft.trim();

                  endRename();
                  if (renamed !== label) rename(renamed);
                };

                return (
                  <div key={tab.id} {...props(styles.slot)}>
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
                        if (composes(event.nativeEvent)) return;
                        if (event.key === "Enter") commit();
                        if (event.key === "Escape") endRename();
                      }}
                    />
                  </div>
                );
              }

              const trigger = (
                <div
                  ref={selected ? keepShown : undefined}
                  role="presentation"
                  {...props(
                    agent && surfaceTheme.purple,
                    styles.item,
                    agent && styles.agent,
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
                    title={title}
                    aria-label={label}
                    aria-controls={`${viewKey}-panel-${tab.id}`}
                    aria-keyshortcuts={MOVE_SHORTCUTS}
                    xstyle={styles.tab}
                    onClick={() => pressTab(shownTab)}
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
                        <Icon name={describeKind(tab.kind).icon} size="md" />
                      </span>
                      <span {...props(styles.label)}>{label}</span>
                      <TabMark tab={shownTab} chat={chat} />
                    </span>
                  </Tabs.Tab>
                  <span {...props(styles.close)}>
                    <Button
                      size="2xs"
                      variant="ghost"
                      iconOnly
                      icon="x"
                      aria-label={`Close ${label} tab`}
                      ref={selected ? closeRef : undefined}
                      tabIndex={selected ? 0 : -1}
                      onClick={(event) => {
                        closeRef.current = event.currentTarget;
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
                          icon={fresh.icon}
                          onClick={() => launch(viewKey, tab.kind)}
                        >
                          {`New ${fresh.label}`}
                        </ContextMenuItem>
                      )}
                      {rename !== undefined && (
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
                      {refresh !== undefined && (
                        <ContextMenuItem icon="refresh" onClick={refresh}>
                          Refresh Screen
                        </ContextMenuItem>
                      )}
                      {(fresh !== undefined || rename !== undefined || refresh !== undefined) && (
                        <ContextMenuSeparator />
                      )}
                      <SlotMenuItems viewKey={viewKey} slot={tab.id} onClose={() => close(tab)} />
                    </ContextMenuContent>
                  </ContextMenu>
                </div>
              );
            })}
          </Tabs.List>
        </Tabs.Root>
      </ScrollStrip>
      <span {...props(styles.actions)}>
        {folded.length > 0 && (
          <span {...props(stripStyles.control)}>
            <Menu>
              <Tooltip>
                <TooltipTrigger
                  render={
                    <MenuTrigger
                      render={
                        <Button
                          size="sm"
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
                      .map((slot) => slotLabel(view.tabs, slot, name))
                      .join(", ")}`}
                  </MenuItem>
                ))}
              </MenuContent>
            </Menu>
          </span>
        )}
        <span {...props(stripStyles.control)}>
          <Menu>
            <Tooltip>
              <TooltipTrigger
                render={
                  <MenuTrigger
                    render={
                      <Button
                        size="sm"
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
              {launchKinds().map((kind) => (
                <MenuItem
                  key={kind}
                  icon={describeKind(kind).icon}
                  onClick={() => launch(viewKey, kind)}
                >
                  {describeKind(kind).label}
                </MenuItem>
              ))}
            </MenuContent>
          </Menu>
        </span>
      </span>
      {tabDialogs().map(([kind, Dialog]) => (
        <Dialog key={kind} viewKey={viewKey} finalFocus={closeRef} onClosed={focusSelectedTab} />
      ))}
    </div>
  );
}
