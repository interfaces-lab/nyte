import type { ChatsRow, IdChat } from "@nyte-ai/sdk/server";

export type SideChatShown =
  | {
      readonly kind: "new";
      readonly id: string;
      readonly error: string | null;
      readonly question: string;
    }
  | { readonly kind: "starting"; readonly question: string }
  | { readonly kind: "chat"; readonly id: IdChat };

export type SideChatEvent =
  | { readonly kind: "show"; readonly shown: SideChatShown }
  | { readonly kind: "replace"; readonly from: SideChatShown; readonly to: SideChatShown }
  | {
      readonly kind: "archive";
      readonly id: IdChat;
      readonly newest: IdChat | undefined;
      readonly next: SideChatShown;
    };

const BLANK: SideChatShown = { kind: "new", id: "blank", error: null, question: "" };

export function sideChats(children: readonly ChatsRow[]): readonly ChatsRow[] {
  return children
    .filter((child) => child.side === true && child.archived !== true)
    .toSorted((left, right) => left.created_at.localeCompare(right.created_at));
}

export function resolveSideChat(
  kept: SideChatShown | undefined,
  newest: IdChat | undefined,
): SideChatShown {
  if (kept !== undefined) return kept;

  return newest === undefined ? BLANK : { kind: "chat", id: newest };
}

export function nextSideChat(
  kept: SideChatShown | undefined,
  event: SideChatEvent,
): SideChatShown | undefined {
  switch (event.kind) {
    case "show":
      return event.shown;
    case "replace":
      return kept === event.from ? event.to : kept;
    case "archive": {
      const drawn = resolveSideChat(kept, event.newest);

      return drawn.kind === "chat" && drawn.id === event.id ? event.next : kept;
    }

    default: {
      const exhaustive: never = event;

      return exhaustive;
    }
  }
}
