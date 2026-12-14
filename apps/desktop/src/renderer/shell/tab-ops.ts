import type { IdChat } from "@nyte-ai/sdk/server";
import { applyDeskOps, nodeIds, usedIds } from "../layout/desk.ts";
import type { Desk, DeskOp, DeskTab } from "../layout/desk.ts";
import { focusedPane, listPanes, reduceLayout } from "../layout/tree.ts";
import type { Edge, LayoutAction, Place } from "../layout/tree.ts";
import {
  activeWindowTab,
  chatRules,
  CUSTOMIZE_TAB_ID,
  deskLayout,
  findChatPane,
  openDeskChats,
  renumberLayout,
  tabPanes,
  tabPlace,
  untouchedPanes,
  windowTabs,
  withoutChats,
} from "./tab-state.ts";
import type {
  ChatDrop,
  ChatLayout,
  ChatPane,
  CustomizePlace,
  DraftedTab,
  OpenTabIntent,
  TabAction,
  TabPlace,
  TabsChange,
  TabsPresentation,
  TabsSource,
  WindowTab,
} from "./tab-state.ts";

const NONE_DRAFTED: DraftedTab = () => false;

const CLOSED_LIMIT = 25;

const RECENT_LIMIT = 50;

const LOCAL_RULES = chatRules(() => "pending");

interface Plan {
  readonly desk: Desk;
  readonly local: TabsPresentation;
  readonly ops: readonly DeskOp[];
}

interface Context {
  readonly createId: () => string;
  readonly drafted: DraftedTab;
}

function send(plan: Plan, ...ops: DeskOp[]): Plan | undefined {
  const result = applyDeskOps(plan.desk, ops);

  return result.kind === "ok"
    ? { desk: result.desk, local: plan.local, ops: [...plan.ops, ...ops] }
    : undefined;
}

function present(plan: Plan, change: Partial<TabsPresentation>): Plan {
  return { ...plan, local: { ...plan.local, ...change } };
}

function setFocus(plan: Plan, tabId: string, focus: readonly string[]): Plan {
  return present(plan, { focus: new Map(plan.local.focus).set(tabId, focus) });
}

function newDraft(ctx: Context, startedAt = Date.now()): ChatPane {
  return { kind: "draft", draft: ctx.createId(), started_at: startedAt };
}

function newTab(ctx: Context, content: ChatPane, preview: boolean): DeskTab {
  return {
    id: ctx.createId(),
    preview,
    layout: { root: { kind: "pane", id: ctx.createId(), content } },
  };
}

function openTab(plan: Plan, tab: DeskTab, index?: number): Plan | undefined {
  return send(plan, {
    kind: "tab.open",
    new_tab: tab,
    ...(index === undefined ? {} : { index }),
  });
}

function setPreview(plan: Plan | undefined, tab: WindowTab, preview: boolean): Plan | undefined {
  if (plan === undefined || tab.preview === preview) return plan;

  return send(plan, { kind: "tab.set", tab: tab.id, preview });
}

function activate(plan: Plan | undefined, tabId: string): Plan | undefined {
  if (plan === undefined) return undefined;
  const current = windowTabs(plan).activeTabId;

  if (current === tabId) return present(plan, { activeTabId: tabId });

  return present(plan, {
    activeTabId: tabId,
    recent: [
      ...(current === "" ? [] : [current]),
      ...plan.local.recent.filter((id) => id !== tabId && id !== current),
    ].slice(0, RECENT_LIMIT),
  });
}

function focusPane(plan: Plan, tabId: string, paneId: string): Plan | undefined {
  const tab = windowTabs(plan).tabs.find((candidate) => candidate.id === tabId);

  if (tab?.view.kind !== "chats") return undefined;
  const layout = tab.view.layout;
  const next = reduceLayout(layout, { kind: "focus", pane: paneId }, LOCAL_RULES);

  if (next === layout) return plan;
  const arranged =
    next.root === layout.root && next.zoom === layout.zoom
      ? plan
      : send(plan, { kind: "pane.activate", layout: { tab: tabId }, pane: paneId });

  return arranged && setFocus(arranged, tabId, next.focus);
}

function removeTabs(
  plan: Plan,
  tabIds: ReadonlySet<string>,
  closed: TabsPresentation["closed"],
  ctx: Context,
): Plan | undefined {
  const before = windowTabs(plan);

  if (!before.tabs.some((tab) => tabIds.has(tab.id))) return undefined;
  const focus = new Map(plan.local.focus);

  for (const id of tabIds) focus.delete(id);
  let next: Plan | undefined = present(plan, {
    closed,
    focus,
    recent: plan.local.recent.filter((id) => !tabIds.has(id)),
    customize: tabIds.has(CUSTOMIZE_TAB_ID) ? undefined : plan.local.customize,
  });

  for (const tab of plan.desk.tabs) {
    if (tabIds.has(tab.id)) next = next && send(next, { kind: "tab.close", tab: tab.id });
  }

  if (next === undefined) return undefined;
  let fresh: string | undefined;

  if (next.desk.tabs.length === 0) {
    const tab = newTab(ctx, newDraft(ctx), false);

    fresh = tab.id;
    next = openTab(next, tab);
  }

  if (next === undefined || !tabIds.has(before.activeTabId)) return next;
  const left = new Set(windowTabs(next).tabs.map((tab) => tab.id));

  return { ...next, local: showNext(next.local, before.tabs, left, fresh) };
}

/**
 * Shows another tab once the shown one is gone: the last visited that's still open, else the next
 * one after it, else the one before, else `fallback`.
 */
export function showNext(
  local: TabsPresentation,
  tabs: readonly WindowTab[],
  open: ReadonlySet<string>,
  fallback?: string,
): TabsPresentation {
  const index = tabs.findIndex((tab) => tab.id === local.activeTabId);
  const next =
    local.recent.find((id) => open.has(id)) ??
    tabs.slice(index + 1).find((tab) => open.has(tab.id))?.id ??
    tabs.slice(0, Math.max(0, index)).findLast((tab) => open.has(tab.id))?.id ??
    fallback;

  return next === undefined
    ? local
    : { ...local, activeTabId: next, recent: local.recent.filter((id) => id !== next) };
}

function closeTabs(plan: Plan, tabIds: ReadonlySet<string>, ctx: Context): Plan | undefined {
  const leaving = windowTabs(plan).tabs.flatMap((tab, index) =>
    tabIds.has(tab.id) && !untouchedPanes(tabPanes(tab), ctx.drafted)
      ? [{ tab: { ...tab, preview: false }, index }]
      : [],
  );

  return removeTabs(
    plan,
    tabIds,
    [...leaving.toReversed(), ...plan.local.closed].slice(0, CLOSED_LIMIT),
    ctx,
  );
}

function openCustomize(plan: Plan, place: CustomizePlace, intent: OpenTabIntent): Plan | undefined {
  const current = plan.local.customize;

  if (current !== undefined && intent === "background") return undefined;
  const customize: CustomizePlace =
    current === undefined
      ? place
      : {
          kind: "customize",
          section: place.section ?? current.section,
          folder: place.folder ?? current.folder,
        };
  const next = present(plan, { customize });

  return intent === "background" ? next : activate(next, CUSTOMIZE_TAB_ID);
}

function refill(plan: Plan, tab: WindowTab, content: ChatPane, preview: boolean): Plan | undefined {
  const [pane] = tabPanes(tab);

  if (pane === undefined) return undefined;
  const replaced = send(plan, {
    kind: "pane.replace",
    layout: { tab: tab.id },
    pane: pane.id,
    content,
  });

  return activate(setPreview(replaced, tab, preview), tab.id);
}

function openPlace(
  plan: Plan,
  place: TabPlace,
  intent: OpenTabIntent,
  ctx: Context,
): Plan | undefined {
  if (place.kind === "customize") return openCustomize(plan, place, intent);
  const view = windowTabs(plan);
  const active = activeWindowTab(view);

  if (place.kind === "chat") {
    const found = findChatPane(view, place.chatId);

    if (found !== undefined) {
      if (intent === "background") return undefined;
      const focused = focusPane(plan, found.tab.id, found.pane);

      return activate(
        setPreview(focused, found.tab, intent === "permanent" ? false : found.tab.preview),
        found.tab.id,
      );
    }
  }

  if (intent === "next-to-parent") {
    const kept = active && setPreview(plan, active, false);
    const stale = view.tabs.find((tab) => tab.preview && tab !== active);
    const cleared =
      kept === undefined || stale === undefined
        ? kept
        : removeTabs(kept, new Set([stale.id]), kept.local.closed, ctx);

    return cleared && openPlace(cleared, place, "preview", ctx);
  }

  const content: ChatPane =
    place.kind === "chat" ? { kind: "chat", chat: place.chatId } : newDraft(ctx, place.startedAt);
  const reusable = (tab: WindowTab): boolean => untouchedPanes(tabPanes(tab), ctx.drafted);
  const activeIndex = plan.desk.tabs.findIndex((tab) => tab.id === view.activeTabId);
  const afterActive = activeIndex < 0 ? plan.desk.tabs.length : activeIndex + 1;

  if (intent === "here") {
    if (active?.view.kind === "chats") {
      const replaced = send(plan, {
        kind: "pane.replace",
        layout: { tab: active.id },
        pane: focusedPane(active.view.layout).id,
        content,
      });

      return setPreview(replaced, active, false);
    }

    const tab = newTab(ctx, content, false);

    return activate(openTab(present(plan, { customize: undefined }), tab), tab.id);
  }

  if (place.kind === "blank" && intent !== "background") {
    const blank =
      (active !== undefined && reusable(active) ? active : undefined) ?? view.tabs.find(reusable);

    if (blank !== undefined) return activate(plan, blank.id);
    const tab = newTab(ctx, content, false);
    const base = active?.view.kind === "customize" ? present(plan, { customize: undefined }) : plan;

    return activate(openTab(base, tab), tab.id);
  }

  if (intent === "background") return openTab(plan, newTab(ctx, content, false), afterActive);

  if (intent === "permanent") {
    if (active !== undefined && reusable(active)) return refill(plan, active, content, false);
    const tab = newTab(ctx, content, false);

    return activate(openTab(plan, tab, afterActive), tab.id);
  }

  const replaced = view.tabs.find((tab) => tab.preview);
  const slot =
    active !== undefined && reusable(active)
      ? active
      : replaced !== undefined && tabPanes(replaced).length === 1
        ? replaced
        : undefined;
  const created = slot === undefined ? newTab(ctx, content, true) : undefined;
  const placed =
    created === undefined
      ? slot && refill(plan, slot, content, true)
      : openTab(plan, created, afterActive);
  const cleaned =
    placed === undefined || replaced === undefined || replaced === slot
      ? placed
      : removeTabs(placed, new Set([replaced.id]), placed.local.closed, ctx);

  return activate(cleaned, created?.id ?? slot?.id ?? "");
}

function reopen(plan: Plan, ctx: Context): Plan | undefined {
  const [last, ...rest] = plan.local.closed;

  if (last === undefined) return undefined;
  const base = present(plan, { closed: rest });
  const { view } = last.tab;

  if (view.kind === "customize") return openCustomize(base, view, "permanent");
  const kept = withoutChats(view.layout, openDeskChats(base.desk));

  if (kept === undefined) return openPlace(base, tabPlace(last.tab), "permanent", ctx);
  const used = usedIds(base.desk);
  const taken = used.has(last.tab.id) || nodeIds(kept.root).some((id) => used.has(id));
  const layout = taken ? renumberLayout(kept, ctx.createId) : kept;
  const id = taken ? ctx.createId() : last.tab.id;
  const opened = openTab(
    base,
    { id, preview: false, layout: deskLayout(layout) },
    Math.min(last.index, base.desk.tabs.length),
  );

  return activate(opened && setFocus(opened, id, layout.focus), id);
}

function closePane(
  plan: Plan,
  tab: WindowTab,
  pane: string,
  ctx: Context,
  reopen: boolean,
): Plan | undefined {
  if (tabPanes(tab).length > 1) {
    return send(plan, { kind: "pane.close", layout: { tab: tab.id }, pane });
  }

  const ids = new Set([tab.id]);

  return reopen ? closeTabs(plan, ids, ctx) : removeTabs(plan, ids, plan.local.closed, ctx);
}

function openPane(
  plan: Plan | undefined,
  tab: WindowTab,
  layout: ChatLayout,
  content: ChatPane,
  place: Place,
  ctx: Context,
): Plan | undefined {
  const id = ctx.createId();
  const opened = setPreview(
    plan &&
      send(plan, { kind: "pane.open", layout: { tab: tab.id }, new_pane: { id, content }, place }),
    tab,
    false,
  );

  return opened && setFocus(opened, tab.id, [id, ...layout.focus]);
}

function dropChat(plan: Plan, drop: ChatDrop, ctx: Context): Plan | undefined {
  const view = windowTabs(plan);
  const tab = activeWindowTab(view);

  if (tab?.view.kind !== "chats") return undefined;
  const layout = tab.view.layout;
  const target = { tab: tab.id };
  const panes = listPanes(layout.root);
  const chat: ChatPane = { kind: "chat", chat: drop.chatId };
  const own = panes.find(
    (pane) => pane.content.kind === "chat" && pane.content.chat === drop.chatId,
  );
  const elsewhere = own === undefined ? findChatPane(view, drop.chatId) : undefined;

  if (drop.edge === "center") {
    const hit = panes.find((pane) => pane.id === drop.pane);

    if (own?.id === drop.pane || hit === undefined) return undefined;
    const left =
      elsewhere === undefined ? plan : closePane(plan, elsewhere.tab, elsewhere.pane, ctx, false);
    const swap: DeskOp[] =
      own === undefined
        ? []
        : [
            ...(hit.content.kind === "chat"
              ? [
                  {
                    kind: "pane.replace" as const,
                    layout: target,
                    pane: hit.id,
                    content: newDraft(ctx),
                  },
                ]
              : []),
            { kind: "pane.replace", layout: target, pane: own.id, content: hit.content },
          ];
    const replaced =
      left &&
      send(left, ...swap, { kind: "pane.replace", layout: target, pane: hit.id, content: chat });

    return replaced && setFocus(replaced, tab.id, [hit.id, ...layout.focus]);
  }

  const place = { kind: "beside" as const, target: drop.pane, edge: drop.edge };

  if (own !== undefined) {
    const next = reduceLayout(layout, { kind: "move", pane: own.id, place }, LOCAL_RULES);

    if (next === layout) return undefined;
    const moved = send(plan, { kind: "pane.move", layout: target, pane: own.id, place });

    return moved && setFocus(moved, tab.id, next.focus);
  }

  const left =
    elsewhere === undefined ? plan : closePane(plan, elsewhere.tab, elsewhere.pane, ctx, false);

  return openPane(left, tab, layout, chat, place, ctx);
}

function changePanes(
  plan: Plan,
  tabId: string,
  action: LayoutAction<ChatPane>,
  ctx: Context,
): Plan | undefined {
  const view = windowTabs(plan);
  const tab = view.tabs.find((candidate) => candidate.id === tabId);

  if (tab?.view.kind !== "chats") return undefined;
  const layout = tab.view.layout;
  const target = { tab: tabId };

  const arrange = (op: DeskOp): Plan | undefined => {
    const next = reduceLayout(layout, action, LOCAL_RULES);

    if (next === layout) return undefined;
    const sent = send(plan, op);

    return sent && setFocus(sent, tabId, next.focus);
  };

  switch (action.kind) {
    case "focus":
      return focusPane(plan, tabId, action.pane);
    case "replace": {
      const { content } = action;
      const found = content.kind === "chat" ? findChatPane(view, content.chat) : undefined;

      if (found !== undefined) {
        return activate(focusPane(plan, found.tab.id, found.pane), found.tab.id);
      }

      return send(plan, { kind: "pane.replace", layout: target, pane: action.pane, content });
    }

    case "open":
      return undefined;
    case "close":
      return closePane(plan, tab, action.pane, ctx, true);
    case "move":
      return arrange({ kind: "pane.move", layout: target, pane: action.pane, place: action.place });
    case "reorder":
      return arrange({
        kind: "pane.reorder",
        layout: target,
        pane: action.pane,
        index: action.index,
      });
    case "resize":
      return arrange({
        kind: "pane.resize",
        layout: target,
        split: action.split,
        sizes: action.sizes,
      });
    case "zoom":
      return arrange(
        action.pane === null
          ? { kind: "pane.zoom", layout: target }
          : { kind: "pane.zoom", layout: target, pane: action.pane },
      );
    case "collapse":
      return arrange({
        kind: "pane.collapse",
        layout: target,
        node: action.node,
        collapsed: action.collapsed,
      });
    default: {
      const _exhaustive: never = action;

      return _exhaustive;
    }
  }
}

function split(plan: Plan, edge: Edge, pane: string | undefined, ctx: Context): Plan | undefined {
  const tab = activeWindowTab(windowTabs(plan));

  if (tab?.view.kind !== "chats") return undefined;
  const { layout } = tab.view;
  const target = pane ?? focusedPane(layout).id;

  if (!listPanes(layout.root).some((candidate) => candidate.id === target)) return undefined;
  const place: Place = { kind: "beside", target, edge };

  return openPane(plan, tab, layout, newDraft(ctx), place, ctx);
}

function detachPane(plan: Plan, tabId: string, paneId: string, ctx: Context): Plan | undefined {
  const tab = windowTabs(plan).tabs.find((candidate) => candidate.id === tabId);
  const pane = tab === undefined ? undefined : tabPanes(tab).find((one) => one.id === paneId);

  if (tab === undefined || pane === undefined) return undefined;

  if (pane.content.kind === "draft" && ctx.drafted(pane.content.draft)) return undefined;

  return closePane(plan, tab, paneId, ctx, false);
}

function forgetChats(plan: Plan, chats: ReadonlySet<IdChat>): Plan | undefined {
  let changed = false;
  const closed = plan.local.closed.flatMap((entry) => {
    const { view } = entry.tab;

    if (view.kind === "customize") return [entry];
    const layout = withoutChats(view.layout, chats);

    if (layout === view.layout) return [entry];
    changed = true;

    return layout === undefined
      ? []
      : [{ ...entry, tab: { ...entry.tab, view: { kind: "chats" as const, layout } } }];
  });

  return changed ? present(plan, { closed }) : undefined;
}

function planTabs(plan: Plan, action: TabAction, ctx: Context): Plan | undefined {
  switch (action.kind) {
    case "open":
      return openPlace(plan, action.place, action.intent, ctx);
    case "new-tab":
      return openPlace(plan, { kind: "blank", startedAt: Date.now() }, "permanent", ctx);
    case "keep-tab": {
      const tab = plan.desk.tabs.find((candidate) => candidate.id === action.tabId);

      return tab?.preview === true
        ? send(plan, { kind: "tab.set", tab: tab.id, preview: false })
        : undefined;
    }

    case "close-tab":
      return closeTabs(plan, new Set([action.tabId]), ctx);
    case "close-others": {
      const ids = windowTabs(plan).tabs.flatMap((tab) => (tab.id === action.tabId ? [] : [tab.id]));
      const kept = activate(plan, action.tabId);

      return kept && closeTabs(kept, new Set(ids), ctx);
    }

    case "close-right": {
      const { tabs, activeTabId } = windowTabs(plan);
      const index = tabs.findIndex((tab) => tab.id === action.tabId);

      if (index < 0) return undefined;
      const right = new Set(tabs.slice(index + 1).map((tab) => tab.id));
      const kept = right.has(activeTabId) ? activate(plan, action.tabId) : plan;

      return kept && closeTabs(kept, right, ctx);
    }

    case "move-tab": {
      const from = plan.desk.tabs.findIndex((tab) => tab.id === action.tabId);
      const to = Math.max(0, Math.min(plan.desk.tabs.length - 1, Math.round(action.index)));

      return from === to
        ? undefined
        : send(plan, { kind: "tab.move", tab: action.tabId, index: to });
    }

    case "reopen-tab":
      return reopen(plan, ctx);
    case "activate-tab":
      return windowTabs(plan).tabs.some((tab) => tab.id === action.tabId)
        ? activate(plan, action.tabId)
        : undefined;
    case "activate-index": {
      const target = windowTabs(plan).tabs[action.index];

      return target === undefined ? undefined : activate(plan, target.id);
    }

    case "cycle-tab": {
      const { tabs, activeTabId } = windowTabs(plan);
      const index = tabs.findIndex((tab) => tab.id === activeTabId);
      const target = tabs[(index + action.step + tabs.length) % tabs.length];

      return target === undefined ? undefined : activate(plan, target.id);
    }

    case "close-chats":
      return forgetChats(plan, action.chatIds);
    case "split":
      return split(plan, action.edge, action.pane, ctx);
    case "close-pane":
      return changePanes(plan, action.tabId, { kind: "close", pane: action.pane }, ctx);
    case "detach-pane":
      return detachPane(plan, action.tabId, action.pane, ctx);
    case "pane":
      return changePanes(plan, action.tabId, action.action, ctx);
    case "drop-chat":
      return dropChat(plan, action, ctx);
    default: {
      const _exhaustive: never = action;

      return _exhaustive;
    }
  }
}

/**
 * What an action does to a window's tabs, Rex-style: the arrangement changes through explicit desk
 * ops with IDs chosen here, and focus, the active tab, the visit order, Reopen and Customize change
 * on this device only. A chat shows once per desk, so opening one that shows focuses its pane. An
 * action the desk would refuse changes nothing.
 */
export function reduceTabs(
  source: TabsSource,
  action: TabAction,
  createId: () => string,
  drafted: DraftedTab = NONE_DRAFTED,
): TabsChange {
  const plan = planTabs({ desk: source.desk, local: source.local, ops: [] }, action, {
    createId,
    drafted,
  });

  return plan === undefined
    ? { ops: [], local: source.local }
    : { ops: plan.ops, local: plan.local };
}
