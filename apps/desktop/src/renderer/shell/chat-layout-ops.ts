import { applyDeskOps } from "../layout/desk.ts";
import type { Desk, DeskOp } from "../layout/desk.ts";
import { focusedPane, listPanes, reduceLayout } from "../layout/tree.ts";
import type { Edge, LayoutAction, PaneNode, Place } from "../layout/tree.ts";
import { chatRules, findChatPane, untouchedPane, windowLayout } from "./chat-layout.ts";
import type {
  ChatDrop,
  ChatLayoutAction,
  ChatPane,
  DraftedPane,
  LayoutChange,
  LayoutPresentation,
  LayoutSource,
  OpenPlace,
  WindowLayout,
} from "./chat-layout.ts";

const NONE_DRAFTED: DraftedPane = () => false;

const LOCAL_RULES = chatRules(() => "pending");

interface Plan {
  readonly desk: Desk;
  readonly local: LayoutPresentation;
  readonly ops: readonly DeskOp[];
}

interface Context {
  readonly createId: () => string;
  readonly drafted: DraftedPane;
}

function send(plan: Plan, ...ops: DeskOp[]): Plan | undefined {
  const result = applyDeskOps(plan.desk, ops);

  return result.kind === "ok"
    ? { desk: result.desk, local: plan.local, ops: [...plan.ops, ...ops] }
    : undefined;
}

function setFocus(plan: Plan, focus: readonly string[]): Plan {
  return { ...plan, local: { focus } };
}

function newDraft(ctx: Context): ChatPane {
  return { kind: "draft", draft: ctx.createId(), started_at: Date.now() };
}

function focusPane(plan: Plan, shown: WindowLayout, paneId: string): Plan | undefined {
  const { layout, tabId } = shown;
  const next = reduceLayout(layout, { kind: "focus", pane: paneId }, LOCAL_RULES);

  if (next === layout) return plan;
  const arranged =
    next.root === layout.root && next.zoom === layout.zoom
      ? plan
      : send(plan, { kind: "pane.activate", layout: { tab: tabId }, pane: paneId });

  return arranged && setFocus(arranged, next.focus);
}

function shows(place: OpenPlace, pane: PaneNode<ChatPane>, ctx: Context): boolean {
  const { content } = pane;

  switch (place.kind) {
    case "chat":
      return content.kind === "chat" && content.chat === place.chatId;
    case "draft":
      return content.kind === "draft" && content.draft === place.draft;
    case "blank":
      return untouchedPane(pane, ctx.drafted);
    default: {
      const _exhaustive: never = place;

      return _exhaustive;
    }
  }
}

function placeContent(place: OpenPlace, ctx: Context): ChatPane {
  switch (place.kind) {
    case "chat":
      return { kind: "chat", chat: place.chatId };
    case "draft":
      return { kind: "draft", draft: place.draft, started_at: place.startedAt };
    case "blank":
      return newDraft(ctx);
    default: {
      const _exhaustive: never = place;

      return _exhaustive;
    }
  }
}

function open(plan: Plan, shown: WindowLayout, place: OpenPlace, ctx: Context): Plan | undefined {
  const { layout, tabId } = shown;
  const panes = listPanes(layout.root);
  const found = layout.focus
    .map((id) => panes.find((pane) => pane.id === id))
    .find((pane) => pane !== undefined && shows(place, pane, ctx));

  if (found !== undefined) return focusPane(plan, shown, found.id);

  return send(plan, {
    kind: "pane.replace",
    layout: { tab: tabId },
    pane: focusedPane(layout).id,
    content: placeContent(place, ctx),
  });
}

function closePane(plan: Plan, shown: WindowLayout, pane: string): Plan | undefined {
  if (listPanes(shown.layout.root).length < 2) return undefined;

  return send(plan, { kind: "pane.close", layout: { tab: shown.tabId }, pane });
}

function openPane(
  plan: Plan | undefined,
  shown: WindowLayout,
  content: ChatPane,
  place: Place,
  ctx: Context,
): Plan | undefined {
  const id = ctx.createId();
  const opened =
    plan &&
    send(plan, {
      kind: "pane.open",
      layout: { tab: shown.tabId },
      new_pane: { id, content },
      place,
    });

  return opened && setFocus(opened, [id, ...shown.layout.focus]);
}

function dropChat(plan: Plan, shown: WindowLayout, drop: ChatDrop, ctx: Context): Plan | undefined {
  const { layout, tabId } = shown;
  const target = { tab: tabId };
  const panes = listPanes(layout.root);
  const chat: ChatPane = { kind: "chat", chat: drop.chatId };
  const own = panes.find(
    (pane) => pane.content.kind === "chat" && pane.content.chat === drop.chatId,
  );

  if (drop.edge === "center") {
    const hit = panes.find((pane) => pane.id === drop.pane);

    if (own?.id === drop.pane || hit === undefined) return undefined;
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
    const replaced = send(plan, ...swap, {
      kind: "pane.replace",
      layout: target,
      pane: hit.id,
      content: chat,
    });

    return replaced && setFocus(replaced, [hit.id, ...layout.focus]);
  }

  const place = { kind: "beside" as const, target: drop.pane, edge: drop.edge };

  if (own !== undefined) {
    const next = reduceLayout(layout, { kind: "move", pane: own.id, place }, LOCAL_RULES);

    if (next === layout) return undefined;
    const moved = send(plan, { kind: "pane.move", layout: target, pane: own.id, place });

    return moved && setFocus(moved, next.focus);
  }

  return openPane(plan, shown, chat, place, ctx);
}

function changePanes(
  plan: Plan,
  shown: WindowLayout,
  action: LayoutAction<ChatPane>,
): Plan | undefined {
  const { layout, tabId } = shown;
  const target = { tab: tabId };

  const arrange = (op: DeskOp): Plan | undefined => {
    const next = reduceLayout(layout, action, LOCAL_RULES);

    if (next === layout) return undefined;
    const sent = send(plan, op);

    return sent && setFocus(sent, next.focus);
  };

  switch (action.kind) {
    case "focus":
      return focusPane(plan, shown, action.pane);
    case "replace": {
      const { content } = action;
      const found = content.kind === "chat" ? findChatPane(layout, content.chat) : undefined;

      if (found !== undefined) return focusPane(plan, shown, found);

      return send(plan, { kind: "pane.replace", layout: target, pane: action.pane, content });
    }

    case "open":
      return undefined;
    case "close":
      return closePane(plan, shown, action.pane);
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

function split(
  plan: Plan,
  shown: WindowLayout,
  edge: Edge,
  pane: string | undefined,
  ctx: Context,
): Plan | undefined {
  const { layout } = shown;
  const target = pane ?? focusedPane(layout).id;

  if (!listPanes(layout.root).some((candidate) => candidate.id === target)) return undefined;

  return openPane(plan, shown, newDraft(ctx), { kind: "beside", target, edge }, ctx);
}

function detachPane(
  plan: Plan,
  shown: WindowLayout,
  paneId: string,
  ctx: Context,
): Plan | undefined {
  const pane = listPanes(shown.layout.root).find((one) => one.id === paneId);

  if (pane === undefined) return undefined;

  if (pane.content.kind === "draft" && ctx.drafted(pane.content.draft)) return undefined;

  return (
    closePane(plan, shown, paneId) ??
    send(plan, {
      kind: "pane.replace",
      layout: { tab: shown.tabId },
      pane: paneId,
      content: newDraft(ctx),
    })
  );
}

function planAction(plan: Plan, action: ChatLayoutAction, ctx: Context): Plan | undefined {
  const shown = windowLayout(plan);

  if (shown === undefined) return undefined;

  switch (action.kind) {
    case "open":
      return open(plan, shown, action.place, ctx);
    case "split":
      return split(plan, shown, action.edge, action.pane, ctx);
    case "close-pane":
      return closePane(plan, shown, action.pane);
    case "detach-pane":
      return detachPane(plan, shown, action.pane, ctx);
    case "pane":
      return changePanes(plan, shown, action.action);
    case "drop-chat":
      return dropChat(plan, shown, action, ctx);
    default: {
      const _exhaustive: never = action;

      return _exhaustive;
    }
  }
}

/**
 * What an action does to the window's one chat layout, Rex-style: the arrangement changes through
 * explicit desk ops with IDs chosen here, and the focus changes on this device only. A chat shows
 * once, so opening one that shows focuses its pane, as New Chat focuses an untouched New Chat;
 * anything else opens in place of the focused pane. The last pane never closes: sent to a new
 * window it turns into a New Chat, and a New Chat holding typed text isn't sent at all, as the new
 * window would open without it. An action the desk would refuse changes nothing.
 */
export function reduceChatLayout(
  source: LayoutSource,
  action: ChatLayoutAction,
  createId: () => string,
  drafted: DraftedPane = NONE_DRAFTED,
): LayoutChange {
  const planned = planAction({ desk: source.desk, local: source.local, ops: [] }, action, {
    createId,
    drafted,
  });

  return planned === undefined
    ? { ops: [], local: source.local }
    : { ops: planned.ops, local: planned.local };
}
