import { parseTimestampMs } from "@nyte-ai/sdk/view";

/** The time sections a list of chats falls into, newest first, with pinned chats ahead of them. */
export type DaySection = "pinned" | "today" | "yesterday" | "week" | "earlier";

export const daySectionTitles = {
  pinned: "Pinned",
  today: "Today",
  yesterday: "Yesterday",
  week: "This week",
  earlier: "Earlier",
} as const satisfies Record<DaySection, string>;

const SECTION_ORDER: readonly DaySection[] = ["pinned", "today", "yesterday", "week", "earlier"];

const WEEK_DAYS = 7;

interface Dated {
  readonly pinned?: boolean;
  readonly updated_at: string;
}

/**
 * Splits chats into sections by the local day they last changed, newest first, and skips the
 * empty ones. A pinned chat sits in Pinned whatever its day.
 */
export function groupByDay<T extends Dated>(
  items: readonly T[],
  now: number,
): readonly { readonly section: DaySection; readonly items: readonly T[] }[] {
  const at = (item: T) => parseTimestampMs(item.updated_at);
  const newest = items.toSorted((left, right) => at(right) - at(left));
  const today = startOfDay(now, 0);
  const yesterday = startOfDay(now, 1);
  const week = startOfDay(now, WEEK_DAYS - 1);

  const daySection = (item: T): DaySection => {
    if (item.pinned === true) return "pinned";

    if (at(item) >= today) return "today";

    if (at(item) >= yesterday) return "yesterday";

    return at(item) >= week ? "week" : "earlier";
  };

  return SECTION_ORDER.map((section) => ({
    section,
    items: newest.filter((item) => daySection(item) === section),
  })).filter((group) => group.items.length > 0);
}

function startOfDay(now: number, daysBack: number): number {
  const day = new Date(now);
  day.setHours(0, 0, 0, 0);
  day.setDate(day.getDate() - daysBack);

  return day.getTime();
}
