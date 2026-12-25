import type { ChatsRow } from "@nyte-ai/sdk/server";
import type { TaskState } from "@nyte-ai/sdk/view";
import { activityAt } from "./sessions.ts";

const NEEDS = ["you", "failed", "finished", "working"] as const;

export type Need = (typeof NEEDS)[number];

export const NEED_TITLES: Record<Need, string> = {
  you: "Needs You",
  failed: "Failed",
  finished: "Finished",
  working: "Working",
};

const LAST: Need = "working";

const FOLDS: ReadonlySet<Need> = new Set<Need>(["finished", "working"]);

const FOLDED_ROWS = 3;

const UNFOLD_ROW = 1;
export function chatNeed(
  row: Pick<ChatsRow, "unread" | "settled">,
  mark: TaskState,
): Need | undefined {
  switch (mark) {
    case "waiting":
      return "you";
    case "failed":
      return row.settled === true ? undefined : "failed";
    case "working":
    case "background":
    case "retrying":
      return "working";
    case "done":
      return row.unread === true && row.settled !== true ? "finished" : undefined;
  }
}

export interface NeededChat {
  readonly row: ChatsRow;
  readonly need: Need;
}
export type NeedOrder = ReadonlyMap<ChatsRow["id"], Need>;

export function needOrder(chats: readonly NeededChat[]): NeedOrder {
  return new Map(
    chats
      .toSorted(
        (left, right) =>
          NEEDS.indexOf(left.need) - NEEDS.indexOf(right.need) ||
          activityAt(right.row) - activityAt(left.row),
      )
      .map(({ row, need }) => [row.id, need]),
  );
}
export function withNewChats(order: NeedOrder, chats: readonly NeededChat[]): NeedOrder {
  const added = chats.filter(({ row }) => !order.has(row.id));

  return added.length === 0
    ? order
    : new Map([...order, ...added.map(({ row }) => [row.id, LAST] as const)]);
}

export type NeedItem =
  | {
      readonly kind: "need";
      readonly key: string;
      readonly need: Need;
      readonly count: number;
      readonly first: boolean;
    }
  | {
      readonly kind: "session";
      readonly key: string;
      readonly row: ChatsRow;
      readonly first: boolean;
      readonly last: boolean;
      readonly under: Need;
    }
  | {
      readonly kind: "unfold";
      readonly key: string;
      readonly need: Need;
      readonly hidden: number;
    };

export function needItems(
  chats: readonly NeededChat[],
  order: NeedOrder,
  unfolded: ReadonlySet<Need> = new Set(),
): NeedItem[] {
  const byId = new Map(chats.map(({ row }) => [row.id, row]));
  const items: NeedItem[] = [];

  for (const need of NEEDS) {
    const rows = [...order].flatMap(([id, under]) => {
      const row = under === need ? byId.get(id) : undefined;

      return row === undefined ? [] : [row];
    });

    if (rows.length === 0) continue;
    const roomSaved = rows.length - FOLDED_ROWS > UNFOLD_ROW;
    const folded = FOLDS.has(need) && !unfolded.has(need) && roomSaved;
    const shown = folded ? rows.slice(0, FOLDED_ROWS) : rows;

    items.push({
      kind: "need",
      key: `need/${need}`,
      need,
      count: rows.length,
      first: items.length === 0,
    });
    shown.forEach((row, at) => {
      items.push({
        kind: "session",
        key: row.id,
        row,
        first: at === 0,
        last: !folded && at === shown.length - 1,
        under: need,
      });
    });

    if (folded) {
      items.push({
        kind: "unfold",
        key: `unfold/${need}`,
        need,
        hidden: rows.length - FOLDED_ROWS,
      });
    }
  }

  return items;
}
export function newlyNeeding(chats: readonly NeededChat[], order: NeedOrder): number {
  return chats.filter(({ row, need }) => need === "you" && order.get(row.id) !== "you").length;
}
