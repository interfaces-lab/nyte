import type { SessionId, SessionInfo } from "@nyte-ai/sdk";

export type SideChatShown =
  | {
      readonly kind: "new";
      readonly id: string;
      readonly error: string | null;
      readonly question: string;
    }
  | { readonly kind: "starting"; readonly question: string }
  | { readonly kind: "chat"; readonly id: SessionId };

export type SideChatEvent =
  | { readonly kind: "show"; readonly shown: SideChatShown }
  | { readonly kind: "replace"; readonly from: SideChatShown; readonly to: SideChatShown }
  | {
      readonly kind: "archive";
      readonly id: SessionId;
      /** The parent's newest side chat as the host lists it, which still counts the one being archived. */
      readonly newest: SessionId | undefined;
      /** What to show in place of the archived chat. */
      readonly next: SideChatShown;
    };

const BLANK: SideChatShown = { kind: "new", id: "blank", error: null, question: "" };

/** A parent's side chats that aren't archived, oldest first. */
export function sideChats(children: readonly SessionInfo[]): readonly SessionInfo[] {
  return children
    .filter((child) => child.side === true && !child.archived)
    .toSorted((left, right) => left.createdAt - right.createdAt);
}

/** What the Side Chat tab draws for a parent: what the person chose, else its newest side chat, else a blank first question. */
export function resolveSideChat(
  kept: SideChatShown | undefined,
  newest: SessionId | undefined,
): SideChatShown {
  if (kept !== undefined) return kept;

  return newest === undefined ? BLANK : { kind: "chat", id: newest };
}

/** What the person chose to see for a parent after `event`. The same value back means nothing changed. */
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
